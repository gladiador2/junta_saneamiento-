import { describe, expect, it } from "vitest"
import { countEntry, creditEntry, defaultAccounts, depositEntry, favorEntry, invoiceEntry, isBalanced, openingEntry, paymentEntry, reverse, type Posting } from "@/lib/domain/accounting"
import type { TaxRules } from "@/lib/domain/bill"
import { priceLines, type DraftLine } from "@/lib/domain/billing"
import { averageM3, isUnusual, spread } from "@/lib/domain/estimates"
import { lateInterest } from "@/lib/domain/late"
import { coverOldest, paidFee, paymentEffect } from "@/lib/domain/receivable"

describe("mora", () => {
  const debt = { owed: 30_600, dueOn: "2026-11-26", from: "2026-11-26", annualRate: 1_800, graceDays: 0 }
  it("es la deuda por la tasa anual, por los días", () => {
    expect(lateInterest({ ...debt, to: "2026-12-26" })).toBe(453)
  })
  it("no corre antes del vencimiento, ni sin deuda, ni sin tasa", () => {
    expect(lateInterest({ ...debt, to: "2026-11-26" })).toBe(0)
    expect(lateInterest({ ...debt, to: "2026-11-20" })).toBe(0)
    expect(lateInterest({ ...debt, owed: 0, to: "2026-12-26" })).toBe(0)
    expect(lateInterest({ ...debt, annualRate: 0, to: "2026-12-26" })).toBe(0)
  })
  it("dentro de los días de gracia no se cobra; pasados, corre desde el vencimiento", () => {
    expect(lateInterest({ ...debt, graceDays: 10, to: "2026-12-06" })).toBe(0)
    expect(lateInterest({ ...debt, graceDays: 10, to: "2026-12-26" })).toBe(453)
  })
  it("lo que ya se facturó no se vuelve a cobrar: sigue desde ese día, sin otra gracia", () => {
    expect(lateInterest({ ...debt, graceDays: 10, from: "2026-12-26", to: "2027-01-05" })).toBe(151)
  })
})

describe("deudas", () => {
  it("antes de cobrar se dice qué va a pasar con la cuenta", () => {
    const debts = [{ id: 1, owed: 30_600 }, { id: 2, owed: 41_262 }, { id: 3, owed: 10_000 }], effect = (amount: number) => paymentEffect(debts, amount)
    expect(effect(0)).toBe("Escribí cuánto paga.")
    expect(effect(1_000)).toBe("Paga parte de la más vieja. Queda debiendo Gs. 80.862.")
    expect(effect(30_600)).toBe("Paga 1 de 3. Queda debiendo Gs. 51.262.")
    expect(effect(40_000)).toBe("Paga 1 de 3 y parte de la siguiente. Queda debiendo Gs. 41.862.")
    expect(effect(81_862)).toBe("Paga todo: la cuenta queda al día.")
    expect(effect(100_000)).toBe("Paga todo y quedan Gs. 18.138 a favor, para las próximas facturas.")
    expect(paymentEffect([], 50_000)).toBe("No debe nada: los Gs. 50.000 quedan a favor, para las próximas facturas.")
    // Lo que no llega a una moneda se paga con el redondeo de la próxima factura
    expect(effect(81_850)).toBe("Paga todo, salvo Gs. 12: van en la próxima factura, redondeados.")
    expect(effect(81_800)).toBe("Paga 2 de 3 y parte de la siguiente. Queda debiendo Gs. 62.")
  })
  it("un cobro cubre primero lo más viejo y dice cuánto sobra", () => {
    const debts = [{ id: 1, owed: 30_600 }, { id: 2, owed: 41_262 }]
    expect(coverOldest(debts, 50_000)).toEqual({ parts: [{ id: 1, amount: 30_600 }, { id: 2, amount: 19_400 }], rest: 0 })
    expect(coverOldest(debts, 100_000)).toEqual({ parts: [{ id: 1, amount: 30_600 }, { id: 2, amount: 41_262 }], rest: 28_138 })
    expect(coverOldest([], 5_000)).toEqual({ parts: [], rest: 5_000 })
  })
  it("de cada pago parcial, lo primero que se cubre es la tasa ERSSAN", () => {
    expect([0, 500, 1_000, 41_262].map((paid) => paidFee({ erssan: 809 }, paid))).toEqual([0, 500, 809, 809])
  })
})

describe("lecturas estimadas", () => {
  it("el consumo real se reparte entre los períodos sin perder ni un m³", () => {
    expect(spread(41, 2)).toEqual([20, 21])
    expect(spread(10, 3)).toEqual([3, 3, 4])
    expect(spread(0, 2)).toEqual([0, 0])
  })
  it("el promedio se redondea a m³ enteros, y sin lecturas no hay", () => {
    expect(averageM3([12, 15, 14, 16])).toBe(14)
    expect(averageM3([])).toBeNull()
  })
  it("llama la atención lo que pasa en más de 60 % al promedio", () => {
    expect([24, 25, 0].map((m3) => isUnusual(m3, 15))).toEqual([false, true, false])
    expect(isUnusual(200, null)).toBe(false)
  })
  it("un consumo chico que sube pocos m³ no es para revisar", () => {
    expect([5, 7, 8].map((m3) => isUnusual(m3, 2))).toEqual([false, false, true])
  })
})

describe("asientos", () => {
  const rules: TaxRules = { regime: "gravada", pricesIncludeVat: true, erssanRate: 200, erssanTax: "exento" }
  const line = (part: Partial<DraftLine>): DraftLine => ({ kind: "plan", description: "", unit: "uni", quantity: 1, unitPrice: 33_000, tax: "regimen", erssan: true, ...part })
  const lines = priceLines([
    line({}), line({ kind: "excedente", unit: "m3", quantity: 4, unitPrice: 2_750 }), line({ kind: "mora", unitPrice: 500, net: true }),
    line({ kind: "arancel", unitPrice: 22_000, erssan: false }), line({ kind: "arancel", unitPrice: 100_000, erssan: false, tax: "exento", fine: true }),
  ], rules)
  const sides = (entry: Posting[]) => Object.fromEntries(entry.map((row) => [row.key, row.debit - row.credit]))

  it("una factura es una deuda del socio contra ingresos, IVA y la tasa que se le debe a ERSSAN", () => {
    // Tasa: 2 % de 30.000 + 10.000 + 500
    expect(sides(invoiceEntry(lines))).toEqual({ cobrar: 167_360, servicio: -40_000, mora: -500, aranceles: -20_000, multas: -100_000, iva: -6_050, tasa: -810 })
  })
  it("el redondeo es un gasto de la junta: el socio debe de menos, y el ingreso y la tasa no cambian", () => {
    expect(sides(invoiceEntry(lines, 10))).toMatchObject({ cobrar: 167_350, redondeo: 10, servicio: -40_000, tasa: -810 })
    expect(sides(creditEntry(lines, 7_350, 10))).toMatchObject({ cobrar: -160_000, favor: -7_350, redondeo: -10, servicio: 40_000, tasa: 810 })
  })
  it("una nota de crédito es lo mismo al revés, y lo que ya estaba pago queda a favor", () => {
    expect(sides(creditEntry(lines, 7_360))).toEqual({ cobrar: -160_000, favor: -7_360, servicio: 40_000, mora: 500, aranceles: 20_000, multas: 100_000, iva: 6_050, tasa: 810 })
    expect(sides(creditEntry(lines, 0))).not.toHaveProperty("favor")
  })
  it("un cobro entra en caja si es efectivo y en el banco si no; lo que sobra es saldo a favor", () => {
    expect(sides(paymentEntry("efectivo", 30_600, 0))).toEqual({ caja: 30_600, cobrar: -30_600 })
    expect(sides(paymentEntry("transferencia", 30_600, 9_400))).toEqual({ banco: 40_000, cobrar: -30_600, favor: -9_400 })
    // El saldo que ya traía un socio no es dinero que entra
    expect(sides(paymentEntry("anterior", 0, 9_400))).toEqual({ patrimonio: 9_400, favor: -9_400 })
  })
  it("aplicar un saldo a favor, cargar una deuda anterior y depositar en ERSSAN", () => {
    expect(sides(favorEntry(9_400))).toEqual({ favor: 9_400, cobrar: -9_400 })
    expect(sides(openingEntry(50_000, 900))).toEqual({ cobrar: 50_000, patrimonio: -49_100, tasa: -900 })
    expect(sides(depositEntry(8_100, "banco"))).toEqual({ tasa: 8_100, banco: -8_100 })
    expect(sides(countEntry(-2_000))).toEqual({ arqueo: 2_000, caja: -2_000 })
    expect(sides(countEntry(500))).toEqual({ caja: 500, arqueo: -500 })
  })
  it("todos cierran, también al darlos vuelta", () => {
    const all = [invoiceEntry(lines), invoiceEntry(lines, 49), creditEntry(lines, 7_360), creditEntry(lines, 7_311, 49), paymentEntry("cheque", 1, 1), favorEntry(1), openingEntry(2, 1), openingEntry(2, 0), depositEntry(1, "banco"), countEntry(1), countEntry(-1)]
    expect(all.flatMap((entry) => [entry, reverse(entry)]).every(isBalanced)).toBe(true)
    expect(isBalanced([{ debit: 1, credit: 0 }])).toBe(false)
    expect(isBalanced([])).toBe(false)
    expect(reverse(favorEntry(5))).toEqual([{ key: "favor", debit: 0, credit: 5 }, { key: "cobrar", debit: 5, credit: 0 }])
  })
  it("el plan de cuentas de fábrica tiene cada cuenta que usan los asientos, una sola vez y con código propio", () => {
    const keys = defaultAccounts.flatMap((account) => account.key ?? [])
    expect([...keys].sort()).toEqual(["aranceles", "arqueo", "banco", "caja", "cobrar", "favor", "iva", "mora", "multas", "patrimonio", "redondeo", "servicio", "tasa"])
    expect(new Set(defaultAccounts.map((account) => account.code)).size).toBe(defaultAccounts.length)
  })
})
