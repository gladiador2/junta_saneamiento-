import type { Minimum, Rate, TaxRules } from "./bill"
import type { FeeTax, LineKind, TaxKind } from "./labels"
import { formatPercent, includedVat, share, withVat } from "./money"

export type Service = { metered: boolean; m3: number; rate: Rate; minimum: Minimum | null }
export type ServiceLine = { kind: "minimo" | "plan" | "excedente"; quantity: number; unitPrice: number }

/** Lo que se cobra por el agua de un período. Las líneas en cero no van: un comprobante no las admite. */
export function serviceLines({ metered, m3, rate, minimum }: Service): ServiceLine[] {
  const floor: ServiceLine[] = minimum ? [{ kind: "minimo", quantity: 1, unitPrice: minimum.amount }] : []
  const plan: ServiceLine[] = [{ kind: "plan", quantity: 1, unitPrice: rate.amount }]
  const excess: ServiceLine[] = [{ kind: "excedente", quantity: metered ? Math.max(0, m3 - rate.includedM3) : 0, unitPrice: rate.excessPrice }]
  const lines = minimum?.mode === "piso" && metered && m3 <= minimum.m3 ? floor : [...(minimum?.mode === "sumado" ? floor : []), ...plan, ...excess]
  return lines.filter((line) => line.quantity * line.unitPrice > 0)
}

export const linesTotal = (lines: { quantity: number; unitPrice: number }[]) => lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
export const serviceTotal = (service: Service) => linesTotal(serviceLines(service))

/** Una línea antes de calcularle impuestos. `erssan`: entra en la base de la tasa. `net`: su importe nunca trae el IVA adentro. */
export type DraftLine = { kind: LineKind; description: string; unit: "m3" | "uni"; quantity: number; unitPrice: number; tax: FeeTax; erssan: boolean; fine?: boolean; feeId?: number; net?: boolean }
export type Line = { kind: LineKind; description: string; unit: "m3" | "uni"; quantity: number; /** Con el IVA incluido */ unitPrice: number; total: number; tax: TaxKind; vat: number; erssan: boolean; fine: boolean; feeId: number | null }

const taxKind = (tax: FeeTax, rules: TaxRules): TaxKind => (tax === "regimen" ? (rules.regime === "gravada" ? "gravado" : "exonerado") : tax)

function price({ net, fine = false, feeId = null, ...draft }: Omit<DraftLine, "feeId"> & { feeId?: number | null }, rules: TaxRules): Line {
  const tax = taxKind(draft.tax, rules)
  const unitPrice = tax === "gravado" && (net || !rules.pricesIncludeVat) ? withVat(draft.unitPrice) : draft.unitPrice
  const total = draft.quantity * unitPrice
  return { kind: draft.kind, description: draft.description, unit: draft.unit, quantity: draft.quantity, unitPrice, total, tax, vat: tax === "gravado" ? includedVat(total) : 0, erssan: draft.erssan, fine, feeId }
}

/** Lo que se cobra sin su IVA */
const netOf = (line: { total: number; vat: number }) => line.total - line.vat

/** La línea de la tasa sobre lo regulado, sin IVA (Ley 1614/2000, art. 22). Null si no corresponde. */
export function feeLine(base: number, rules: TaxRules): Line | null {
  const amount = share(base, rules.erssanRate)
  return amount > 0 ? price({ kind: "tasa", description: `Tasa ERSSAN (${formatPercent(rules.erssanRate)})`, unit: "uni", quantity: 1, unitPrice: amount, tax: rules.erssanTax, erssan: false, net: true }, rules) : null
}

/** Las líneas con su IVA y, al final, la de la tasa ERSSAN. */
export function priceLines(drafts: DraftLine[], rules: TaxRules): Line[] {
  const lines = drafts.map((draft) => price(draft, rules))
  const fee = feeLine(lines.reduce((sum, line) => sum + (line.erssan ? netOf(line) : 0), 0), rules)
  return fee ? [...lines, fee] : lines
}

/** La moneda más chica que circula */
export const CASH_STEP = 50
/** Lo que se puede pagar de un importe con billetes y monedas */
export const inCash = (amount: number) => amount - (amount % CASH_STEP)
/**
 * Lo que se descuenta para poder pagar en efectivo: lo que hay que pagar baja al múltiplo de 50 anterior, siempre a favor del consumidor (SEDECO, Resolución 1670/2022).
 * Cuenta con lo que ya se debía y con el saldo a favor, porque se paga todo junto. Nunca deja una factura en cero: la DNIT no la acepta.
 */
export function roundingOf(gross: number, previous = 0, favor = 0) {
  const due = gross + previous - favor, rounding = (due > 0 ? due : gross) % CASH_STEP
  return rounding < gross ? rounding : 0
}

export type Totals = { /** Lo que se paga: la suma de las líneas menos el redondeo */ total: number; rounding: number; vat: number; taxed: number; exonerated: number; exempt: number; /** Sobre qué se calculó la tasa */ erssanBase: number; /** Lo que se le debe a ERSSAN, sin su IVA */ erssan: number }

export function summarize(lines: Pick<Line, "kind" | "total" | "vat" | "tax" | "erssan">[], rounding = 0): Totals {
  const sum = (value: (line: (typeof lines)[number]) => number) => lines.reduce((total, line) => total + value(line), 0)
  const of = (tax: TaxKind) => sum((line) => (line.tax === tax ? line.total : 0))
  return {
    total: sum((line) => line.total) - rounding, rounding, vat: sum((line) => line.vat), taxed: of("gravado"), exonerated: of("exonerado"), exempt: of("exento"),
    erssanBase: sum((line) => (line.erssan ? netOf(line) : 0)), erssan: sum((line) => (line.kind === "tasa" ? netOf(line) : 0)),
  }
}

/** Los totales de una factura con su redondeo. `previous`: lo que ya se debía; `favor`: lo que hay para pagarla. */
export const roundedTotals = (lines: Line[], previous = 0, favor = 0) => summarize(lines, roundingOf(linesTotal(lines), previous, favor))
