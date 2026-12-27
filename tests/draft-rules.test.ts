import { describe, expect, it } from "vitest"
import type { Minimum, Rate, TaxRules } from "@/lib/domain/bill"
import { linesTotal, priceLines, summarize, type DraftLine } from "@/lib/domain/billing"
import { creditLines, creditRounding, waterCredit, type Creditable } from "@/lib/domain/credit"
import { cutLines, draftBill, waterLines, type BillInput, type Debt, type Terms } from "@/lib/domain/draft"

const rate: Rate = { amount: 30_000, includedM3: 15, excessPrice: 2_500 }
const floor: Minimum = { mode: "piso", m3: 5, amount: 18_000 }
const terms: Terms = { plan: "Básico", metered: true, rate, minimum: null }
const fixed = { plan: "Sin medidor", rate: { amount: 35_000, includedM3: 0, excessPrice: 0 }, minimum: null }
const exonerated: TaxRules = { regime: "exonerada", pricesIncludeVat: true, erssanRate: 200, erssanTax: "exento" }
const shown = (lines: DraftLine[]) => lines.map((line) => [line.description, line.quantity, line.unitPrice])

describe("cómo se cobra el agua de una conexión", () => {
  it("cada línea dice qué se paga", () => {
    expect(shown(waterLines(terms, 19))).toEqual([["Plan Básico, hasta 15 m³", 1, 30_000], ["Excedente sobre 15 m³", 4, 2_500]])
    expect(shown(waterLines({ ...terms, minimum: floor }, 3))).toEqual([["Consumo mínimo, hasta 5 m³", 1, 18_000]])
    expect(shown(waterLines({ ...terms, ...fixed, metered: false }, 0))).toEqual([["Plan Sin medidor, importe fijo", 1, 35_000]])
    expect(shown(waterLines({ ...terms, plan: "Plan familiar", minimum: { ...floor, mode: "sumado" } }, 3))).toEqual([["Consumo mínimo", 1, 18_000], ["Plan familiar, hasta 15 m³", 1, 30_000]])
  })
  it("un plan sin m³ incluidos cobra todo el consumo por m³", () => {
    expect(shown(waterLines({ ...terms, plan: "Comercial", rate: { amount: 10_000, includedM3: 0, excessPrice: 3_000 } }, 7))).toEqual([["Plan Comercial", 1, 10_000], ["Consumo", 7, 3_000]])
  })
  it("con medidor recién puesto paga lo menor entre el plan nuevo y el que tenía", () => {
    expect(shown(waterLines({ ...terms, previous: fixed }, 10))).toEqual([["Plan Básico, hasta 15 m³", 1, 30_000]])
    expect(shown(waterLines({ ...terms, previous: fixed }, 40))).toEqual([["Plan Sin medidor, importe fijo", 1, 35_000]])
  })
  it("durante el corte se cobra el cargo que eligió la junta", () => {
    expect(shown(cutLines({ ...terms, minimum: floor }, "minimo"))).toEqual([["Consumo mínimo (servicio cortado)", 1, 18_000]])
    expect(shown(cutLines(terms, "minimo"))).toEqual([["Plan Básico (servicio cortado)", 1, 30_000]])
    expect(shown(cutLines({ ...terms, minimum: floor }, "plan"))).toEqual([["Plan Básico (servicio cortado)", 1, 30_000]])
    expect(cutLines({ ...terms, minimum: floor }, "nada")).toEqual([])
  })
})

const input: BillInput = {
  period: "2026-12", day: "2026-12-26", rules: exonerated, lateRate: 1_800, lateGraceDays: 0, cutCharge: "minimo", cut: false, terms, plan: "Básico",
  reading: { m3: 19 }, estimates: [], services: [], charges: [], fines: [], limits: { warn: 2, cut: 3 }, debts: [], favor: 0,
}
const debt = { id: 1, kind: "factura" as const, finedOn: null, reference: "001-001-0000001", dueOn: "2026-11-26", owed: 30_600, lateFrom: "2026-11-26", lateAccrued: 0 }
const bill = (values: Partial<BillInput>) => { const { bill, skip } = draftBill({ ...input, ...values }); if (!bill) throw new Error(skip); return bill }

describe("la factura del mes", () => {
  it("el ejemplo del diseño: 41.262 redondeados a 41.250, 30.600 de saldo anterior, 71.850 a pagar", () => {
    const result = bill({ debts: [debt] })
    expect(result.lines.map((line) => [line.kind, line.total])).toEqual([["plan", 30_000], ["excedente", 10_000], ["mora", 453], ["tasa", 809]])
    expect(result).toMatchObject({ previousBalance: 30_600, credit: 0, toPay: 71_850, late: [{ receivableId: 1, amount: 453 }], water: 40_000 })
    expect(result.totals).toMatchObject({ total: 41_250, rounding: 12, erssanBase: 40_453, erssan: 809, vat: 0 })
  })
  it("con un saldo viejo que no es múltiplo de 50, el total a pagar igual lo es", () => {
    const old = { ...debt, owed: 93_437, dueOn: "2026-12-26", lateFrom: "2026-12-26" }
    expect(bill({ debts: [old] })).toMatchObject({ totals: { total: 40_763, rounding: 37 }, toPay: 134_200 })
    expect(bill({ favor: 10_013 })).toMatchObject({ totals: { total: 40_763, rounding: 37 }, credit: 10_013, toPay: 30_750 })
  })
  it("con medidor recién puesto dice cuánto sería por lo que marcó, cuando paga lo que ya tenía", () => {
    const compared = { ...terms, previous: fixed }
    // Por el medidor: 30.000 y 25 m³ de más son 92.500, con su tasa
    expect(bill({ terms: compared, reading: { m3: 40 } })).toMatchObject({ water: 35_000, byMeter: 94_350 })
    // Lo que no es agua va igual en los dos: acá, 453 de mora. También se redondea
    expect(bill({ terms: compared, reading: { m3: 40 }, debts: [debt] }).byMeter).toBe(94_800)
    for (const same of [{ terms: compared, reading: { m3: 10 } }, { reading: { m3: 40 } }, { terms: compared, reading: { m3: 0 }, cut: true }]) expect(bill(same).byMeter).toBeNull()
  })
  it("lo que se debe nunca entra en la base de la tasa: solo su mora", () => {
    const heavy = bill({ debts: [{ ...debt, owed: 5_000_000, dueOn: "2026-12-26", lateFrom: "2026-12-26" }] })
    expect(heavy.totals).toEqual(bill({}).totals)
    expect(heavy.previousBalance).toBe(5_000_000)
  })
  it("cobra la mora de lo que ya se pagó tarde, que no aparece como saldo", () => {
    const result = bill({ debts: [{ ...debt, owed: 0, lateAccrued: 300 }] })
    expect(result.lines.find((line) => line.kind === "mora")).toMatchObject({ total: 300 })
    expect(result).toMatchObject({ previousBalance: 0, debts: [] })
  })
  it("el saldo a favor cubre primero lo que se debía y después esta factura", () => {
    expect(bill({ favor: 50_000 })).toMatchObject({ previousBalance: 0, credit: 40_800, toPay: 0 })
    expect(bill({ favor: 10_000 })).toMatchObject({ credit: 10_000, toPay: 30_800 })
    expect(bill({ favor: 40_000, debts: [{ ...debt, dueOn: "2026-12-26", lateFrom: "2026-12-26" }] })).toMatchObject({ previousBalance: 0, credit: 9_400, toPay: 31_400 })
  })
  it("suma los servicios fijos y lo pendiente, cada uno con su IVA y sin tasa si no es regulado", () => {
    const sewer = { id: 4, name: "Alcantarillado", tax: "regimen" as const, erssan: true, fine: false, amount: 12_000 }
    const meter = { id: 5, name: "Medidor", tax: "gravado" as const, erssan: false, fine: false }
    const result = bill({ reading: { m3: 0 }, services: [sewer], charges: [{ id: 9, fee: meter, quantity: 1, unitPrice: 110_000, note: "domiciliario" }] })
    expect(result.lines.map((line) => [line.description, line.total, line.vat, line.feeId])).toEqual([["Plan Básico, hasta 15 m³", 30_000, 0, null], ["Alcantarillado", 12_000, 0, 4], ["Medidor: domiciliario", 110_000, 10_000, 5], ["Tasa ERSSAN (2 %)", 840, 0, null]])
  })
  it("sin precio, sin lectura o sin nada para cobrar, dice por qué no sale", () => {
    expect(draftBill({ ...input, terms: null }).skip).toBe("El plan Básico no tiene precio para Diciembre 2026")
    expect(draftBill({ ...input, reading: null }).skip).toBe("Falta la lectura")
    expect(draftBill({ ...input, terms: { ...terms, rate: { ...rate, amount: 0 } }, reading: { m3: 0 } }).skip).toBe("No hay nada para cobrar")
  })
  it("cortada, no hace falta la lectura; si igual consumió, paga lo que consumió", () => {
    const cut = { cut: true, terms: { ...terms, minimum: floor } }
    expect(bill({ ...cut, reading: null }).water).toBe(18_000)
    expect(bill({ ...cut, reading: { m3: 0 } }).water).toBe(18_000)
    expect(bill({ ...cut, reading: { m3: 19 } }).water).toBe(40_000)
    // Solo con mora no se factura: queda para la próxima
    expect(draftBill({ ...input, ...cut, cutCharge: "nada", reading: null, debts: [debt] }).skip).toBe("No hay nada para cobrar")
  })
})

/** Una factura ya emitida de 12 m³ de excedente: 30.000 + 30.000 + tasa de 1.200 */
const issued = (rules = exonerated, m3 = 27): Creditable[] => priceLines(waterLines(terms, m3), rules).map((line, at) => ({ ...line, id: at + 1, left: line.total }))
const estimate = (real: number, rules = exonerated, rounding = 0) => {
  const lines = issued(rules), { total, erssan } = summarize(lines, rounding)
  return { readingId: 7, period: "2026-11", documentId: 70, m3: real, billedM3: 27, detail: { account: "", address: "", zone: "", rules, terms, water: 60_000 }, lines, receivable: { id: 1, total, erssan } }
}

describe("lo que se estimó y después se leyó", () => {
  it("si se consumió más, la diferencia va en esta factura", () => {
    const result = bill({ estimates: [estimate(30)] })
    expect(result.lines.find((line) => line.kind === "ajuste")).toMatchObject({ description: "Ajuste de Noviembre 2026 por lectura real", total: 7_500, erssan: true })
    expect(result).toMatchObject({ adjusted: [7], refunds: [] })
  })
  it("si se consumió menos, se devuelve con una nota de crédito, y la deuda baja", () => {
    const result = bill({ estimates: [estimate(17)], debts: [{ ...debt, owed: 61_200, dueOn: "2026-12-26", lateFrom: "2026-12-26" }] })
    // 10 m³ de más a 2.500, con su 2 % de tasa
    expect(result.refunds).toMatchObject([{ readingId: 7, documentId: 70, lines: [{ lineId: 2, amount: 25_000 }], total: 25_500 }])
    expect(result).toMatchObject({ previousBalance: 35_700, credit: 0 })
    expect(result.lines.some((line) => line.kind === "ajuste")).toBe(false)
  })
  it("si esa factura ya estaba paga, lo devuelto queda a favor y paga esta", () => {
    expect(bill({ estimates: [estimate(17)] })).toMatchObject({ previousBalance: 0, credit: 25_500, toPay: 40_800 - 25_500 })
  })
  it("si se consumió lo estimado, no hay nada que corregir", () => {
    expect(bill({ estimates: [estimate(27)] })).toMatchObject({ adjusted: [7], refunds: [], totals: { total: 40_800 } })
  })
  it("con precios sin IVA, lo que se devuelve lo incluye", () => {
    const rules: TaxRules = { ...exonerated, regime: "gravada", pricesIncludeVat: false }
    expect(bill({ rules, estimates: [estimate(17, rules)] }).refunds).toMatchObject([{ lines: [{ lineId: 2, amount: 27_500 }], total: 28_000 }])
  })
})

describe("la multa por falta de pago", () => {
  const fine = { id: 8, name: "Multa por falta de pago", tax: "regimen" as const, erssan: false, fine: true, amount: 5_000 }
  const second = { ...debt, id: 2, reference: "001-001-0000002" }
  it("una por cada factura vencida: entra en lo que hay que pagar, no en esta factura", () => {
    const others = [{ ...second, dueOn: "2026-12-26" }, { ...second, kind: "anterior" as const }, { ...second, kind: "aparte" as const }, { ...second, finedOn: "2026-12-01" }, { ...second, owed: 49 }]
    const result = bill({ fines: [fine], debts: [debt, ...others.map((other, at) => ({ ...other, id: 10 + at }))] }), without = bill({ debts: [debt, ...others.map((other, at) => ({ ...other, id: 10 + at }))] })
    expect(result.fine).toMatchObject({ receivableIds: [1], totals: { total: 5_000, erssan: 0 } })
    expect(result.fine!.lines.map((line) => [line.description, line.total, line.fine])).toEqual([["Multa por falta de pago: factura 001-001-0000001", 5_000, true]])
    expect(result.lines).toEqual(without.lines)
    expect(result.toPay).toBe(without.toPay + 5_000)
    expect(without.fine).toBeNull()
  })
  it("con IVA y redondeada por su cuenta, como cualquier factura", () => {
    const rules: TaxRules = { ...exonerated, regime: "gravada", pricesIncludeVat: false }
    expect(bill({ rules, fines: [{ ...fine, amount: 5_055 }], debts: [debt, second] }).fine!.totals).toMatchObject({ total: 11_100, rounding: 22, vat: 1_012 })
  })
  it("no la lleva la factura que queda paga con lo que se devuelve por haber estimado de más", () => {
    const small = { ...debt, id: 5, owed: 20_000 }
    expect(bill({ fines: [fine], estimates: [estimate(17)], debts: [small] })).toMatchObject({ fine: null, previousBalance: 0 })
    expect(bill({ fines: [fine], debts: [small] }).fine).not.toBeNull()
  })
})

describe("la clase de factura según lo que se debe", () => {
  const owing = (count: number, values: Partial<Debt> = {}): Debt[] => Array.from({ length: count }, (_, at) => ({ ...debt, id: at + 1, ...values }))
  const classOf = (values: Partial<BillInput>) => bill({ lateRate: 0, ...values }).stage

  it("con dos vencidas es el último aviso; con tres o más, la de desconexión", () => {
    expect([0, 1, 2, 3, 4].map((count) => classOf({ debts: owing(count) }))).toEqual(["normal", "normal", "ultimo_aviso", "desconexion", "desconexion"])
    expect(bill({ lateRate: 0, debts: owing(3) }).overdue).toEqual({ invoices: 3, total: 91_800 })
  })
  it("cuentan solo las del servicio que ya vencieron, aunque sean de antes de usar el sistema", () => {
    const others = [...owing(1, { kind: "multa" }), ...owing(1, { kind: "aparte" }), ...owing(1, { kind: "debito" }), ...owing(1, { dueOn: "2026-12-26" }), ...owing(1, { owed: 49 })]
    expect(classOf({ debts: [...owing(1), ...others] })).toBe("normal")
    expect(classOf({ debts: [...owing(1), ...others, ...owing(1, { kind: "anterior" })] })).toBe("ultimo_aviso")
  })
  it("no cuenta lo que cubre su saldo a favor o lo que se le devuelve", () => {
    expect(classOf({ debts: owing(3), favor: 30_600 })).toBe("ultimo_aviso")
    expect(classOf({ debts: owing(2).map((item, at) => ({ ...item, id: at + 5, owed: at ? 30_600 : 20_000 })), estimates: [estimate(17)] })).toBe("normal")
  })
  it("a quien ya no tiene servicio no se le avisa nada", () => {
    expect(classOf({ limits: null, debts: owing(5) })).toBe("normal")
  })
})

describe("nota de crédito", () => {
  it("devuelve lo justo, y se redondea solo para no pasar lo que queda de la factura", () => {
    // La del ejemplo: 41.262 que se cobraron a 41.250
    expect(creditRounding({ total: 10_200, erssan: 200 }, { total: 41_250, erssan: 809 })).toBe(0)
    expect(creditRounding({ total: 41_262, erssan: 809 }, { total: 41_250, erssan: 809 })).toBe(12)
    // Si falta devolver algo de la tasa, la deuda no puede bajar de eso
    expect(creditRounding({ total: 41_249, erssan: 808 }, { total: 41_250, erssan: 809 })).toBe(0)
    expect(creditRounding({ total: 41_250, erssan: 808 }, { total: 41_250, erssan: 809 })).toBe(1)
  })
  it("una devolución de agua sale primero del excedente y después del plan", () => {
    expect(waterCredit(issued(), 37_500)).toEqual([{ lineId: 2, amount: 30_000 }, { lineId: 1, amount: 7_500 }])
  })
  it("la tasa se devuelve en proporción", () => {
    const lines = creditLines(issued(), [{ lineId: 2, amount: 25_000 }], exonerated)
    expect(lines).toMatchObject([{ kind: "excedente", unit: "m3", quantity: 10, unitPrice: 2_500, total: 25_000, invoiceLineId: 2 }, { kind: "tasa", total: 500, invoiceLineId: 3 }])
    expect(summarize(lines)).toMatchObject({ total: 25_500, erssanBase: 25_000, erssan: 500 })
  })
  it("un importe que no son m³ enteros va como una sola unidad", () => {
    expect(creditLines(issued(), [{ lineId: 2, amount: 1_000 }], exonerated)[0]).toMatchObject({ unit: "uni", quantity: 1, unitPrice: 1_000, total: 1_000 })
  })
  it("en varias notas se devuelve exactamente lo facturado, tasa incluida", () => {
    let lines = issued({ ...exonerated, erssanRate: 175 }), total = 0
    const invoiced = linesTotal(lines)
    for (const chosen of [[{ lineId: 2, amount: 3_333 }], [{ lineId: 2, amount: 26_667 }, { lineId: 1, amount: 1 }], [{ lineId: 1, amount: 29_999 }]]) {
      const note = creditLines(lines, chosen, { ...exonerated, erssanRate: 175 })
      total += linesTotal(note)
      lines = lines.map((line) => ({ ...line, left: line.left - linesTotal(note.filter((part) => part.invoiceLineId === line.id)) }))
    }
    expect(total).toBe(invoiced)
    expect(lines.map((line) => line.left)).toEqual([0, 0, 0])
  })
  it("de lo gravado se descuenta su IVA", () => {
    const rules: TaxRules = { ...exonerated, regime: "gravada" }
    expect(creditLines(issued(rules), [{ lineId: 1, amount: 11_000 }], rules)).toMatchObject([{ vat: 1_000, tax: "gravado" }, { kind: "tasa", total: 200, vat: 0 }])
  })
})
