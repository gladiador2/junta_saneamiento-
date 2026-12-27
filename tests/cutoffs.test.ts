import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { charges, connections, cutoffNotices } from "@/lib/db/schema"
import { issueBills, previewBills } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { getAccount, listConnections, memberStats } from "@/lib/services/customers"
import { cancelNotice, cutService, getNotices, issueNotices, listCutoffs, proposedFees, reconnect } from "@/lib/services/cutoffs"
import { cutCosts } from "@/lib/services/notices"
import { registerPayment } from "@/lib/services/payments"
import { dashboard } from "@/lib/services/reports"
import { admin, at, base, connect, open, operator, setSettings, useBoard } from "./helpers"

const months = ["2026-08", "2026-09", "2026-10", "2026-11"]
/** Una conexión sin medidor con tantas facturas de 35.700, que vencen el 15 del mes siguiente */
async function owing(name: string, count: number) {
  const id = await connect({ name, planId: base.fixedId, billedFrom: months[0] })
  return { id, count }
}
async function bill(accounts: { id: number; count: number }[]) {
  await setSettings({ lateRate: 0 })
  for (const [index, period] of months.entries()) {
    await open(period)
    const ids = accounts.filter(({ count }) => index >= months.length - count).map(({ id }) => id)
    if (ids.length) await issueBills(admin, { period, connectionIds: ids, dueOn: `2026-${String(9 + index).padStart(2, "0")}-15`, issuedAt: at(`${period}-28`) })
  }
}
const status = async (id: number) => (await getDb().select().from(connections).where(eq(connections.id, id)))[0].status
const pay = (connectionId: number, amount: number, method: "efectivo" | "transferencia" = "efectivo") => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method, reference: "", paidAt: at("2026-12-20") })
const day = "2026-12-20"

describe("avisos de corte", () => {
  useBoard()

  it("la lista trae a quien debe tres facturas vencidas o más", async () => {
    const [ana, luis] = [await owing("Ana", 3), await owing("Luis", 2)]
    await bill([ana, luis])
    expect(await listCutoffs({ day })).toMatchObject([{ connectionId: ana.id, customer: "Ana", invoices: 3, overdue: 107_100, stage: "avisar" }])
    // La de noviembre vence el 15/12: antes de eso son dos
    expect(await listCutoffs({ day: "2026-12-15" })).toEqual([])
    await setSettings({ cutInvoices: 2 })
    expect((await listCutoffs({ day })).map((row) => row.customer)).toEqual(["Ana", "Luis"])
  })
  it("una factura de la que faltan menos de 50 guaraníes no cuenta: eso no se puede pagar en efectivo", async () => {
    const ana = await owing("Ana", 3)
    await bill([ana])
    await pay(ana.id, 35_650)
    expect(await listCutoffs({ day })).toMatchObject([{ invoices: 3, overdue: 71_450 }])
    await pay(ana.id, 1, "transferencia")
    expect(await listCutoffs({ day })).toEqual([])
  })
  it("tampoco cuenta como mora en el padrón ni en el resumen", async () => {
    const ana = await owing("Ana", 1)
    await bill([ana])
    expect((await memberStats()).overdue).toBe(1)
    await pay(ana.id, 35_651, "transferencia")
    expect((await memberStats()).overdue).toBe(0)
    expect((await listConnections({ debt: "vencida" })).rows).toEqual([])
    expect(await dashboard("2026-11", "2026-12", day)).toMatchObject({ overdue: { amount: 0, connections: 0 }, period: { late: 0, pending: 49 } })
  })
  it("el aviso da el plazo del ajuste, y recién después se puede cortar", async () => {
    const ana = await owing("Ana", 3)
    await bill([ana])
    await expect(cutService(admin, { connectionId: ana.id, day, fees: [] })).rejects.toThrow("aviso")
    expect(await issueNotices(admin, { connectionIds: [ana.id], day })).toMatchObject({ issued: 1, skipped: [] })
    expect(await getDb().select().from(cutoffNotices)).toMatchObject([{ issuedOn: day, cutOn: "2027-01-04", invoices: 3, debt: 107_100, closedOn: null }])
    expect(await listCutoffs({ day })).toMatchObject([{ stage: "en plazo", cutOn: "2027-01-04" }])
    await expect(cutService(admin, { connectionId: ana.id, day: "2027-01-03", fees: [] })).rejects.toThrow("04/01/2027")
    expect(await listCutoffs({ day: "2027-01-04" })).toMatchObject([{ stage: "cortar" }])
    await cutService(admin, { connectionId: ana.id, day: "2027-01-04", fees: [] })
    expect(await status(ana.id)).toBe("cortada")
    expect(await listCutoffs({ day: "2027-01-05" })).toMatchObject([{ stage: "cortada" }])
  })
  it("sin aviso dice cuánto hay que esperar", async () => {
    const ana = await owing("Ana", 3)
    await bill([ana])
    const cut = () => cutService(admin, { connectionId: ana.id, day, fees: [] })
    await expect(cut()).rejects.toThrow(/el aviso y esperar 15 días$/)
    await setSettings({ cutNoticeDays: 1 })
    await expect(cut()).rejects.toThrow(/el aviso y esperar 1 día$/)
    await setSettings({ cutNoticeDays: 0 })
    await expect(cut()).rejects.toThrow(/entregar el aviso$/)
  })
  it("el aviso guarda la mora acumulada a ese día, que también hay que intimar", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId, billedFrom: "2026-08" })
    await setSettings({ lateRate: 0 })
    await open("2026-08")
    await issueBills(admin, { period: "2026-08", connectionIds: [id], dueOn: "2026-09-15", issuedAt: at("2026-08-28") })
    await setSettings({ lateRate: 1_800, cutInvoices: 1 })
    await issueNotices(admin, { connectionIds: [id], day: "2026-10-15" })
    const notices = await getDb().select().from(cutoffNotices)
    expect(notices).toMatchObject([{ debt: 35_700, late: 528 }]) // 35.700 × 18 % × 30 ÷ 365
    expect(await getNotices(notices.map((notice) => notice.id))).toMatchObject([{ customer: "Ana", number: 1, zone: "Centro", notice: { cutOn: "2026-10-30" } }])
  })
  it("el aviso dice cuánto cuestan el corte y la reconexión, con los impuestos que van a tener", async () => {
    expect(await cutCosts()).toEqual({ corte: [], reconexion: [] })
    const fee = { tax: "regimen" as const, billing: "mensual" as const, fine: false, active: true }
    await saveFee(admin, { ...fee, name: "Desconexión", amount: 50_000, erssan: true, moment: "corte" }, true)
    await saveFee(admin, { ...fee, name: "Reconexión", amount: 80_000, erssan: false, moment: "reconexion" })
    await saveFee(admin, { ...fee, name: "Reconexión vieja", amount: 10_000, erssan: false, moment: "reconexion", active: false })
    expect(await cutCosts()).toEqual({ corte: [{ name: "Desconexión", total: 51_000 }], reconexion: [{ name: "Reconexión", total: 80_000 }] })
    await setSettings({ vatRegime: "gravada", pricesIncludeVat: false })
    expect(await cutCosts()).toMatchObject({ reconexion: [{ total: 88_000 }] })
  })
  it("con menos facturas vencidas que las que pide el ajuste no se avisa ni se corta", async () => {
    const luis = await owing("Luis", 2)
    await bill([luis])
    expect(await issueNotices(admin, { connectionIds: [luis.id], day })).toMatchObject({ issued: 0, skipped: [{ connectionId: luis.id, reason: "Tiene 2 facturas vencidas y para cortar hacen falta 3" }] })
    await getDb().insert(cutoffNotices).values({ connectionId: luis.id, issuedOn: "2026-12-01", cutOn: "2026-12-16", invoices: 3, debt: 1 })
    await expect(cutService(admin, { connectionId: luis.id, day, fees: [] })).rejects.toThrow("hacen falta 3")
  })
  it("un aviso no se repite, se puede dejar sin efecto, y al pagar se cierra solo", async () => {
    const ana = await owing("Ana", 4)
    await bill([ana])
    // La factura de noviembre salió con tres vencidas: ya es el aviso
    expect(await issueNotices(admin, { connectionIds: [ana.id], day })).toMatchObject({ issued: 0, skipped: [{ reason: "Ya tiene un aviso, del 28/11/2026" }] })
    await cancelNotice(admin, { connectionId: ana.id, reason: "Acordó un plan de pago" })
    await issueNotices(admin, { connectionIds: [ana.id], day })
    await pay(ana.id, 35_700) // quedan tres vencidas: sigue en pie
    expect((await getDb().select().from(cutoffNotices)).map((row) => row.closedOn !== null)).toEqual([true, false])
    await pay(ana.id, 35_700)
    expect((await getDb().select().from(cutoffNotices)).map((row) => row.closedOn !== null)).toEqual([true, true])
  })
})

describe("cortar y reconectar", () => {
  useBoard()
  async function cut(name = "Ana") {
    const account = await owing(name, 3)
    await bill([account])
    await issueNotices(admin, { connectionIds: [account.id], day: "2026-12-16" })
    return account.id
  }

  it("los aranceles que se elijan van en la próxima factura", async () => {
    const id = await cut(), feeId = await saveFee(admin, { name: "Desconexión", amount: 25_000, tax: "regimen", erssan: false, billing: "mensual", fine: false, moment: "corte", active: true })
    expect([await proposedFees("corte"), await proposedFees("reconexion")]).toEqual([[{ id: feeId, name: "Desconexión", amount: 25_000 }], []])
    await cutService(admin, { connectionId: id, day: "2026-12-31", fees: [{ feeId, amount: 25_000 }] })
    expect(await getDb().select().from(charges)).toMatchObject([{ connectionId: id, feeId, unitPrice: 25_000, documentId: null }])
    expect((await getAccount(id))!.events[0]).toMatchObject({ kind: "corte", note: "Debía Gs. 107.100 en 3 facturas vencidas" })
  })
  it("al día, reconecta cualquiera; con deuda, solo la administración y con el motivo", async () => {
    const id = await cut()
    await cutService(admin, { connectionId: id, day: "2026-12-31", fees: [] })
    await expect(reconnect(operator, { connectionId: id, reason: "Pagó la mitad", fees: [] })).rejects.toThrow("administrador")
    await expect(reconnect(admin, { connectionId: id, reason: "", fees: [] })).rejects.toThrow("motivo")
    await pay(id, 107_100)
    await reconnect(operator, { connectionId: id, reason: "", fees: [] })
    expect(await status(id)).toBe("activa")
    await expect(reconnect(operator, { connectionId: id, reason: "", fees: [] })).rejects.toThrow("no está cortada")
  })
  it("con deuda, la administración deja el motivo", async () => {
    const id = await cut()
    await cutService(admin, { connectionId: id, day: "2026-12-31", fees: [] })
    await reconnect(admin, { connectionId: id, reason: "Paga en cuotas", fees: [] })
    expect((await getAccount(id))!.events[0]).toMatchObject({ kind: "reconexion", note: "Con una deuda de Gs. 107.100. Paga en cuotas" })
  })
  it("si durante el corte no se cobra nada, esos meses no quedan pendientes al reconectar", async () => {
    await setSettings({ cutCharge: "nada" })
    const id = await cut()
    await cutService(admin, { connectionId: id, day: "2026-12-31", fees: [] })
    for (const period of ["2026-12", "2027-01", "2027-02"]) await open(period)
    await pay(id, 107_100)
    await reconnect(admin, { connectionId: id, reason: "", fees: [] })
    expect((await previewBills({ period: "2027-01" })).rows).toEqual([])
    expect((await previewBills({ period: "2027-02" })).rows).toMatchObject([{ total: 35_700 }])
  })
})
