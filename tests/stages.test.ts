import { asc, eq } from "drizzle-orm"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { connections, cutoffNotices } from "@/lib/db/schema"
import { gs } from "@/lib/domain/money"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills, previewBills } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { cancelNotice, cutService, issueNotices, listCutoffs } from "@/lib/services/cutoffs"
import { listDocuments } from "@/lib/services/document-queries"
import { getSettings, updateSettings } from "@/lib/services/settings"
import { buildKude } from "@/lib/sifen/kude"
import { kudeContent } from "@/lib/sifen/kude-content"
import { detailOf, lastOf, pay, useFine } from "./bills"
import { admin, at, base, connect, open, setSettings, useBoard } from "./helpers"
import { flat, readPages } from "./pdf"

useBoard()
beforeEach(() => setSettings({ lateRate: 0 }))

/** Cada mes con el día en que se emite y el que vence. La cuota fija son 35.700 con su tasa. */
const months = [["2026-12", "2026-12-31", "2027-01-15"], ["2027-01", "2027-01-31", "2027-02-15"], ["2027-02", "2027-02-28", "2027-03-15"], ["2027-03", "2027-03-31", "2027-04-15"], ["2027-04", "2027-04-30", "2027-05-15"], ["2027-05", "2027-05-31", "2027-06-15"]] as const

/** Emite un mes y devuelve la factura que salió */
async function issue(connectionId: number, [period, on, dueOn]: readonly [string, string, string]) {
  await open(period).catch(() => {})
  expect((await issueBills(admin, { period, connectionIds: [connectionId], dueOn, issuedAt: at(on) }, true)).skipped).toEqual([])
  return lastOf(connectionId)
}
/** Un socio que no pagó ninguna, con las facturas de los primeros meses */
async function debtor(count: number, name = "Ana Benítez") {
  const connectionId = await connect({ name, planId: base.fixedId })
  const bills = []
  for (const month of months.slice(0, count)) bills.push(await issue(connectionId, month))
  return { connectionId, bills, last: bills.at(-1)! }
}
const noticesOf = (connectionId: number) => getDb().select().from(cutoffNotices).where(eq(cutoffNotices.connectionId, connectionId)).orderBy(asc(cutoffNotices.id))
const textOf = async (id: number, format: "a4" | "ticket") => { const pages = readPages(await buildKude(await detailOf(id), format)); expect(pages).toHaveLength(1); return flat(pages[0].texts) }

describe("qué factura le toca a quien debe", () => {
  it("con una vencida sale normal, con dos el último aviso, y con tres o más la de desconexión, todos los meses hasta que pague", async () => {
    const { connectionId, bills } = await debtor(5)
    expect(bills.map((bill) => bill.stage)).toEqual(["normal", "normal", "ultimo_aviso", "desconexion", "desconexion"])
    vi.setSystemTime(at("2027-05-20"))
    await pay(connectionId, 5 * 35_700, "2027-05-20")
    expect(await issue(connectionId, months[5])).toMatchObject({ stage: "normal" })
  })
  it("la vista previa ya lo dice", async () => {
    const { connectionId } = await debtor(3)
    await open("2027-03")
    expect((await previewBills({ period: "2027-03", day: "2027-03-31" })).rows).toMatchObject([{ connectionId, stage: "desconexion" }])
    expect((await previewBills({ period: "2027-03", day: "2027-03-10" })).rows).toMatchObject([{ connectionId, stage: "ultimo_aviso" }])
  })
  it("la junta elige con cuántas, sin que el último aviso pueda venir después del corte", async () => {
    await expect(updateSettings(admin, { warnInvoices: 4 })).rejects.toThrow("último aviso")
    await expect(updateSettings(admin, { cutInvoices: 1 }, true)).rejects.toThrow("último aviso")
    await updateSettings(admin, { warnInvoices: 1 })
    expect((await getSettings()).warnInvoices).toBe(1)
    expect((await debtor(3)).bills.map((bill) => bill.stage)).toEqual(["normal", "ultimo_aviso", "ultimo_aviso"])
  })
  it("una cortada recibe su factura normal: ya no hay qué cortarle", async () => {
    const { connectionId } = await debtor(4)
    vi.setSystemTime(at("2027-04-20"))
    await cutService(admin, { connectionId, fees: [] })
    expect(await issue(connectionId, months[4])).toMatchObject({ stage: "normal", detail: expect.not.objectContaining({ notice: expect.anything() }) })
  })
})

describe("la de desconexión es el aviso de corte", () => {
  it("abre el plazo para pagar, y la del mes siguiente no lo empieza de nuevo", async () => {
    const { connectionId, last } = await debtor(4)
    // Desde la emisión, los 15 días y 5 más para repartirla
    expect(await noticesOf(connectionId)).toMatchObject([{ documentId: last.id, issuedOn: "2027-03-31", cutOn: "2027-04-20", invoices: 3, debt: 107_100, late: 0, closedOn: null }])
    expect(last.detail.notice).toMatchObject({ invoices: 3, overdue: 107_100, late: 0, limit: 3, cut: { on: "2027-04-20", days: 15 } })
    expect(await listCutoffs({ day: "2027-04-01" })).toMatchObject([{ connectionId, stage: "en plazo", noticeBill: last.id }])

    const next = await issue(connectionId, months[4])
    expect(await noticesOf(connectionId)).toHaveLength(1)
    expect(next.detail.notice).toMatchObject({ invoices: 4, overdue: 142_800, cut: { on: "2027-04-20" } })
    await expect(cutService(admin, { connectionId, day: "2027-04-19", fees: [] })).rejects.toThrow("20/04/2027")
    await cutService(admin, { connectionId, day: "2027-04-20", fees: [] })
  })
  it("no se puede cortar antes de que venza la propia factura", async () => {
    const { connectionId } = await debtor(3)
    await issue(connectionId, ["2027-03", "2027-03-31", "2027-05-05"])
    expect(await noticesOf(connectionId)).toMatchObject([{ cutOn: "2027-05-06" }])
  })
  it("si ya tenía un aviso, respeta su fecha", async () => {
    const { connectionId } = await debtor(3)
    await issueNotices(admin, { connectionIds: [connectionId], day: "2027-03-20" })
    expect((await issue(connectionId, months[3])).detail.notice).toMatchObject({ cut: { on: "2027-04-04" } })
    expect(await noticesOf(connectionId)).toMatchObject([{ documentId: null, issuedOn: "2027-03-20" }])
  })
  it("anularla deja sin efecto su aviso, y volver a emitirla abre otro", async () => {
    const { connectionId, last } = await debtor(4)
    await annulDocument(admin, { documentId: last.id, reason: "Mal emitida" })
    expect((await noticesOf(connectionId)).map((row) => row.closedOn !== null)).toEqual([true])
    const again = await issue(connectionId, ["2027-03", "2027-04-05", "2027-04-20"])
    expect(await noticesOf(connectionId)).toMatchObject([{ documentId: last.id }, { documentId: again.id, cutOn: "2027-04-25", closedOn: null }])
  })
  it("con el aviso dejado sin efecto por un acuerdo, la del mes siguiente vuelve a avisar", async () => {
    const { connectionId } = await debtor(4)
    await cancelNotice(admin, { connectionId, reason: "Acordó un plan de pago" })
    const next = await issue(connectionId, months[4])
    expect(await noticesOf(connectionId)).toMatchObject([{ closedOn: "2027-03-01" }, { documentId: next.id, cutOn: "2027-05-20" }])
  })
  it("el último aviso no abre ningún plazo", async () => {
    const { connectionId, last } = await debtor(3)
    expect(last.detail.notice).toEqual({ invoices: 2, overdue: 71_400, late: 0, limit: 3 })
    expect(await noticesOf(connectionId)).toEqual([])
  })
})

describe("lo que dice impresa", () => {
  const fee = { tax: "regimen" as const, billing: "mensual" as const, fine: false, active: true }

  it("el último aviso: cuánto debe y qué pasa si no paga", async () => {
    const { last } = await debtor(3)
    for (const format of ["a4", "ticket"] as const) {
      const text = await textOf(last.id, format)
      expect(text).toContain("ÚLTIMO AVISO")
      expect(text).toContain("Tiene 2 facturas vencidas: debe Gs. 71.400.")
      expect(text).toContain("Con 3 facturas vencidas se le puede cortar el servicio")
      expect(text).not.toContain("DESCONEXIÓN")
    }
  })
  it("la de desconexión: el plazo, desde cuándo se corta, cuánto cuesta y qué puede hacer (Reglamento de Calidad, art. 81)", async () => {
    await saveFee(admin, { ...fee, name: "Desconexión", amount: 50_000, erssan: true, moment: "corte" }, true)
    await saveFee(admin, { ...fee, name: "Reconexión", amount: 80_000, erssan: false, moment: "reconexion" })
    await setSettings({ lateRate: 1_800, claims: "Tel. 021 555 123", paymentPlaces: "Oficina de la junta", erssanContact: "ERSSAN, Tel. 021 000 000", invoiceMessage: "Asamblea el 15 de marzo" })
    await useFine()
    const { last } = await debtor(4), { notice } = last.detail
    expect(notice!.late).toBeGreaterThan(0)
    for (const format of ["a4", "ticket"] as const) {
      const text = await textOf(last.id, format)
      for (const part of [
        "AVISO DE DESCONEXIÓN", `Tiene 3 facturas vencidas: debe ${gs(notice!.overdue)}, más ${gs(notice!.late)} de interés`, "15 días desde que recibe esta factura", "desde el 20/04/2027", "art. 81",
        "Desconexión: Gs. 51.000", "Reconexión: Gs. 80.000", "24 horas", "usted no se queda sin agua", "retirar sin cargo toda la que quiera en la oficina de la junta, en Ruta 1 km 20",
      ]) expect(text, format).toContain(part)
    }
  })
  it("la normal no avisa nada, y lo impreso no cambia aunque después cambien los ajustes", async () => {
    const { bills } = await debtor(4)
    expect(kudeContent(await detailOf(bills[1].id)).alert).toBeNull()
    const before = kudeContent(await detailOf(bills[3].id)).alert
    await setSettings({ cutInvoices: 6, cutNoticeDays: 30, waterPoint: "el tanque nuevo" })
    await saveFee(admin, { ...fee, name: "Desconexión", amount: 50_000, erssan: true, moment: "corte" }, true)
    expect(kudeContent(await detailOf(bills[3].id)).alert).toEqual(before)
  })
})

it("una de desconexión de antes de que se avisara dónde retirar agua se sigue imprimiendo como salió", async () => {
  const { last } = await debtor(4), detail = await detailOf(last.id), { waterAt: _waterAt, ...cut } = detail.document.detail.notice!.cut!
  const before = kudeContent({ ...detail, document: { ...detail.document, detail: { ...detail.document.detail, notice: { ...detail.document.detail.notice!, cut } } } }).alert
  expect(before!.lines).toEqual(kudeContent(detail).alert!.lines.filter((line) => !line.includes("sin agua")))
  expect(before!.lines).toHaveLength(3)
})

describe("dónde se ve", () => {
  it("los comprobantes se filtran por clase", async () => {
    const { bills } = await debtor(5)
    expect((await listDocuments({ stage: "desconexion" })).rows.map((row) => [row.id, row.stage])).toEqual([[bills[4].id, "desconexion"], [bills[3].id, "desconexion"]])
    expect((await listDocuments({ stage: "ultimo_aviso", period: "2027-02" })).rows).toHaveLength(1)
  })
  it("una conexión suspendida o de baja no recibe avisos", async () => {
    const { connectionId } = await debtor(3)
    await getDb().update(connections).set({ status: "suspendida" }).where(eq(connections.id, connectionId))
    await open("2027-03")
    // Sin consumo que cobrarle, ni siquiera tiene factura
    expect((await previewBills({ period: "2027-03", day: "2027-03-31" })).rows).toEqual([])
  })
})
