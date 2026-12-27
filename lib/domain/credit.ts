import type { TaxRules } from "./bill"
import { feeLine, type Line } from "./billing"
import type { LineKind } from "./labels"
import { includedVat } from "./money"

/** Una línea de una factura y cuánto le queda sin acreditar */
export type Creditable = Line & { id: number; left: number }
export type Chosen = { lineId: number; amount: number }
export type CreditLine = Line & { invoiceLineId: number }

/** Un importe y cuánto de él es tasa ERSSAN */
type Owing = { total: number; erssan: number }
/** Lo que una nota no devuelve porque su factura se cobró redondeada. `left`: lo que le queda a la factura; no puede bajar de la tasa que todavía lleva. */
export const creditRounding = (credit: Owing, left: Owing) => Math.max(0, credit.total + left.erssan - credit.erssan - left.total)

const waterOrder: LineKind[] = ["excedente", "plan", "minimo"]
/** De qué líneas sale una devolución de agua: primero el excedente y al final el cargo fijo. */
export function waterCredit(lines: Creditable[], amount: number): Chosen[] {
  let rest = amount
  return waterOrder.flatMap((kind) => lines.filter((line) => line.kind === kind)).flatMap(({ id, left }) => {
    const part = Math.min(left, rest)
    rest -= part
    return part > 0 ? [{ lineId: id, amount: part }] : []
  })
}

/** Parte de una línea, en sus mismas unidades si da justo */
function partOf({ id, left: _left, ...line }: Creditable, amount: number): CreditLine {
  const quantity = amount / line.unitPrice, exact = Number.isInteger(quantity) && quantity <= line.quantity
  return { ...line, ...(exact ? { quantity } : { quantity: 1, unit: "uni" as const, unitPrice: amount }), total: amount, vat: line.tax === "gravado" ? includedVat(amount) : 0, invoiceLineId: id }
}

/** Las líneas de una nota de crédito. La tasa ERSSAN se agrega sola, en proporción a lo regulado que se devuelve. */
export function creditLines(lines: Creditable[], chosen: Chosen[], rules: TaxRules): CreditLine[] {
  const amountOf = (line: Creditable) => chosen.find(({ lineId }) => lineId === line.id)?.amount ?? 0
  const parts = lines.filter((line) => line.kind !== "tasa" && amountOf(line) > 0).map((line) => partOf(line, amountOf(line)))
  const fee = lines.find((line) => line.kind === "tasa"), base = parts.reduce((sum, part) => sum + (part.erssan ? part.total - part.vat : 0), 0)
  if (!fee || !base) return parts
  // Con lo último que quedaba va también lo último de la tasa, sin diferencias de redondeo
  const everything = lines.every((line) => !line.erssan || line.left === amountOf(line))
  const amount = everything ? fee.left : Math.min(fee.left, feeLine(base, rules)?.total ?? 0)
  return amount ? [...parts, partOf(fee, amount)] : parts
}
