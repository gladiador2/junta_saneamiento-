import { randomUUID } from "node:crypto"
import { and, asc, desc, eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { charges, documentLines, documents, journalEntries, payments, readings, receivables } from "@/lib/db/schema"
import type { FeeRow } from "@/lib/services/catalog"
import { addDays } from "@/lib/domain/dates"
import { CREDIT_NOTE, INVOICE } from "@/lib/domain/labels"
import { ConfirmError } from "@/lib/errors"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills, issueSeparate, previewBills } from "@/lib/services/billing"
import { saveFee, savePlan, savePlanRate } from "@/lib/services/catalog"
import { addCharge, addService, suspendConnection, terminateConnection } from "@/lib/services/customers"
import { changePlan, installMeter } from "@/lib/services/meters"
import { registerPayment } from "@/lib/services/payments"
import { listPeriods } from "@/lib/services/periods"
import { estimateReading, listReadings } from "@/lib/services/readings"
import { connections } from "@/lib/db/schema"
import { admin, at, base, connect, open, read, setSettings, useBoard, useMinimum } from "./helpers"
import { balance } from "./books"

/** Emite un período y comprueba que salga exactamente lo que se había mostrado antes. */
async function issue(period: string, ids: number[], on = `${period}-28`) {
  const preview = await previewBills({ period, day: on })
  const result = await issueBills(admin, { period, connectionIds: ids, dueOn: addDays(15, at(on)), issuedAt: at(on) }, true)
  for (const id of ids) {
    const row = preview.rows.find((item) => item.connectionId === id), skipped = result.skipped.find((item) => item.connectionId === id)
    if (skipped) { if (row) expect(row.skip).toBe(skipped.reason); continue }
    const { document } = await last(id)
    expect({ total: document.total, previousBalance: document.previousBalance, credit: document.appliedCredit, vat: document.vat, erssan: document.erssan }).toEqual({ total: row!.total, previousBalance: row!.previousBalance, credit: row!.credit, vat: row!.vat, erssan: row!.erssan })
  }
  return result
}
/** La última factura mensual de una conexión, con sus líneas */
async function last(connectionId: number, type = INVOICE) {
  const [document] = await getDb().select().from(documents).where(and(eq(documents.connectionId, connectionId), eq(documents.documentType, type))).orderBy(desc(documents.id)).limit(1)
  const lines = await getDb().select().from(documentLines).where(eq(documentLines.documentId, document.id)).orderBy(asc(documentLines.id))
  return { document, lines, amounts: lines.map((line) => [line.kind, line.total]) }
}
const pay = (connectionId: number, amount: number, on: string) => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method: "efectivo", reference: "", paidAt: at(on) })
const fee = (values: Partial<FeeRow> & { name: string }) => saveFee(admin, { amount: 10_000, tax: "regimen", erssan: false, billing: "mensual", fine: false, moment: null, active: true, ...values }, true)

describe("emitir la factura del mes", () => {
  useBoard()

  it("el ejemplo del diseño: el saldo anterior no vuelve a llevar tasa ni IVA", async () => {
    const id = await connect({ name: "Ana Benítez", document: [1, "1234567"] })
    await open("2026-12")
    await read(id, 10)
    await issue("2026-12", [id], "2026-12-31") // vence el 15/01/2027
    expect((await last(id)).document).toMatchObject({ total: 30_600, previousBalance: 0, erssan: 600, customerIdentity: "1234567" })
    await open("2027-01")
    await read(id, 29)
    await issue("2027-01", [id], "2027-02-14")
    const { document, amounts } = await last(id)
    expect(amounts).toEqual([["plan", 30_000], ["excedente", 10_000], ["mora", 453], ["tasa", 809]])
    expect(document).toMatchObject({ total: 41_250, rounding: 12, previousBalance: 30_600, vat: 0, exonerated: 40_453, exempt: 809, erssanBase: 40_453, erssan: 809, status: "pendiente", period: "2027-01", dueOn: "2027-03-01" })
    expect(document.detail).toMatchObject({ account: "SC-0001", reading: { previous: 10, current: 29, m3: 19, estimated: false }, cycle: { from: "2027-01-01", to: "2027-01-31" }, debts: [{ owed: 30_600, dueOn: "2027-01-15" }], history: [{ period: "2026-12", m3: 10 }], water: 40_000 })
    expect((await previewBills({ period: "2027-01", day: "2027-02-14" })).rows).toEqual([])
    expect([await balance("cobrar"), await balance("redondeo"), await balance("tasa")]).toEqual([71_850, 12, -1_409])
  })
  it("tres meses sin pagar: la tasa es el 2 % del agua y la mora de cada mes, nunca del saldo", async () => {
    const id = await connect({ name: "Ana" })
    let owed = 0
    for (const [at, period] of ["2026-12", "2027-01", "2027-02"].entries()) {
      await open(period)
      await read(id, 10 * (at + 1))
      await issue(period, [id])
      const { document, lines } = await last(id), own = lines.filter((line) => line.kind !== "tasa").reduce((sum, line) => sum + line.total, 0)
      expect(document).toMatchObject({ previousBalance: owed, erssan: Math.round(own * 0.02), total: own + Math.round(own * 0.02) - document.rounding })
      expect((owed + document.total) % 50).toBe(0)
      expect(own - 30_000).toBeLessThan(1_000) // lo único nuevo es la mora
      owed += document.total
    }
    expect(await balance("tasa")).toBe(-(await getDb().select().from(documents)).reduce((sum, row) => sum + row.erssan, 0))
  })
  it("la mora ya facturada no se cobra otra vez", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await issue("2026-12", [id], "2026-12-31") // 35.700, vence el 15/01
    await open("2027-01")
    await issue("2027-01", [id], "2027-01-31") // 16 días de mora
    await open("2027-02")
    await issue("2027-02", [id], "2027-02-28") // 28 días más de la primera, 13 de la segunda
    const [, second] = await getDb().select().from(documents).orderBy(asc(documents.id)), late = (await getDb().select().from(documentLines).where(eq(documentLines.kind, "mora")).orderBy(asc(documentLines.id))).map((line) => line.total)
    expect(late[0]).toBe(Math.round((35_700 * 0.18 * 16) / 365))
    expect(late[1]).toBe(Math.round((35_700 * 0.18 * 28) / 365) + Math.round((second.total * 0.18 * 13) / 365))
  })
  it("cambiar el régimen o un precio no cambia lo ya emitido", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await read(id, 10)
    await issue("2026-12", [id])
    const before = await last(id)
    await setSettings({ vatRegime: "gravada" })
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2027-01", amount: 33_000, includedM3: 15, excessPrice: 2_750, minimumUse: "general", minimumM3: 0, minimumAmount: 0 })
    expect(await last(id)).toEqual(before)
    await open("2027-01")
    await read(id, 20)
    await issue("2027-01", [id], "2027-01-05")
    const { document, lines } = await last(id)
    expect(lines[0]).toMatchObject({ kind: "plan", total: 33_000, tax: "gravado", vat: 3_000 })
    expect(document).toMatchObject({ vat: 3_000, taxed: 33_000, exempt: 600, erssanBase: 30_000 })
    expect(await balance("iva")).toBe(-3_000)
  })
  it("emitir dos veces a la vez deja una sola factura por conexión, con números seguidos", async () => {
    const ids: number[] = []
    for (const name of ["Ana", "Luis", "Eva"]) ids.push(await connect({ name, planId: base.fixedId }))
    await open("2026-12")
    const once = () => issueBills(admin, { period: "2026-12", connectionIds: ids, dueOn: "2027-01-15", issuedAt: at("2026-12-28") })
    const results = await Promise.all([once(), once()])
    expect(results[0].issued + results[1].issued).toBe(3)
    expect(results.flatMap((result) => result.skipped.map((item) => item.reason))).toEqual(Array(3).fill("Ya tiene su factura de Diciembre 2026"))
    expect((await getDb().select().from(documents).orderBy(asc(documents.number))).map((row) => row.number)).toEqual([1, 2, 3])
  })
  it("a quien le falta la lectura o el precio no se le emite, y el resto sale", async () => {
    const [ana, luis, eva] = [await connect({ name: "Ana" }), await connect({ name: "Luis" }), await connect({ name: "Eva", planId: base.fixedId })]
    await open("2026-12")
    await read(ana, 10)
    expect(await issue("2026-12", [ana, luis, eva])).toMatchObject({ issued: 2, total: 30_600 + 35_700, skipped: [{ connectionId: luis, reason: "Falta la lectura" }] })
    // Se puede emitir después, aunque ya se haya abierto otro período
    await read(luis, 16)
    await open("2027-01")
    expect((await previewBills({ period: "2026-12" })).rows).toMatchObject([{ connectionId: luis, skip: null, total: 33_150 }])
    expect(await issue("2026-12", [luis])).toMatchObject({ issued: 1 })
  })
  it("sin facturar los meses anteriores no se cambia de plan: saldrían con el nuevo", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await open("2027-01")
    await expect(changePlan(admin, { connectionId: id, planId: await savePlan(admin, { name: "Social", categoryId: base.categoryId, metered: false, active: true }) })).rejects.toThrow("emití la factura de Diciembre 2026")
    await expect(installMeter(admin, { connectionId: id, planId: base.meteredId, meterNumber: "N-1", initialReading: 0, installedOn: "2027-01-02" })).rejects.toThrow("emití la factura de Diciembre 2026")
    await issue("2026-12", [id])
    await installMeter(admin, { connectionId: id, planId: base.meteredId, meterNumber: "N-1", initialReading: 0, installedOn: "2027-01-02" })
  })
  it("sin timbrado, o con un vencimiento que no puede ser, no se emite nada", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    const attempt = (dueOn: string, confirmed = false) => issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn, issuedAt: at("2026-12-28") }, confirmed)
    await expect(attempt("2026-12-28")).rejects.toThrow("posterior")
    await expect(attempt("2027-01-02")).rejects.toBeInstanceOf(ConfirmError)
    await setSettings({ timbrado: "" })
    await expect(attempt("2027-01-15")).rejects.toThrow("timbrado")
    expect(await getDb().$count(documents)).toBe(0)
    await setSettings({ timbrado: "12345678" })
    expect(await attempt("2027-01-02", true)).toMatchObject({ issued: 1 })
  })
  it("entre un vencimiento y el siguiente van de 25 a 35 días: si no, pide confirmar (Reglamento de Calidad, art. 78)", async () => {
    const [ana, luis] = [await connect({ name: "Ana", planId: base.fixedId }), await connect({ name: "Luis", planId: base.fixedId, billedFrom: "2027-01" })]
    await open("2026-12")
    await issue("2026-12", [ana], "2026-12-31") // vence el 15/01/2027
    await open("2027-01")
    const attempt = (ids: number[], dueOn: string, confirmed = false) => issueBills(admin, { period: "2027-01", connectionIds: ids, dueOn, issuedAt: at("2027-01-28") }, confirmed)
    // 24 y 36 días
    for (const dueOn of ["2027-02-08", "2027-02-20"]) await expect(attempt([ana], dueOn)).rejects.toThrow(/15\/01\/2027.*art\. 78/)
    expect(await attempt([luis], "2027-02-20")).toMatchObject({ issued: 1 }) // no tiene uno anterior
    expect(await attempt([ana], "2027-02-19")).toMatchObject({ issued: 1 })
    await open("2027-02")
    expect(await issueBills(admin, { period: "2027-02", connectionIds: [ana, luis], dueOn: "2027-04-15", issuedAt: at("2027-02-28") }, true)).toMatchObject({ issued: 2 })
  })
  it("una factura grande sin documento del socio espera a que se lo cargue", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await read(id, 3_000)
    const { skipped } = await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-15", issuedAt: at("2026-12-28") })
    expect(skipped).toMatchObject([{ reason: expect.stringMatching(/7\.000\.000.*documento/) }])
    expect(await getDb().$count(documents)).toBe(0)
  })
  it("los servicios de todos los meses y lo pendiente van una sola vez; una multa no entra nunca", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    const [sewer, change, fine] = [await fee({ name: "Alcantarillado", amount: 12_000, erssan: true }), await fee({ name: "Cambio de medidor" }), await fee({ name: "Multa", fine: true, billing: "aparte" })]
    await addService(admin, { connectionId: id, feeId: sewer, fromPeriod: "2026-12", untilPeriod: "2026-12" })
    await addCharge(admin, { connectionId: id, feeId: change, quantity: 2, unitPrice: 50_000, note: "" })
    await expect(addCharge(admin, { connectionId: id, feeId: fine, quantity: 1, unitPrice: 100_000, note: "" })).rejects.toThrow("aparte")
    await open("2026-12")
    await issue("2026-12", [id])
    expect((await last(id)).amounts).toEqual([["plan", 35_000], ["arancel", 12_000], ["arancel", 100_000], ["tasa", 940]])
    expect((await getDb().select().from(charges))[0].documentId).toBe((await last(id)).document.id)
    await open("2027-01")
    await issue("2027-01", [id], "2027-01-05")
    expect((await last(id)).amounts).toEqual([["plan", 35_000], ["tasa", 700]])
  })
  it("la planilla muestra los importes de lo ya facturado, y los períodos cuánto se facturó en cada uno", async () => {
    const id = await connect({ name: "Ana", meter: "A-1" })
    await open("2026-12")
    await read(id, 29)
    await addCharge(admin, { connectionId: id, feeId: await fee({ name: "Cambio de llave" }), quantity: 1, unitPrice: 10_000, note: "" })
    expect((await listReadings("2026-12")).rows[0].billed).toBeNull()
    expect(await listPeriods()).toMatchObject([{ period: "2026-12", documents: 0, total: 0 }])
    await issue("2026-12", [id])
    const { document, lines } = await last(id), water = lines.filter((line) => line.kind === "plan" || line.kind === "excedente").reduce((sum, line) => sum + line.total, 0)
    expect(water).toBe(document.total - document.erssan - 10_000)
    expect((await listReadings("2026-12")).rows[0].billed).toEqual({ water, vat: document.vat, erssan: document.erssan, rounding: 0, total: document.total })
    expect(await listPeriods()).toMatchObject([{ period: "2026-12", documents: 1, total: document.total }])
    await annulDocument(admin, { documentId: document.id, reason: "Lectura mal cargada" })
    expect(await listPeriods()).toMatchObject([{ documents: 0, total: 0 }])
  })
  it("cada factura deja su asiento con la fecha y el comprobante", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await issue("2026-12", [id])
    expect(await getDb().select().from(journalEntries)).toMatchObject([{ date: "2026-12-28", kind: "factura", concept: "Factura 001-001-0000001, SC-0001 Ana", documentId: (await last(id)).document.id }])
  })
})

describe("cortadas, suspendidas y de baja", () => {
  useBoard()
  const status = (id: number, value: "cortada") => getDb().update(connections).set({ status: value }).where(eq(connections.id, id))

  it("durante el corte se cobra lo que diga el ajuste", async () => {
    await useMinimum("piso")
    const id = await connect({ name: "Ana" })
    await status(id, "cortada")
    for (const [at, [cutCharge, expected]] of ([["minimo", 18_350], ["plan", 30_600]] as const).entries()) {
      const period = `2027-0${at + 1}`
      if (!at) await open("2026-12")
      await open(period)
      await setSettings({ cutCharge, lateRate: 0 })
      await issue(period, [id])
      expect((await last(id)).document.total).toBe(expected)
    }
    await open("2027-03")
    await setSettings({ cutCharge: "nada" })
    expect(await issue("2027-03", [id])).toMatchObject({ issued: 0, skipped: [{ reason: "No hay nada para cobrar" }] })
  })
  it("suspendida no se factura, salvo lo que ya había consumido", async () => {
    const [ana, luis] = [await connect({ name: "Ana" }), await connect({ name: "Luis" })]
    await open("2026-12")
    await read(ana, 8)
    await suspendConnection(admin, { connectionId: ana, reason: "Se va de viaje" })
    await suspendConnection(admin, { connectionId: luis, reason: "Casa vacía" })
    await issue("2026-12", [ana, luis])
    expect((await getDb().select().from(documents)).map((row) => row.connectionId)).toEqual([ana])
    await open("2027-01")
    expect((await previewBills({ period: "2027-01" })).rows).toEqual([])
  })
  it("de baja, sale una última factura con lo leído", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await read(id, 20)
    await terminateConnection(admin, { connectionId: id, reason: "Vendió la casa" })
    await issue("2026-12", [id])
    expect((await last(id)).document.total).toBe(43_350)
  })
})

describe("medidor nuevo", () => {
  useBoard()

  it("durante dos períodos paga lo menor entre lo que medía y lo que pagaba antes", async () => {
    await setSettings({ lateRate: 0 })
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await installMeter(admin, { connectionId: id, planId: base.meteredId, meterNumber: "N-1", initialReading: 0, installedOn: "2026-12-01" })
    const paid: number[] = [], byMeter: unknown[] = []
    for (const [at, period] of ["2026-12", "2027-01", "2027-02"].entries()) {
      if (at) await open(period)
      await read(id, [30, 40, 70][at]) // 30, 10 y 30 m³
      expect((await previewBills({ period, day: `${period}-28` })).rows[0].byMeter).toBe([68_850, 0, 0][at])
      await issue(period, [id])
      paid.push((await last(id)).lines[0].total + ((await last(id)).lines.find((line) => line.kind === "excedente")?.total ?? 0))
      byMeter.push((await last(id)).document.detail.byMeter)
    }
    // 30 m³ medidos serían 67.500: paga los 35.000 de antes; 10 m³ son 30.000; al tercero ya no se compara
    expect(paid).toEqual([35_000, 30_000, 67_500])
    // La primera factura guarda cuánto habría sido por el medidor, con su tasa, para informarlo
    expect(byMeter).toEqual([68_850, undefined, undefined])
  })
  it("un consumo estimado no se informa como si lo hubiera marcado el medidor", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await installMeter(admin, { connectionId: id, planId: base.meteredId, meterNumber: "N-1", initialReading: 0, installedOn: "2026-12-01" })
    await estimateReading(admin, { connectionId: id, reason: "sin acceso", m3: 30 })
    await issue("2026-12", [id])
    expect((await last(id)).document.detail).toMatchObject({ water: 35_000, reading: { estimated: true } })
    expect((await last(id)).document.detail).not.toHaveProperty("byMeter")
  })
})

describe("períodos estimados", () => {
  useBoard()
  /** Dos períodos leídos de 15 m³, uno estimado en 15 y ya facturado, y la lectura siguiente */
  async function estimated(next: number, settled: "impaga" | "paga", document: [number, string] = [1, "1234567"]) {
    await setSettings({ lateRate: 0 })
    const id = await connect({ name: "Ana", document, billedFrom: "2026-10" })
    await open("2026-10")
    await read(id, 27)
    await issue("2026-10", [id])
    await open("2026-11")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    await issue("2026-11", [id])
    if (settled === "paga") await pay(id, 122_400, "2026-11-29")
    await open("2026-12")
    await read(id, 27 + next)
    return id
  }
  const november = async () => (await getDb().select().from(readings).where(eq(readings.period, "2026-11")))[0]

  it("si se consumió más, la diferencia se suma a la factura", async () => {
    const id = await estimated(60, "impaga") // 30 por período: 3 m³ más en noviembre
    await issue("2026-12", [id])
    const { document, amounts } = await last(id)
    expect(amounts).toEqual([["plan", 30_000], ["excedente", 37_500], ["ajuste", 7_500], ["tasa", 1_500]])
    expect(await november()).toMatchObject({ m3: 27, realM3: 30, settled: true, adjustedBy: document.id })
  })
  it("si se consumió menos y no se pagó, una nota de crédito baja la deuda", async () => {
    const id = await estimated(34, "impaga") // 17 por período: 10 m³ menos en noviembre
    expect((await previewBills({ period: "2026-12", day: "2026-12-28" })).rows).toMatchObject([{ refund: 25_500, previousBalance: 122_400 - 25_500, credit: 0 }])
    expect(await issue("2026-12", [id])).toMatchObject({ issued: 1, notes: 1 })
    const note = await last(id, CREDIT_NOTE)
    expect(note.document).toMatchObject({ total: 25_500, purpose: "nota", reason: 8, customerIdentity: "1234567" })
    expect(note.amounts).toEqual([["excedente", 25_000], ["tasa", 500]])
    expect(await november()).toMatchObject({ settled: true, adjustedBy: note.document.id })
    expect(await balance("cobrar")).toBe(122_400 - 25_500 + 35_700)
  })
  it("si ya se había pagado, lo devuelto queda a favor y paga la factura nueva", async () => {
    const id = await estimated(34, "paga")
    await issue("2026-12", [id])
    expect((await last(id)).document).toMatchObject({ total: 35_700, previousBalance: 0, appliedCredit: 25_500 })
    expect(await balance("cobrar")).toBe(35_700 - 25_500)
  })
  it("sin documento del socio no se le puede hacer la nota: la factura espera", async () => {
    const id = await estimated(34, "impaga", [-1, ""])
    const { skipped } = await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-15", issuedAt: at("2026-12-28") })
    expect(skipped).toMatchObject([{ reason: expect.stringMatching(/Noviembre 2026.*documento/) }])
    expect(await getDb().$count(documents, eq(documents.documentType, CREDIT_NOTE))).toBe(0)
    expect(await november()).toMatchObject({ settled: false })
  })
  it("un estimado que no se llegó a facturar sale con el consumo de verdad", async () => {
    await setSettings({ lateRate: 0 })
    const id = await connect({ name: "Ana", billedFrom: "2026-11" })
    await open("2026-11")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso", m3: 30 })
    await open("2026-12")
    await read(id, 34)
    await issue("2026-12", [id])
    expect((await last(id)).document.total).toBe(35_700)
    await issue("2026-11", [id], "2026-12-29")
    expect((await last(id)).document).toMatchObject({ total: 35_700, detail: expect.objectContaining({ reading: expect.objectContaining({ m3: 17, estimated: true }) }) })
    expect(await november()).toMatchObject({ m3: 17, settled: true })
  })
})

describe("saldo a favor", () => {
  useBoard()

  it("lo que se pagó de más se descuenta solo de la factura siguiente", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await issue("2026-12", [id])
    await pay(id, 50_000, "2026-12-29")
    await open("2027-01")
    await issue("2027-01", [id], "2027-01-05")
    expect((await last(id)).document).toMatchObject({ total: 35_700, previousBalance: 0, appliedCredit: 14_300 })
    expect(await balance("cobrar")).toBe(21_400)
    expect((await getDb().select().from(journalEntries).orderBy(asc(journalEntries.id))).map((row) => row.kind)).toEqual(["factura", "cobro", "factura", "favor"])
  })
})

describe("factura aparte", () => {
  useBoard()
  const separate = async (connectionId: number, { lines, ...values }: Partial<Parameters<typeof issueSeparate>[1]> = {}) =>
    issueSeparate(admin, { requestId: randomUUID(), connectionId, lines: lines ?? [{ feeId: await fee({ name: "Conexión nueva", amount: 350_000, billing: "aparte" }), quantity: 1 }], cash: null, dueOn: "2027-01-15", issuedAt: at("2026-12-28"), ...values })

  it("a crédito queda como deuda, sin tasa ERSSAN y con su vencimiento", async () => {
    const id = await connect({ name: "Ana", active: false })
    await separate(id)
    expect((await last(id)).document).toMatchObject({ purpose: "aparte", period: null, total: 350_000, erssan: 0, dueOn: "2027-01-15", cashMethod: null })
    expect(await getDb().select().from(receivables)).toMatchObject([{ total: 350_000, paid: 0, dueOn: "2027-01-15", reference: "001-001-0000001" }])
  })
  it("al contado queda cobrada, con su recibo, aunque deba otras", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await issue("2026-12", [id])
    const documentId = await separate(id, { cash: { method: "efectivo", reference: "" }, dueOn: null })
    expect((await last(id)).document).toMatchObject({ id: documentId, dueOn: null, cashMethod: "efectivo", previousBalance: 0 })
    expect(await getDb().select().from(payments)).toMatchObject([{ receipt: 1, amount: 350_000, method: "efectivo", documentId }])
    expect(await balance("caja")).toBe(350_000)
    expect(await balance("cobrar")).toBe(35_700)
  })
  it("una multa va aparte y en su propia cuenta", async () => {
    const id = await connect({ name: "Ana" })
    await separate(id, { lines: [{ feeId: await fee({ name: "Conexión clandestina", amount: 0, billing: "aparte", fine: true }), quantity: 1, amount: 500_000 }] })
    expect((await last(id)).lines).toMatchObject([{ total: 500_000, fine: true }])
    expect(await balance("multas")).toBe(-500_000)
  })
  it("repetir el mismo pedido, incluso a la vez, no factura dos veces", async () => {
    const id = await connect({ name: "Ana" }), feeId = await fee({ name: "Cambio de titular", amount: 40_000, billing: "aparte" }), requestId = randomUUID()
    const once = () => separate(id, { requestId, lines: [{ feeId, quantity: 1 }] })
    const [first, second] = await Promise.all([once(), once()])
    expect(first).toBe(second)
    expect(await once()).toBe(first)
    expect(await getDb().$count(documents)).toBe(1)
  })
  it("sin importe o sin vencimiento no se emite", async () => {
    const id = await connect({ name: "Ana" }), feeId = await fee({ name: "Medidor", amount: 0, billing: "aparte" })
    await expect(separate(id, { lines: [{ feeId, quantity: 1 }] })).rejects.toThrow("importe de Medidor")
    await expect(separate(id, { lines: [] })).rejects.toThrow("Elegí")
    await expect(separate(id, { dueOn: null })).rejects.toThrow("vencimiento")
  })
})
