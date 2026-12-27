import type { Line } from "./billing"
import type { AccountKey, AccountKind, PaymentOrigin } from "./labels"

export type Posting = { key: AccountKey; debit: number; credit: number }
export type AccountSeed = { code: string; name: string; kind: AccountKind; key?: AccountKey }

/** Se puede renombrar, recodificar y ampliar; las que tienen `key` las usan los asientos automáticos. */
export const defaultAccounts: AccountSeed[] = [
  { code: "1.1.01", name: "Caja", kind: "activo", key: "caja" },
  { code: "1.1.02", name: "Banco", kind: "activo", key: "banco" },
  { code: "1.1.03", name: "Cuentas por cobrar a socios", kind: "activo", key: "cobrar" },
  { code: "1.1.04", name: "IVA crédito fiscal", kind: "activo" },
  { code: "1.2.01", name: "Pozos, tanques, red y equipos", kind: "activo" },
  { code: "2.1.01", name: "Tasa ERSSAN a depositar", kind: "pasivo", key: "tasa" },
  { code: "2.1.02", name: "IVA débito fiscal", kind: "pasivo", key: "iva" },
  { code: "2.1.03", name: "Saldos a favor de socios", kind: "pasivo", key: "favor" },
  { code: "2.1.04", name: "Proveedores", kind: "pasivo" },
  { code: "3.1.01", name: "Resultados acumulados y saldos iniciales", kind: "patrimonio", key: "patrimonio" },
  { code: "4.1.01", name: "Servicio de agua", kind: "ingreso", key: "servicio" },
  { code: "4.1.02", name: "Conexiones y otros servicios", kind: "ingreso", key: "aranceles" },
  { code: "4.1.03", name: "Recargos por mora", kind: "ingreso", key: "mora" },
  { code: "4.1.04", name: "Multas", kind: "ingreso", key: "multas" },
  { code: "5.1.01", name: "Energía eléctrica", kind: "gasto" },
  { code: "5.1.02", name: "Sueldos y jornales", kind: "gasto" },
  { code: "5.1.03", name: "Cloro y productos químicos", kind: "gasto" },
  { code: "5.1.04", name: "Mantenimiento y reparaciones", kind: "gasto" },
  { code: "5.1.05", name: "Gastos administrativos", kind: "gasto" },
  { code: "5.1.06", name: "Redondeos a favor del socio", kind: "gasto", key: "redondeo" },
  { code: "5.1.07", name: "Faltantes y sobrantes de caja", kind: "gasto", key: "arqueo" },
]

const debit = (key: AccountKey, amount: number): Posting => ({ key, debit: amount, credit: 0 })
const credit = (key: AccountKey, amount: number): Posting => ({ key, debit: 0, credit: amount })
const filled = (entry: Posting[]) => entry.filter((row) => row.debit !== row.credit)

export const reverse = (entry: Posting[]): Posting[] => entry.map(({ key, debit, credit }) => ({ key, debit: credit, credit: debit }))
export const isBalanced = (entry: { debit: number; credit: number }[]) => {
  const [debits, credits] = entry.reduce(([a, b], row) => [a + row.debit, b + row.credit], [0, 0])
  return debits > 0 && debits === credits
}

const accountOf = ({ kind, fine }: Pick<Line, "kind" | "fine">): AccountKey => (kind === "tasa" ? "tasa" : kind === "mora" ? "mora" : kind === "arancel" ? (fine ? "multas" : "aranceles") : "servicio")
type Billed = Pick<Line, "kind" | "fine" | "total" | "vat">

/** Una factura o una nota de débito. La tasa no es un ingreso: es lo que la junta le va a deber a ERSSAN. El redondeo lo pone la junta: no baja ni la tasa ni el IVA. */
export function invoiceEntry(lines: Billed[], rounding = 0): Posting[] {
  const income = new Map<AccountKey, number>()
  for (const line of lines) income.set(accountOf(line), (income.get(accountOf(line)) ?? 0) + line.total - line.vat)
  const sum = (key: "total" | "vat") => lines.reduce((total, line) => total + line[key], 0)
  return filled([debit("cobrar", sum("total") - rounding), debit("redondeo", rounding), ...[...income].map(([key, amount]) => credit(key, amount)), credit("iva", sum("vat"))])
}

/** Una nota de crédito. `released`: lo que ya estaba pago de esa parte, que queda a favor del socio. */
export const creditEntry = (lines: Billed[], released: number, rounding = 0): Posting[] =>
  filled(reverse(invoiceEntry(lines, rounding)).flatMap((row) => (row.key === "cobrar" ? [credit("cobrar", row.credit - released), credit("favor", released)] : [row])))

/** Dónde queda el dinero de cada forma de pago */
export const placeOf = (method: PaymentOrigin): AccountKey => (method === "efectivo" ? "caja" : method === "anterior" ? "patrimonio" : "banco")
export const paymentEntry = (method: PaymentOrigin, covered: number, favor: number): Posting[] => filled([debit(placeOf(method), covered + favor), credit("cobrar", covered), credit("favor", favor)])
export const favorEntry = (amount: number): Posting[] => [debit("favor", amount), credit("cobrar", amount)]
/** Lo que ya estaba pago de un comprobante que quedó sin efecto */
export const releaseEntry = (amount: number): Posting[] => reverse(favorEntry(amount))
/** Una deuda de antes de usar el sistema */
export const openingEntry = (total: number, erssan: number): Posting[] => filled([debit("cobrar", total), credit("patrimonio", total - erssan), credit("tasa", erssan)])
export const depositEntry = (amount: number, from: "caja" | "banco"): Posting[] => [debit("tasa", amount), credit(from, amount)]
/** La diferencia de un arqueo: lo que falta es un gasto de la junta, y lo que sobra lo baja */
export const countEntry = (gap: number): Posting[] => (gap < 0 ? [debit("arqueo", -gap), credit("caja", -gap)] : [debit("caja", gap), credit("arqueo", gap)])
