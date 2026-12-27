import { describe, expect, it } from "vitest"
import type { Minimum, Rate, TaxRules } from "@/lib/domain/bill"
import { priceLines, roundingOf, serviceLines, serviceTotal, summarize, type DraftLine } from "@/lib/domain/billing"

/** El plan del ejemplo del diseño: Gs. 30.000 hasta 15 m³ y Gs. 2.500 por cada uno de más */
const rate: Rate = { amount: 30_000, includedM3: 15, excessPrice: 2_500 }
const floor: Minimum = { mode: "piso", m3: 5, amount: 18_000 }
const added: Minimum = { ...floor, mode: "sumado" }
const total = (m3: number, minimum: Minimum | null = null, metered = true) => serviceTotal({ metered, m3, rate, minimum })
const kinds = (m3: number, minimum: Minimum | null = null, metered = true) => serviceLines({ metered, m3, rate, minimum }).map((line) => [line.kind, line.quantity, line.unitPrice])

const exonerated: TaxRules = { regime: "exonerada", pricesIncludeVat: true, erssanRate: 200, erssanTax: "exento" }
const taxed: TaxRules = { ...exonerated, regime: "gravada" }
const draft = (line: Partial<DraftLine>): DraftLine => ({ kind: "plan", description: "Plan básico", unit: "uni", quantity: 1, unitPrice: 30_000, tax: "regimen", erssan: true, ...line })

describe("servicio del mes con medidor", () => {
  it("sin consumo mínimo se paga siempre el plan básico, aunque no se use agua", () => {
    expect([0, 1, 15].map((m3) => total(m3))).toEqual([30_000, 30_000, 30_000])
  })
  it("pasados los m³ del plan, se suma cada m³ de más", () => {
    expect(kinds(19)).toEqual([["plan", 1, 30_000], ["excedente", 4, 2_500]])
    expect([16, 19].map((m3) => total(m3))).toEqual([32_500, 40_000])
  })
  it("con el mínimo como piso se paga solo el mínimo hasta que se lo pasa", () => {
    expect([0, 5, 6, 15, 16].map((m3) => total(m3, floor))).toEqual([18_000, 18_000, 30_000, 30_000, 32_500])
    expect(kinds(3, floor)).toEqual([["minimo", 1, 18_000]])
  })
  it("con el mínimo sumado se paga siempre además del plan", () => {
    expect(kinds(0, added)).toEqual([["minimo", 1, 18_000], ["plan", 1, 30_000]])
    expect(total(19, added)).toBe(58_000)
  })
  it("un plan sin importe fijo cobra solo los m³, y no deja líneas en cero", () => {
    const byVolume: Rate = { amount: 0, includedM3: 0, excessPrice: 2_000 }
    expect(serviceLines({ metered: true, m3: 7, rate: byVolume, minimum: null })).toEqual([{ kind: "excedente", quantity: 7, unitPrice: 2_000 }])
    expect(serviceLines({ metered: true, m3: 0, rate: byVolume, minimum: null })).toEqual([])
  })
})

describe("servicio del mes sin medidor", () => {
  it("se paga el importe fijo del plan, sin mirar consumo ni piso", () => {
    expect([null, floor].map((minimum) => total(0, minimum, false))).toEqual([30_000, 30_000])
  })
  it("el mínimo sumado también lo paga", () => {
    expect(kinds(0, added, false)).toEqual([["minimo", 1, 18_000], ["plan", 1, 30_000]])
  })
})

describe("IVA y tasa ERSSAN", () => {
  const example = [draft({}), draft({ kind: "excedente", unit: "m3", quantity: 4, unitPrice: 2_500 }), draft({ kind: "mora", unitPrice: 453, net: true })]

  it("la factura del ejemplo da 41.262: plan, excedente, mora y 2 % de tasa", () => {
    const lines = priceLines(example, exonerated)
    expect(lines.map((line) => [line.kind, line.total, line.tax])).toEqual([["plan", 30_000, "exonerado"], ["excedente", 10_000, "exonerado"], ["mora", 453, "exonerado"], ["tasa", 809, "exento"]])
    expect(lines.at(-1)!.description).toBe("Tasa ERSSAN (2 %)")
    expect(summarize(lines)).toEqual({ total: 41_262, rounding: 0, vat: 0, taxed: 0, exonerated: 40_453, exempt: 809, erssanBase: 40_453, erssan: 809 })
  })
  it("gravada con el IVA incluido: el precio no cambia y la tasa se calcula sin el IVA", () => {
    const lines = priceLines([draft({ unitPrice: 33_000 })], taxed)
    expect(summarize(lines)).toEqual({ total: 33_600, rounding: 0, vat: 3_000, taxed: 33_000, exonerated: 0, exempt: 600, erssanBase: 30_000, erssan: 600 })
  })
  it("gravada con precios sin IVA: se lo suma al precio de cada unidad", () => {
    const lines = priceLines([draft({}), draft({ kind: "excedente", unit: "m3", quantity: 4, unitPrice: 2_500 })], { ...taxed, pricesIncludeVat: false })
    expect(lines.map((line) => [line.unitPrice, line.total, line.vat])).toEqual([[33_000, 33_000, 3_000], [2_750, 11_000, 1_000], [800, 800, 0]])
    expect(summarize(lines)).toMatchObject({ total: 44_800, erssanBase: 40_000 })
  })
  it("la mora de una junta gravada siempre suma su IVA: se calcula sobre la deuda, no sale de un precio", () => {
    expect(priceLines([draft({ kind: "mora", unitPrice: 453, net: true })], taxed)[0]).toMatchObject({ total: 498, vat: 45, tax: "gravado" })
  })
  it("si la tasa sigue el régimen de una junta gravada, su IVA no se deposita en ERSSAN", () => {
    const lines = priceLines([draft({ unitPrice: 33_000 })], { ...taxed, erssanTax: "regimen" })
    expect(lines.at(-1)).toMatchObject({ kind: "tasa", total: 660, vat: 60, tax: "gravado" })
    expect(summarize(lines)).toMatchObject({ total: 33_660, vat: 3_060, erssan: 600 })
  })
  it("cada arancel puede salirse del régimen de la junta y quedar fuera de la tasa", () => {
    const plumbing = draft({ kind: "arancel", description: "Plomería", unitPrice: 110_000, tax: "gravado", erssan: false })
    const loan = draft({ kind: "arancel", description: "Alquiler", unitPrice: 50_000, tax: "exento", erssan: false })
    const lines = priceLines([draft({}), plumbing, loan], exonerated)
    expect(summarize(lines)).toEqual({ total: 190_600, rounding: 0, vat: 10_000, taxed: 110_000, exonerated: 30_000, exempt: 50_600, erssanBase: 30_000, erssan: 600 })
  })
  it("sin nada regulado, o con la tasa en cero, no hay línea de tasa", () => {
    expect(priceLines([draft({ kind: "arancel", erssan: false })], exonerated)).toHaveLength(1)
    expect(priceLines([draft({})], { ...exonerated, erssanRate: 0 })).toHaveLength(1)
  })
})

describe("redondeo de SEDECO", () => {
  it("lo que se paga baja al múltiplo de 50 anterior: los ejemplos del manual de la DNIT", () => {
    expect([107_437, 47_789, 41_262, 30_600].map((gross) => roundingOf(gross))).toEqual([37, 39, 12, 0])
  })
  it("se redondea todo lo que hay que pagar, con lo que ya se debía y lo que había a favor", () => {
    // 41.262 + 93.437 = 134.699, que se cobran como 134.650
    expect(roundingOf(41_262, 93_437)).toBe(49)
    // 41.262 − 10.013 = 31.249, que se cobran como 31.200
    expect(roundingOf(41_262, 0, 10_013)).toBe(49)
  })
  it("si el saldo a favor cubre todo no hay nada que juntar en efectivo: se redondea la factura", () => {
    expect(roundingOf(41_262, 0, 90_000)).toBe(12)
  })
  it("nunca deja una factura en cero, que la DNIT no acepta", () => {
    expect([30, 49, 50].map((gross) => roundingOf(gross))).toEqual([0, 0, 0])
    expect(roundingOf(10, 30)).toBe(0)
  })
  it("el total es lo que se paga; el IVA, la tasa y cada tratamiento siguen siendo los de las líneas", () => {
    const lines = priceLines([draft({}), draft({ kind: "excedente", unit: "m3", quantity: 4, unitPrice: 2_500 }), draft({ kind: "mora", unitPrice: 453, net: true })], exonerated)
    expect(summarize(lines, 12)).toEqual({ total: 41_250, rounding: 12, vat: 0, taxed: 0, exonerated: 40_453, exempt: 809, erssanBase: 40_453, erssan: 809 })
  })
})
