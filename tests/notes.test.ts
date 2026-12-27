import { randomUUID } from "node:crypto"
import { and, asc, desc, eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { allocations, charges, documentLines, documents, journalEntries, payments, readings, receivables } from "@/lib/db/schema"
import { issueBills, issueSeparate, previewBills } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { addCharge } from "@/lib/services/customers"
import { annulDocument } from "@/lib/services/annulment"
import { createCreditNote, createDebitNote } from "@/lib/services/notes"
import { registerPayment } from "@/lib/services/payments"
import { estimateReading } from "@/lib/services/readings"
import { debtOf, favorOf } from "@/lib/services/receivables"
import { exampleBill } from "./bills"
import { admin, at, base, connect, open, read, setSettings, useBoard } from "./helpers"
import { balance } from "./books"

const issue = (id: number, period: string, on = `${period}-28`) => issueBills(admin, { period, connectionIds: [id], dueOn: "2027-06-30", issuedAt: at(on) }, true)
const pay = (connectionId: number, amount: number, on = "2026-12-29") => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method: "efectivo", reference: "", paidAt: at(on) })
const last = async (connectionId: number, type = 1) => (await getDb().select().from(documents).where(and(eq(documents.connectionId, connectionId), eq(documents.documentType, type))).orderBy(desc(documents.id)).limit(1))[0]
const linesOf = (documentId: number) => getDb().select().from(documentLines).where(eq(documentLines.documentId, documentId)).orderBy(asc(documentLines.id))
const debt = async (documentId: number) => (await getDb().select().from(receivables).where(eq(receivables.documentId, documentId)))[0]
/** Una factura de 35.700: 35.000 de plan y 700 de tasa */
async function invoiced(document: [number, string] = [1, "1234567"]) {
  const id = await connect({ name: "Ana", document, planId: base.fixedId })
  await open("2026-12")
  await issue(id, "2026-12")
  const invoice = await last(id)
  return { id, invoice, plan: (await linesOf(invoice.id))[0] }
}
const credit = (documentId: number, lineId: number, amount: number, requestId = randomUUID()) => createCreditNote(admin, { requestId, documentId, reason: 1, lines: [{ lineId, amount }] })

describe("nota de crédito", () => {
  useBoard()

  it("sobre una factura impaga baja la deuda, con su parte de la tasa", async () => {
    const { id, invoice, plan } = await invoiced()
    const noteId = await credit(invoice.id, plan.id, 10_000)
    expect(await last(id, 5)).toMatchObject({ id: noteId, total: 10_200, erssan: 200, relatedDocumentId: invoice.id, reason: 1, dueOn: null, number: 1 })
    expect(await debt(invoice.id)).toMatchObject({ total: 25_500, erssan: 500, paid: 0 })
    expect(await balance("servicio")).toBe(-25_000)
  })
  it("sobre una factura paga deja saldo a favor y descuenta la tasa que ya se había cobrado", async () => {
    const { id, invoice, plan } = await invoiced()
    await pay(id, 35_700)
    await credit(invoice.id, plan.id, 10_000)
    expect(await favorOf(id)).toBe(10_200)
    expect((await getDb().select().from(allocations)).reduce((sum, row) => sum + row.erssan, 0)).toBe(500)
  })
  it("sobre una con pago parcial, queda a favor solo lo que se pasó", async () => {
    const { id, invoice, plan } = await invoiced()
    await pay(id, 30_000)
    await credit(invoice.id, plan.id, 10_000)
    expect(await debt(invoice.id)).toMatchObject({ total: 25_500, paid: 25_500 })
    expect(await favorOf(id)).toBe(4_500)
  })
  it("si lo pagado no alcanzaba ni para la tasa, también se corrige lo que se cuenta como cobrado", async () => {
    const { id, invoice, plan } = await invoiced()
    await pay(id, 600)
    await credit(invoice.id, plan.id, 30_000)
    expect(await debt(invoice.id)).toMatchObject({ total: 5_100, erssan: 100, paid: 600 })
  })
  it("lo que queda a favor paga otra factura que se deba", async () => {
    const { id, invoice, plan } = await invoiced()
    await pay(id, 35_700)
    await open("2027-01")
    await issue(id, "2027-01", "2027-01-05")
    await credit(invoice.id, plan.id, 10_000)
    expect(await debtOf(id)).toMatchObject({ owed: 25_500 })
    expect(await favorOf(id)).toBe(0)
  })
  it("no se devuelve más de lo que se facturó, contando las notas anteriores", async () => {
    const { invoice, plan } = await invoiced()
    await expect(credit(invoice.id, plan.id, 35_001)).rejects.toThrow("quedan Gs. 35.000")
    await credit(invoice.id, plan.id, 10_000)
    await expect(credit(invoice.id, plan.id, 25_001)).rejects.toThrow("quedan Gs. 25.000")
    await credit(invoice.id, plan.id, 25_000)
    expect(await debt(invoice.id)).toMatchObject({ total: 0, erssan: 0 })
    await expect(createCreditNote(admin, { requestId: randomUUID(), documentId: invoice.id, reason: 1, lines: [] })).rejects.toThrow("Elegí qué devolver")
  })
  it("una factura redondeada se devuelve entera, de a partes: la deuda queda en cero y las notas no pasan lo que se cobró", async () => {
    const { connectionId, id } = await exampleBill(), lines = await linesOf(id), of = (kind: string) => lines.find((line) => line.kind === kind)!.id
    const give = (...chosen: [string, number][]) => createCreditNote(admin, { requestId: randomUUID(), documentId: id, reason: 1, lines: chosen.map(([kind, amount]) => ({ lineId: of(kind), amount })) })
    await give(["plan", 30_000])
    expect(await last(connectionId, 5)).toMatchObject({ total: 30_600, rounding: 0 })
    // Lo que queda son 10.662, pero de esta factura solo se cobraron 41.250
    const second = await give(["excedente", 10_000], ["mora", 453])
    expect(await last(connectionId, 5)).toMatchObject({ id: second, total: 10_650, rounding: 12, erssan: 209 })
    expect(await debt(id)).toMatchObject({ total: 0, erssan: 0 })
    expect(await balance("redondeo")).toBe(0)
    await annulDocument(admin, { documentId: second, reason: "Se devolvió de más" })
    expect(await debt(id)).toMatchObject({ total: 10_650, erssan: 209 })
    expect(await balance("redondeo")).toBe(12)
    // Devolviendo todo menos el redondeo ya no queda nada
    await give(["excedente", 10_000], ["mora", 441])
    expect(await debt(id)).toMatchObject({ total: 0, erssan: 0 })
    await expect(give(["mora", 12])).rejects.toThrow("La factura de Enero 2027 ya se devolvió entera")
  })
  it("repetir el mismo pedido no devuelve dos veces", async () => {
    const { invoice, plan } = await invoiced(), requestId = randomUUID()
    const [first, second] = await Promise.all([credit(invoice.id, plan.id, 10_000, requestId), credit(invoice.id, plan.id, 10_000, requestId)])
    expect(first).toBe(second)
    expect(await debt(invoice.id)).toMatchObject({ total: 25_500 })
  })
  it("sin documento del socio no sale: la DNIT lo exige", async () => {
    const { invoice, plan } = await invoiced([-1, ""])
    await expect(credit(invoice.id, plan.id, 10_000)).rejects.toThrow(/Diciembre 2026.*documento del socio/)
  })
})

describe("nota de débito", () => {
  useBoard()

  it("también se cobra redondeada", async () => {
    const { id, invoice } = await invoiced()
    await createDebitNote(admin, { requestId: randomUUID(), documentId: invoice.id, reason: 8, lines: [{ description: "Consumo no facturado", amount: 10_037, erssan: true }], dueOn: "2027-06-30" })
    expect(await last(id, 6)).toMatchObject({ total: 10_200, rounding: 38, erssan: 201 })
  })
  it("suma una deuda nueva con su tasa, sin tocar la factura", async () => {
    const { id, invoice } = await invoiced()
    const noteId = await createDebitNote(admin, { requestId: randomUUID(), documentId: invoice.id, reason: 8, lines: [{ description: "Consumo no facturado", amount: 10_000, erssan: true }], dueOn: "2027-06-30" })
    expect(await last(id, 6)).toMatchObject({ id: noteId, total: 10_200, erssan: 200, relatedDocumentId: invoice.id, dueOn: "2027-06-30" })
    expect(await debt(noteId)).toMatchObject({ kind: "debito", total: 10_200, erssan: 200 })
    expect(await debtOf(id)).toMatchObject({ owed: 45_900 })
    expect(await debt(invoice.id)).toMatchObject({ total: 35_700 })
  })
})

describe("anular una factura", () => {
  useBoard()
  const annul = (documentId: number) => annulDocument(admin, { documentId, reason: "Lectura mal cargada" })

  it("la conexión vuelve a quedar sin factura, con su lectura, sus cargos y su mora para volver a emitirla", async () => {
    const id = await connect({ name: "Ana", document: [1, "1234567"] })
    await open("2026-12")
    await read(id, 10)
    await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-15", issuedAt: at("2026-12-31") })
    await open("2027-01")
    await read(id, 29)
    const feeId = await saveFee(admin, { name: "Llave de paso", amount: 20_000, tax: "regimen", erssan: false, billing: "mensual", fine: false, moment: null, active: true })
    await addCharge(admin, { connectionId: id, feeId, quantity: 1, unitPrice: 20_000, note: "" })
    await issue(id, "2027-01", "2027-02-14")
    const before = await last(id)
    expect(before.total).toBe(61_250)
    await annul(before.id)
    expect(await last(id)).toMatchObject({ status: "cancelado" })
    expect(await debtOf(id)).toMatchObject({ owed: 30_600 })
    expect([(await getDb().select().from(charges))[0].documentId, (await getDb().select().from(readings).where(eq(readings.period, "2027-01")))[0].documentId]).toEqual([null, null])
    expect(await balance("mora")).toBe(0)
    await issue(id, "2027-01", "2027-02-14")
    expect(await last(id)).toMatchObject({ total: 61_250, previousBalance: 30_600, number: 3 })
  })
  it("si ya se había pagado, la plata queda a favor y paga la que se vuelve a emitir", async () => {
    const { id, invoice } = await invoiced()
    await pay(id, 35_700)
    await annul(invoice.id)
    expect(await favorOf(id)).toBe(35_700)
    await issue(id, "2026-12")
    expect(await last(id)).toMatchObject({ appliedCredit: 35_700 })
    expect(await debtOf(id)).toMatchObject({ owed: 0 })
  })
  it("una al contado se anula con su cobro: la plata vuelve a salir de la caja", async () => {
    const { id } = await invoiced()
    const feeId = await saveFee(admin, { name: "Medidor", amount: 300_000, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: null, active: true })
    await annul(await issueSeparate(admin, { requestId: randomUUID(), connectionId: id, lines: [{ feeId, quantity: 1 }], cash: { method: "efectivo", reference: "" }, dueOn: null }))
    expect((await getDb().select().from(payments))[0].voidedAt).not.toBeNull()
    expect([await balance("caja"), await favorOf(id)]).toEqual([0, 0])
    expect(await debtOf(id)).toMatchObject({ owed: 35_700 })
  })
  it("el asiento que la anula va con la fecha de la factura, así el mes coincide con el libro de ventas", async () => {
    const { invoice } = await invoiced()
    await annul(invoice.id)
    expect(await getDb().select().from(journalEntries).orderBy(asc(journalEntries.id))).toMatchObject([{ date: "2026-12-28", kind: "factura" }, { date: "2026-12-28", kind: "anulacion", documentId: invoice.id }])
  })
  it("si otra posterior ya cobró su mora, primero hay que anular esa", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-15", issuedAt: at("2026-12-28") })
    const first = await last(id)
    await open("2027-01")
    await issue(id, "2027-01", "2027-02-14")
    await expect(annul(first.id)).rejects.toThrow("Primero anulá la factura de Enero 2027")
    await annul((await last(id)).id)
    await annul(first.id)
    expect(await debtOf(id)).toMatchObject({ owed: 0 })
  })
  it("con una nota emitida sobre ella ya no se anula", async () => {
    const { invoice, plan } = await invoiced()
    await credit(invoice.id, plan.id, 10_000)
    await expect(annul(invoice.id)).rejects.toThrow("nota de crédito")
  })
  it("una nota de crédito anulada vuelve a cargar la deuda", async () => {
    const { id, invoice, plan } = await invoiced()
    await pay(id, 35_700)
    const noteId = await credit(invoice.id, plan.id, 10_000)
    await annul(noteId)
    expect(await debt(invoice.id)).toMatchObject({ total: 35_700, erssan: 700, paid: 35_700 })
    expect(await favorOf(id)).toBe(0)
    await credit(invoice.id, plan.id, 35_000) // otra vez se puede devolver todo
  })
  it("una nota de débito anulada deja de deberse", async () => {
    const { id, invoice } = await invoiced()
    await annul(await createDebitNote(admin, { requestId: randomUUID(), documentId: invoice.id, reason: 8, lines: [{ description: "Consumo no facturado", amount: 10_000, erssan: true }], dueOn: "2027-06-30" }))
    expect(await debtOf(id)).toMatchObject({ owed: 35_700 })
  })
  /** Octubre leído en 27 m³, noviembre estimado en 27 y diciembre leído: todo facturado */
  async function estimated(next: number) {
    await setSettings({ lateRate: 0 })
    const id = await connect({ name: "Ana", document: [1, "1234567"], billedFrom: "2026-10" })
    await open("2026-10")
    await read(id, 27)
    await issue(id, "2026-10")
    await open("2026-11")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    await issue(id, "2026-11")
    await open("2026-12")
    await read(id, 27 + next)
    await issue(id, "2026-12")
    return { id, invoice: await last(id) }
  }
  it("la de un período estimado no se anula si otra posterior ya cobró la diferencia", async () => {
    const { id } = await estimated(60), [november] = await getDb().select().from(documents).where(and(eq(documents.connectionId, id), eq(documents.period, "2026-11")))
    await expect(annul(november.id)).rejects.toThrow("Primero anulá la factura de Diciembre 2026")
  })
  it("la diferencia de un período estimado se vuelve a cobrar", async () => {
    const { id, invoice } = await estimated(60)
    await annul(invoice.id)
    await issue(id, "2026-12")
    const again = await last(id)
    expect(again.total).toBe(invoice.total)
    expect((await linesOf(again.id)).map((line) => line.kind)).toContain("ajuste")
  })
  it("lo que ya se devolvió con una nota de crédito no se devuelve otra vez", async () => {
    const { id, invoice } = await estimated(34), owed = await debtOf(id)
    await annul(invoice.id)
    expect((await previewBills({ period: "2026-12", connectionIds: [id] })).rows).toMatchObject([{ total: invoice.total, refund: 0 }])
    await issue(id, "2026-12")
    expect(await getDb().$count(documents, eq(documents.documentType, 5))).toBe(1)
    expect(await debtOf(id)).toEqual(owed)
  })
})
