import { randomUUID } from "node:crypto"
import { asc, desc, eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { accounts, documentLines, documents } from "@/lib/db/schema"
import { parseRange } from "@/lib/domain/dates"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills } from "@/lib/services/billing"
import { accountLedger, listAccounts, listEntries, manualAccounts, saveAccount, saveEntry, trialBalance, voidEntry } from "@/lib/services/bookkeeping"
import { erssanMonths, erssanStatement, registerDeposit, voidDeposit } from "@/lib/services/erssan"
import { createCreditNote } from "@/lib/services/notes"
import { paymentTotals, registerPayment, voidPayment } from "@/lib/services/payments"
import { addOpening } from "@/lib/services/openings"
import { aging, dashboard, salesBook } from "@/lib/services/reports"
import { admin, at, base, connect, open, read, setSettings, useBoard } from "./helpers"
import { balance } from "./books"

const pay = (connectionId: number, amount: number, on: string) => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method: "efectivo", reference: "", paidAt: at(on) })
const issue = (ids: number[], period: string, dueOn: string) => issueBills(admin, { period, connectionIds: ids, dueOn, issuedAt: at(`${period}-28`) }, true)
const last = async () => (await getDb().select().from(documents).orderBy(desc(documents.id)).limit(1))[0]
/** Ana y Luis, sin medidor, con la factura de noviembre: 35.700 cada una, 700 de tasa */
async function november() {
  await setSettings({ lateRate: 0 })
  const [ana, luis] = [await connect({ name: "Ana", document: [1, "1234567"], planId: base.fixedId, billedFrom: "2026-11" }), await connect({ name: "Luis", planId: base.fixedId, billedFrom: "2026-11" })]
  await open("2026-11")
  await issue([ana, luis], "2026-11", "2026-12-12")
  return { ana, luis }
}

describe("tasa ERSSAN", () => {
  useBoard()

  it("se deposita lo que se cobró en el mes, antes del día 10 del siguiente", async () => {
    const { ana, luis } = await november()
    await pay(ana, 35_700, "2026-12-05")
    await pay(luis, 200, "2026-12-31")
    await pay(luis, 35_500, "2027-01-02")
    expect(await erssanStatement("2026-12")).toMatchObject({ collected: 35_900, fee: 900, deposited: 0, pending: 900, dueOn: "2027-01-09" })
    expect(await erssanStatement("2027-01")).toMatchObject({ collected: 35_500, fee: 500 })
    expect(await erssanStatement("2026-11")).toMatchObject({ billed: 1_400, fee: 0 })
  })
  it("un cobro anulado se descuenta en el mes en que se anula: el anterior ya se pudo haber depositado", async () => {
    const { ana } = await november(), payment = await pay(ana, 35_700, "2026-11-30")
    await voidPayment(admin, { paymentId: payment, reason: "Duplicado" })
    expect(await erssanStatement("2026-11")).toMatchObject({ fee: 700 })
    expect(await erssanStatement("2027-03")).toMatchObject({ fee: -700, previous: 700 })
  })
  it("el depósito queda asentado, no se repite y se puede anular", async () => {
    const { ana } = await november()
    await pay(ana, 35_700, "2026-12-05")
    const requestId = randomUUID(), deposit = () => registerDeposit(admin, { requestId, month: "2026-12", amount: 700, depositedOn: "2027-01-05", reference: "Boleta 123", from: "banco" })
    const id = await deposit()
    expect(await deposit()).toBe(id)
    expect(await erssanStatement("2026-12")).toMatchObject({ deposited: 700, pending: 0, deposits: [{ amount: 700, reference: "Boleta 123" }] })
    expect([await balance("tasa"), await balance("banco")]).toEqual([-700, -700])
    await expect(registerDeposit(admin, { requestId: randomUUID(), month: "2026-12", amount: 1, depositedOn: "2027-01-05", reference: "", from: "caja" })).rejects.toThrow("no falta depositar")
    await voidDeposit(admin, { depositId: id, reason: "Otro mes" })
    expect(await erssanStatement("2026-12")).toMatchObject({ deposited: 0, pending: 700 })
    await expect(voidDeposit(admin, { depositId: id, reason: "Otro mes" })).rejects.toThrow("ya está anulado")
  })
})

describe("tasa ERSSAN mes por mes", () => {
  useBoard()

  it("lo cobrado, su tasa, lo depositado y lo que falta; lo anulado no cuenta", async () => {
    const { ana, luis } = await november()
    await pay(ana, 35_700, "2026-12-05")
    await pay(luis, 35_700, "2027-01-02")
    const deposit = (amount: number) => registerDeposit(admin, { requestId: randomUUID(), month: "2026-12", amount, depositedOn: "2027-01-08", reference: "77", from: "caja" })
    await deposit(500)
    await voidDeposit(admin, { depositId: await deposit(200), reason: "Cargado dos veces" })
    const months = await erssanMonths("2026-11", "2027-01")
    expect(months).toEqual([
      { month: "2026-11", collected: 0, fee: 0, deposited: 0, left: 0 },
      { month: "2026-12", collected: 35_700, fee: 700, deposited: 500, left: 200 },
      { month: "2027-01", collected: 35_700, fee: 700, deposited: 0, left: 700 },
    ])
    const { pending, previous } = await erssanStatement("2027-01")
    expect(months.reduce((sum, row) => sum + row.left, 0)).toBe(pending + previous)
  })
})

describe("libro de ventas", () => {
  useBoard()

  it("una nota de crédito resta, una factura anulada va en cero, y el IVA es el del balance", async () => {
    await setSettings({ vatRegime: "gravada" })
    const { ana } = await november(), invoice = await last() // la de Luis
    await annulDocument(admin, { documentId: invoice.id, reason: "Mal emitida" })
    const [anas] = await getDb().select().from(documents).where(eq(documents.connectionId, ana)), [plan] = await getDb().select().from(documentLines).where(eq(documentLines.documentId, anas.id)).orderBy(asc(documentLines.id))
    await createCreditNote(admin, { requestId: randomUUID(), documentId: anas.id, reason: 1, lines: [{ lineId: plan.id, amount: 11_000 }] })
    const { rows, totals } = await salesBook(parseRange("2026-11-01", "2027-12-31"))
    expect(rows.map((row) => [row.documentType, row.voided, row.total, row.vat])).toEqual([[1, false, 35_600, 3_182], [1, true, 0, 0], [5, false, -11_200, -1_000]])
    // Lo que falta para que sumen es el redondeo
    expect(rows.map((row) => row.rounding)).toEqual([36, 0, 0])
    expect(totals.base + totals.vat + totals.exonerated + totals.exempt - totals.rounding).toBe(totals.total)
    expect(rows[0]).toMatchObject({ number: "001-001-0000001", customer: "Ana", document: "Cédula 1234567", taxed: 35_000, base: 31_818, exempt: 636 })
    expect(totals.vat).toBe(-(await balance("iva")))
  })
})

describe("asientos y balance", () => {
  useBoard()
  const accountId = async (code: string) => (await getDb().select().from(accounts).where(eq(accounts.code, code)))[0].id
  const energy = async (amount = 80_000, requestId = randomUUID()) => saveEntry(admin, { requestId, date: "2026-12-10", concept: "Factura de la ANDE", lines: [{ accountId: await accountId("5.1.01"), debit: amount, credit: 0 }, { accountId: await accountId("1.1.01"), debit: 0, credit: amount }] })

  it("sumas y saldos: lo anterior al período queda como saldo inicial, y todo cierra", async () => {
    const { ana } = await november()
    await pay(ana, 35_700, "2026-12-05")
    await energy()
    const { rows, totals, result } = await trialBalance(parseRange("2026-12-01", "2026-12-31"))
    const row = (code: string) => rows.find((item) => item.code === code)!
    expect(row("1.1.03")).toMatchObject({ opening: 71_400, debit: 0, credit: 35_700, closing: 35_700 })
    expect(row("1.1.01")).toMatchObject({ opening: 0, debit: 35_700, credit: 80_000, closing: -44_300 })
    expect(totals.debit).toBe(totals.credit)
    expect(rows.reduce((sum, item) => sum + item.closing, 0)).toBe(0)
    expect(result).toEqual({ income: 0, expense: 80_000, net: -80_000 })
  })
  it("el libro diario trae cada asiento con sus líneas", async () => {
    const { ana } = await november()
    await pay(ana, 35_700, "2026-12-05")
    const { rows } = await listEntries({ range: parseRange("2026-11-01", "2026-12-31"), page: 1 })
    expect(rows.map((row) => row.kind)).toEqual(["cobro", "factura", "factura"])
    expect(rows[0]).toMatchObject({ date: "2026-12-05", concept: "Recibo 1, SC-0001 Ana", lines: [{ code: "1.1.01", debit: 35_700 }, { code: "1.1.03", credit: 35_700 }] })
    const first = await listEntries({ range: parseRange("2026-11-01", "2026-12-31"), size: 2, oldestFirst: true })
    expect([first.hasMore, ...first.rows.map((row) => row.id)]).toEqual([true, rows[2].id, rows[1].id])
  })
  it("el libro mayor arranca con el saldo anterior y sigue movimiento por movimiento", async () => {
    const { ana, luis } = await november(), members = await accountId("1.1.03")
    await pay(ana, 35_700, "2026-12-05")
    await pay(luis, 700, "2026-12-06")
    const book = (await accountLedger(members, parseRange("2026-12-01", "2026-12-31")))!
    expect(book).toMatchObject({ account: { code: "1.1.03" }, opening: 71_400, closing: 35_000, rows: [{ date: "2026-12-05", credit: 35_700, balance: 35_700 }, { date: "2026-12-06", credit: 700, balance: 35_000 }] })
    expect(await accountLedger(999_999, parseRange("2026-12-01", "2026-12-31"))).toBeNull()
  })
  it("para un asiento manual no se ofrecen las cuentas que lleva el sistema ni las que ya no se usan", async () => {
    const chlorine = (await listAccounts()).find((account) => account.code === "5.1.03")!
    await saveAccount(admin, { ...chlorine, active: false })
    const codes = (await manualAccounts()).map((account) => account.code)
    expect(codes).toEqual(expect.arrayContaining(["1.1.01", "2.1.02", "5.1.01"]))
    for (const code of ["1.1.03", "2.1.01", "2.1.03", "5.1.03"]) expect(codes).not.toContain(code)
  })
  it("un asiento manual tiene que cerrar y no toca las cuentas que lleva el sistema", async () => {
    const [cash, energyId, members] = [await accountId("1.1.01"), await accountId("5.1.01"), await accountId("1.1.03")]
    const attempt = (lines: { accountId: number; debit: number; credit: number }[]) => saveEntry(admin, { requestId: randomUUID(), date: "2026-12-10", concept: "Prueba", lines })
    await expect(attempt([{ accountId: energyId, debit: 10, credit: 0 }, { accountId: cash, debit: 0, credit: 9 }])).rejects.toThrow("no cierra")
    await expect(attempt([{ accountId: energyId, debit: 10, credit: 0 }])).rejects.toThrow("dos líneas")
    await expect(attempt([{ accountId: members, debit: 10, credit: 0 }, { accountId: cash, debit: 0, credit: 10 }])).rejects.toThrow("Cuentas por cobrar a socios")
    await expect(attempt([{ accountId: energyId, debit: 10, credit: 10 }, { accountId: cash, debit: 0, credit: 0 }])).rejects.toThrow("debe o el haber")
  })
  it("repetido no se duplica, y anularlo lo da vuelta una sola vez", async () => {
    const requestId = randomUUID(), id = await energy(80_000, requestId)
    expect(await energy(80_000, requestId)).toBe(id)
    await voidEntry(admin, { entryId: id, reason: "Era de otro mes" })
    const [reversal] = (await listEntries({ range: parseRange("2027-03-01", "2027-03-01") })).rows
    expect(reversal).toMatchObject({ kind: "anulacion", concept: "Anulación: Factura de la ANDE", lines: [{ code: "1.1.01", debit: 80_000 }, { code: "5.1.01", credit: 80_000 }] }) // primero el debe
    expect(await balance("caja")).toBe(0)
    await expect(voidEntry(admin, { entryId: id, reason: "Era de otro mes" })).rejects.toThrow("ya está anulado")
    await november()
    const { rows } = await listEntries({ range: parseRange("2026-11-01", "2026-11-30"), page: 1 })
    await expect(voidEntry(admin, { entryId: rows[0].id, reason: "Porque sí" })).rejects.toThrow("automático")
  })
  it("el plan de cuentas se amplía; las del sistema se renombran pero no se apagan", async () => {
    await saveAccount(admin, { code: "5.1.50", name: "Combustible", kind: "gasto", active: true })
    await expect(saveAccount(admin, { code: "5.1.50", name: "Otra", kind: "gasto", active: true })).rejects.toThrow("5.1.50")
    const cash = (await listAccounts()).find((account) => account.key === "caja")!
    await saveAccount(admin, { id: cash.id, code: cash.code, name: "Caja administración", kind: "activo", active: true })
    await expect(saveAccount(admin, { id: cash.id, code: cash.code, name: cash.name, kind: "activo", active: false })).rejects.toThrow("sistema")
    await expect(saveAccount(admin, { id: cash.id, code: cash.code, name: cash.name, kind: "gasto", active: true })).rejects.toThrow("sistema")
  })
})

describe("lo que se debe y el resumen", () => {
  useBoard()

  it("cuánto entró por cada forma de pago, sin contar lo anulado ni los saldos anteriores", async () => {
    const { ana, luis } = await november(), day = parseRange("2026-12-05", "2026-12-05")
    await pay(ana, 5_000, "2026-12-05")
    await pay(ana, 6_000, "2026-12-05")
    await registerPayment(admin, { requestId: randomUUID(), connectionId: luis, amount: 20_000, method: "transferencia", reference: "77", paidAt: at("2026-12-05") })
    await voidPayment(admin, { paymentId: await pay(luis, 1_000, "2026-12-05"), reason: "Duplicado" })
    await pay(luis, 1_000, "2026-12-06")
    await addOpening(admin, { connectionId: await connect({ name: "Rosa" }), kind: "favor", amount: 9_000, at: at("2026-12-05") })
    expect(await paymentTotals(day)).toEqual([{ method: "transferencia", amount: 20_000, count: 1 }, { method: "efectivo", amount: 11_000, count: 2 }])
  })
  it("la antigüedad reparte cada deuda según cuánto hace que venció", async () => {
    const { ana, luis } = await november() // vencen el 12/12
    await open("2026-12")
    await issue([ana], "2026-12", "2027-01-12")
    await pay(luis, 35_700, "2026-12-13")
    const { rows, totals } = await aging("2027-01-20")
    expect(rows).toMatchObject([{ connectionId: ana, customer: "Ana", current: 0, days30: 35_700, days60: 35_700, days90: 0, older: 0, total: 71_400 }])
    expect(totals.total).toBe(await balance("cobrar"))
    expect((await aging("2027-01-10")).rows).toMatchObject([{ current: 35_700, days30: 35_700 }])
  })
  it("el resumen del mes: facturado, cobrado, vencido y agua", async () => {
    await setSettings({ lateRate: 0 })
    const [ana, luis] = [await connect({ name: "Ana", billedFrom: "2026-11" }), await connect({ name: "Luis", planId: base.fixedId, billedFrom: "2026-11" })]
    await open("2026-11")
    await read(ana, 10)
    await issue([ana, luis], "2026-11", "2026-12-12")
    await pay(ana, 30_600, "2026-11-30")
    await open("2026-12")
    await read(ana, 24)
    await issue([ana, luis], "2026-12", "2027-01-12")
    await pay(ana, 10_000, "2026-12-29")
    expect(await dashboard("2026-12", "2026-12", "2026-12-30")).toMatchObject({
      billed: { amount: 66_300, previous: 66_300, documents: 2 }, collected: { amount: 10_000, previous: 30_600 }, overdue: { amount: 35_700, connections: 1 }, water: { m3: 14, previous: 10 },
      period: { total: 66_300, paid: 10_000, pending: 56_300, late: 0 }, connections: { active: 2, cut: 0 },
      months: expect.arrayContaining([{ period: "2026-11", billed: 66_300, collected: 30_600 }, { period: "2026-12", billed: 66_300, collected: 10_000 }]),
    })
  })
  it("lo facturado de un mes se ve con lo cobrado del siguiente, y el mes en curso se compara a la misma altura del anterior", async () => {
    const { ana, luis } = await november()
    await pay(ana, 5_000, "2026-11-29")
    await pay(ana, 7_000, "2026-11-30")
    await pay(luis, 10_000, "2026-12-29")
    const shown = await dashboard("2026-11", "2026-12", "2026-12-29")
    expect(shown).toMatchObject({ billed: { amount: 71_400, documents: 2 }, collected: { amount: 10_000, previous: 5_000 }, period: { count: 2, total: 71_400, paid: 22_000 } })
    // Diciembre todavía no se emitió: no es que se haya facturado cero. Los meses de antes de usar el sistema sí van en cero
    expect(shown.months.map((row) => row.period)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"])
    expect(shown.months[0]).toEqual({ period: "2026-07", billed: 0, collected: 0 })
    expect(shown.months.slice(-2)).toEqual([{ period: "2026-11", billed: 71_400, collected: 12_000 }, { period: "2026-12", billed: null, collected: 10_000 }])
    // Terminado el mes, contra el anterior entero
    expect((await dashboard("2026-11", "2026-12", "2026-12-31")).collected.previous).toBe(12_000)
    expect((await dashboard("2026-11", "2026-12", "2027-01-05")).collected.previous).toBe(12_000)
  })
})
