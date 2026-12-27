import { randomUUID } from "node:crypto"
import { asc, eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { allocations, customers, documents, journalEntries, payments, receivables } from "@/lib/db/schema"
import { parseRange } from "@/lib/domain/dates"
import { issueBills, issueSeparate } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { addOpening, voidOpening } from "@/lib/services/openings"
import { changeHolder } from "@/lib/services/customers"
import { accountStatement, everyPayment, getReceipt, listPayments, registerPayment, voidPayment } from "@/lib/services/payments"
import { debtOf, favorOf } from "@/lib/services/receivables"
import { updateSettings } from "@/lib/services/settings"
import { admin, at, base, connect, open, operator, setSettings, TODAY, useBoard } from "./helpers"
import { balance } from "./books"

const debts = () => getDb().select().from(receivables).orderBy(asc(receivables.id))
const pay = (connectionId: number, amount: number, on = "2027-01-10", method: "efectivo" | "transferencia" = "efectivo") => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method, reference: "", paidAt: at(on) })
/** Ana, sin medidor: tantas facturas de 35.700, emitidas el 28 de cada mes y que vencen el 12 del siguiente */
async function owing(count: number) {
  const id = await connect({ name: "Ana Benítez", document: [1, "1234567"], planId: base.fixedId, billedFrom: "2026-11" })
  for (let month = 0; month < count; month++) {
    const period = ["2026-11", "2026-12", "2027-01"][month]
    await open(period)
    await issueBills(admin, { period, connectionIds: [id], dueOn: ["2026-12-12", "2027-01-12", "2027-02-12"][month], issuedAt: at(`${period}-28`) }, true)
  }
  return id
}

describe("cobrar", () => {
  useBoard()

  it("cubre primero la factura más vieja, y un pago parcial empieza por la tasa ERSSAN", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(2)
    await pay(id, 36_000, "2026-12-29")
    expect(await debts()).toMatchObject([{ total: 35_700, paid: 35_700 }, { total: 35_700, paid: 300 }])
    expect((await getDb().select().from(allocations)).map((row) => [row.amount, row.erssan])).toEqual([[35_700, 700], [300, 300]])
    expect(await debtOf(id)).toMatchObject({ owed: 35_400 })
    expect(await balance("caja")).toBe(36_000)
  })
  it("lo que sobra queda a favor, y repetir el mismo pedido no cobra dos veces", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(1), requestId = randomUUID()
    const once = () => registerPayment(admin, { requestId, connectionId: id, amount: 50_000, method: "transferencia", reference: "123", paidAt: at("2026-12-10") })
    const [first, second] = await Promise.all([once(), once()])
    expect(first).toBe(second)
    expect(await favorOf(id)).toBe(14_300)
    expect([await balance("banco"), await balance("favor")]).toEqual([50_000, -14_300])
    await expect(pay(id, 0)).rejects.toThrow("cuánto")
  })
  it("en efectivo solo se cobra lo que se puede pagar con monedas; una transferencia, cualquier importe", async () => {
    const id = await connect({ name: "Ana" })
    await expect(pay(id, 10_030, TODAY)).rejects.toThrow("La moneda más chica es de Gs. 50: en efectivo cobrá Gs. 10.000")
    await expect(pay(id, 30, TODAY)).rejects.toThrow("La moneda más chica es de Gs. 50: en efectivo no se puede cobrar menos")
    await pay(id, 10_050, TODAY)
    await pay(id, 10_030, TODAY, "transferencia")
    expect(await favorOf(id)).toBe(20_080)
  })
  it("no se registra un cobro con fecha de mañana", async () => {
    const id = await owing(1)
    await expect(registerPayment(admin, { requestId: randomUUID(), connectionId: id, amount: 1_000, method: "efectivo", reference: "", paidAt: at("2027-03-02") })).rejects.toThrow("futura")
    await pay(id, 1_000, TODAY)
  })
  it("lo pagado tarde deja anotada su mora hasta ese día, para la próxima factura", async () => {
    const id = await owing(1) // vence el 12/12
    await pay(id, 35_700, "2027-01-01")
    // 20 días: 35.700 × 18 % × 20 ÷ 365
    expect(await debts()).toMatchObject([{ paid: 35_700, lateAccrued: 352, lateFrom: "2027-01-01" }])
    await open("2026-12")
    await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-25", issuedAt: at("2027-01-05") }, true)
    expect((await getDb().select().from(documents)).at(-1)).toMatchObject({ total: 36_050, rounding: 9, previousBalance: 0 }) // 35.000 + 352 + 707
    expect((await debts())[0]).toMatchObject({ lateAccrued: 0 })
  })
  it("dentro de los días de gracia no hay mora", async () => {
    await setSettings({ lateGraceDays: 10 })
    const id = await owing(1)
    await pay(id, 35_700, "2026-12-20")
    expect(await debts()).toMatchObject([{ lateAccrued: 0, lateFrom: "2026-12-12" }])
  })
  it("una tasa de mora nueva rige desde ese día: activarla no cobra los meses que ya pasaron", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(1) // vence el 12/12
    vi.setSystemTime(at("2027-01-11"))
    await updateSettings(admin, { lateRate: 1_800 })
    expect(await debts()).toMatchObject([{ lateAccrued: 0, lateFrom: "2027-01-11" }])
    await pay(id, 35_700, "2027-01-11")
    expect(await debts()).toMatchObject([{ lateAccrued: 0 }])
  })
  it("si la tasa de mora cambia, lo que ya pasó se cobra con la de antes", async () => {
    const id = await owing(2) // vencen el 12/12 y el 12/01
    vi.setSystemTime(at("2027-01-11"))
    await updateSettings(admin, { lateRate: 3_600 })
    // 14 días al 18 %, desde la última factura; la que todavía no venció sigue igual
    expect(await debts()).toMatchObject([{ lateAccrued: 246, lateFrom: "2027-01-11" }, { lateAccrued: 0, lateFrom: "2027-01-12" }])
    vi.setSystemTime(at("2027-01-21"))
    await pay(id, 35_700, "2027-01-21")
    // Y 10 días al 36 %: 352
    expect((await debts())[0]).toMatchObject({ lateAccrued: 598, lateFrom: "2027-01-21" })
  })
  it("cambiar la tasa durante los días de gracia no adelanta la mora", async () => {
    await setSettings({ lateGraceDays: 10 })
    await owing(1)
    vi.setSystemTime(at("2026-12-20"))
    await updateSettings(admin, { lateRate: 3_600 })
    expect(await debts()).toMatchObject([{ lateAccrued: 0, lateFrom: "2026-12-12" }])
    await updateSettings(admin, { lateRate: 0 })
    await updateSettings(admin, { lateRate: 1_800 })
    expect(await debts()).toMatchObject([{ lateAccrued: 0, lateFrom: "2026-12-20" }])
  })
  it("el recibo dice qué se pagó y cuánto falta, y no cambia aunque después se cobre más", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(2), first = await pay(id, 40_000, "2026-12-29")
    await pay(id, 31_400, "2026-12-30")
    expect(await getReceipt(first)).toMatchObject({
      receipt: 1, amount: 40_000, account: "SC-0001", customer: "Ana Benítez", words: "cuarenta mil guaraníes", user: "admin",
      covered: [{ reference: "001-001-0000001", amount: 35_700 }, { reference: "001-001-0000002", amount: 4_300 }], favor: 0, owed: 31_400,
    })
    expect(await getReceipt(999_999)).toBeNull()
    expect((await listPayments({ text: "benitez" })).rows.map((row) => row.receipt)).toEqual([2, 1])
    expect((await listPayments({ text: "2" })).rows.map((row) => row.receipt)).toEqual([2])
  })
})

describe("consultar los cobros", () => {
  useBoard()

  it("el recibo se manda al teléfono de quien pagó, no al de quien tiene la conexión después", async () => {
    const id = await owing(1), payment = await pay(id, 10_000, "2026-12-10")
    await getDb().update(customers).set({ phone: "0981 555 123" })
    expect(await getReceipt(payment)).toMatchObject({ phone: "0981 555 123" })
    await changeHolder(admin, { connectionId: id, customer: { name: "Luis Cabral", kind: "fisica", documentType: 1, documentNumber: "7654321", procurement: "", procurementOn: "", phone: "0971 000 111", email: "" } }, true)
    expect(await getReceipt(payment)).toMatchObject({ customer: "Ana Benítez", phone: "" })
  })
  it("la planilla trae todos los de esas fechas, del primero al último, también los anulados", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(2), first = await pay(id, 10_000, "2026-12-10")
    await pay(id, 20_000, "2026-12-31", "transferencia"); await pay(id, 5_000, "2027-01-01")
    await voidPayment(admin, { paymentId: first, reason: "Se cargó en otra cuenta" })
    const rows = await everyPayment(parseRange("2026-12-01", "2026-12-31"))
    expect(rows.map((row) => [row.receipt, row.amount, row.method, row.voidedAt !== null])).toEqual([[1, 10_000, "efectivo", true], [2, 20_000, "transferencia", false]])
  })
})

describe("anular un cobro", () => {
  useBoard()

  it("la deuda y la tasa cobrada vuelven a como estaban, y el recibo queda anulado", async () => {
    const id = await owing(1), payment = await pay(id, 50_000, "2026-12-10")
    await voidPayment(admin, { paymentId: payment, reason: "Se cargó en otra cuenta" })
    expect(await debts()).toMatchObject([{ paid: 0 }])
    expect(await favorOf(id)).toBe(0)
    expect(await getReceipt(payment)).toMatchObject({ voidReason: "Se cargó en otra cuenta" })
    expect((await getDb().select().from(allocations)).map((row) => row.erssan)).toEqual([700, -700])
    expect(await balance("caja")).toBe(0)
    expect((await getDb().select().from(journalEntries).orderBy(asc(journalEntries.id))).at(-1)).toMatchObject({ kind: "anulacion", reversesId: expect.any(Number), paymentId: payment })
    await expect(voidPayment(admin, { paymentId: payment, reason: "Otra vez" })).rejects.toThrow("ya está anulado")
  })
  it("si lo que había sobrado ya pagó otra factura, las dos vuelven a deberse", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(1), payment = await pay(id, 50_000, "2026-12-10")
    await open("2026-12")
    await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-12", issuedAt: at("2026-12-28") })
    expect(await debts()).toMatchObject([{ paid: 35_700 }, { paid: 14_300 }])
    await voidPayment(admin, { paymentId: payment, reason: "Cheque sin fondos" })
    expect(await debts()).toMatchObject([{ paid: 0 }, { paid: 0 }])
    expect(await balance("cobrar")).toBe(71_400)
  })
  it("el de una factura al contado no se anula solo: quedaría una factura al contado sin pagar", async () => {
    const id = await connect({ name: "Ana" }), feeId = await saveFee(admin, { name: "Medidor", amount: 300_000, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: null, active: true })
    await issueSeparate(admin, { requestId: randomUUID(), connectionId: id, lines: [{ feeId, quantity: 1 }], cash: { method: "efectivo", reference: "" }, dueOn: null })
    const [payment] = await getDb().select().from(payments)
    await expect(voidPayment(admin, { paymentId: payment.id, reason: "Cheque sin fondos" })).rejects.toThrow("al contado")
  })
  it("otro saldo a favor que hubiera cubre lo que vuelve a deberse", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(1), first = await pay(id, 35_700, "2026-12-10")
    await pay(id, 40_000, "2026-12-11")
    await voidPayment(admin, { paymentId: first, reason: "Duplicado" })
    expect(await debts()).toMatchObject([{ paid: 35_700 }])
    expect(await favorOf(id)).toBe(4_300)
  })
})

describe("lo que se debía antes de usar el sistema", () => {
  useBoard()

  it("entra como deuda sin factura: suma al saldo anterior y no lleva IVA ni tasa otra vez", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await addOpening(admin, { connectionId: id, kind: "deuda", amount: 120_000, erssan: 2_000, dueOn: "2026-11-15", at: at("2026-12-01") })
    expect(await debts()).toMatchObject([{ kind: "anterior", total: 120_000, erssan: 2_000, dueOn: "2026-11-15", documentId: null, lateFrom: "2026-12-01" }])
    await setSettings({ lateRate: 0 })
    await open("2026-12")
    await issueBills(admin, { period: "2026-12", connectionIds: [id], dueOn: "2027-01-12", issuedAt: at("2026-12-28") })
    expect((await getDb().select().from(documents))[0]).toMatchObject({ total: 35_700, previousBalance: 120_000, erssan: 700 })
    expect(await balance("patrimonio")).toBe(-118_000)
  })
  it("un saldo a favor paga las facturas que vengan, sin mover la caja ni gastar un número de recibo", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await addOpening(admin, { connectionId: id, kind: "favor", amount: 20_000 })
    expect(await favorOf(id)).toBe(20_000)
    expect([await balance("caja"), await balance("patrimonio")]).toEqual([0, 20_000])
    expect((await listPayments({})).rows).toEqual([])
    expect(await getReceipt(await pay(id, 1_000))).toMatchObject({ receipt: 1 })
    const [opening] = await getDb().select().from(payments).where(eq(payments.method, "anterior"))
    await voidPayment(admin, { paymentId: opening.id, reason: "No era de esta cuenta" })
    expect([await favorOf(id), await balance("patrimonio")]).toEqual([1_000, 0])
  })
  it("cargar dos veces lo mismo pide confirmarlo", async () => {
    const id = await connect({ name: "Ana" }), debt = { connectionId: id, kind: "deuda" as const, amount: 10_000, erssan: 0, dueOn: "2026-11-15" }
    await addOpening(admin, debt)
    await expect(addOpening(admin, debt)).rejects.toThrow("ya tiene")
    await addOpening(admin, { ...debt, dueOn: "2026-10-15" })
    await addOpening(admin, debt, true)
    expect(await debtOf(id)).toMatchObject({ owed: 30_000 })
  })
  it("se anula si se cargó mal, pero no después de cobrarla", async () => {
    const id = await connect({ name: "Ana" }), other = await connect({ name: "Luis" })
    await addOpening(admin, { connectionId: id, kind: "deuda", amount: 10_000, erssan: 0, dueOn: "2026-11-15" })
    await addOpening(admin, { connectionId: other, kind: "deuda", amount: 10_000, erssan: 0, dueOn: "2026-11-15" })
    const [first, second] = await debts()
    await voidOpening(admin, { receivableId: first.id, reason: "No debía" })
    expect(await debtOf(id)).toMatchObject({ owed: 0 })
    await pay(other, 5_000)
    await expect(voidOpening(admin, { receivableId: second.id, reason: "No debía" })).rejects.toThrow("cobro")
    await expect(addOpening(admin, { connectionId: id, kind: "deuda", amount: 10_000, erssan: 10_001, dueOn: "2026-11-15" })).rejects.toThrow("tasa")
  })
})

describe("cuenta corriente", () => {
  useBoard()

  it("muestra cada movimiento con el saldo que fue quedando", async () => {
    await setSettings({ lateRate: 0 })
    const id = await owing(2)
    await pay(id, 50_000, "2027-01-02")
    expect((await accountStatement(id)).map((row) => [row.day, row.kind, row.amount, row.balance])).toEqual([
      ["2027-01-02", "cobro", -50_000, 21_400], ["2026-12-28", "factura", 35_700, 71_400], ["2026-11-28", "factura", 35_700, 35_700],
    ])
  })
  it("las deudas de antes se distinguen por su vencimiento", async () => {
    const id = await connect({ name: "Ana" })
    for (const dueOn of ["2026-10-08", "2026-11-08"]) await addOpening(admin, { connectionId: id, kind: "deuda", amount: 30_600, erssan: 0, dueOn })
    expect((await accountStatement(id)).map((row) => [row.kind, row.dueOn])).toEqual([["saldo anterior", "2026-11-08"], ["saldo anterior", "2026-10-08"]])
    expect((await getReceipt(await pay(id, 40_000)))!.covered).toEqual([{ reference: "Saldo anterior, vencía el 08/10/2026", amount: 30_600 }, { reference: "Saldo anterior, vencía el 08/11/2026", amount: 9_400 }])
  })
  it("lo anulado se ve, pero no cuenta", async () => {
    const id = await owing(1), payment = await pay(id, 35_700, "2026-12-10")
    await voidPayment(operator, { paymentId: payment, reason: "Duplicado" })
    expect((await accountStatement(id)).map((row) => [row.kind, row.amount, row.voided, row.balance])).toEqual([["cobro", -35_700, true, 35_700], ["factura", 35_700, false, 35_700]])
    expect(await getDb().$count(payments, eq(payments.connectionId, id))).toBe(1)
  })
})
