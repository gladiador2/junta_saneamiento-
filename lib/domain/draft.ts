import type { BillDetail, Minimum, Rate, TaxRules, Terms } from "./bill"
import { linesTotal, priceLines, roundedTotals, serviceLines, summarize, type DraftLine, type Line, type ServiceLine, type Totals } from "./billing"
import { creditLines, creditRounding, waterCredit, type Chosen, type Creditable } from "./credit"
import { serviceDebts, type BillStage, type CutCharge, type FeeTax, type ReceivableKind } from "./labels"
import { isPastGrace, lateInterest } from "./late"
import { formatM3, withVat } from "./money"
import { periodName } from "./periods"
import { coverOldest, isOverdue } from "./receivable"

export type { Terms } from "./bill"

/** «Plan Familiar», sin repetir la palabra si el nombre ya la trae */
export const planTitle = (name: string) => (/^plan\b/i.test(name) ? name : `Plan ${name}`)

function describe(line: ServiceLine, { plan, metered, rate, minimum }: { plan: string; metered: boolean; rate: Rate; minimum: Minimum | null }) {
  if (line.kind === "minimo") return metered && minimum!.mode === "piso" ? `Consumo mínimo, hasta ${formatM3(minimum!.m3)}` : "Consumo mínimo"
  if (line.kind === "excedente") return rate.includedM3 ? `Excedente sobre ${formatM3(rate.includedM3)}` : "Consumo"
  return `${planTitle(plan)}${!metered ? ", importe fijo" : rate.includedM3 ? `, hasta ${formatM3(rate.includedM3)}` : ""}`
}
const water = (line: ServiceLine, description: string): DraftLine => ({ ...line, description, unit: line.kind === "excedente" ? "m3" : "uni", tax: "regimen", erssan: true })

/** Lo que paga de agua una conexión por los m³ de un período */
export function waterLines(terms: Terms, m3: number): DraftLine[] {
  const of = (price: Omit<Terms, "previous">) => serviceLines({ ...price, m3 }).map((line) => water(line, describe(line, price)))
  const own = of(terms), before = terms.previous && of({ ...terms.previous, metered: false })
  return before && linesTotal(before) < linesTotal(own) ? before : own
}

/** Durante el corte se paga solo un cargo fijo */
export function cutLines({ plan, rate, minimum }: Terms, charge: CutCharge): DraftLine[] {
  if (charge === "nada") return []
  const floor = charge === "minimo" ? minimum : null
  const line: ServiceLine = floor ? { kind: "minimo", quantity: 1, unitPrice: floor.amount } : { kind: "plan", quantity: 1, unitPrice: rate.amount }
  return line.unitPrice ? [water(line, `${floor ? "Consumo mínimo" : planTitle(plan)} (servicio cortado)`)] : []
}

export type Fee = { id: number; name: string; tax: FeeTax; erssan: boolean; fine: boolean }
export const feeDraft = (fee: Fee, quantity: number, unitPrice: number, note = ""): DraftLine =>
  ({ kind: "arancel", description: note ? `${fee.name}: ${note}` : fee.name, unit: "uni", quantity, unitPrice, tax: fee.tax, erssan: fee.erssan, fine: fee.fine, feeId: fee.id })

/** Un período que se facturó estimado y del que después se supo el consumo */
export type Estimate = { readingId: number; period: string; documentId: number; m3: number; billedM3: number; detail: BillDetail; /** Las de su factura */ lines: Creditable[]; /** Lo que le queda a esa factura después de sus notas */ receivable: { id: number; total: number; erssan: number } }
export type Debt = { id: number; kind: ReceivableKind; /** Desde cuándo ya no le toca una multa */ finedOn: string | null; reference: string; dueOn: string; owed: number; lateFrom: string; lateAccrued: number }
export type BillInput = {
  period: string
  /** El de emisión: hasta ahí se calcula la mora */
  day: string
  rules: TaxRules
  lateRate: number
  lateGraceDays: number
  cutCharge: CutCharge
  cut: boolean
  plan: string
  /** Vacío si el plan no tiene precio en ese período */
  terms: Terms | null
  reading: { m3: number } | null
  estimates: Estimate[]
  services: (Fee & { amount: number })[]
  charges: { id: number; fee: Fee; quantity: number; unitPrice: number; note: string }[]
  /** Lo que se cobra por cada factura vencida sin pagar; vacío si la junta no lo usa */
  fines: (Fee & { amount: number })[]
  /** Con cuántas facturas vencidas le toca el último aviso y con cuántas la de desconexión; vacío si no tiene servicio que cortarle */
  limits: { warn: number; cut: number } | null
  /** De la más vieja a la más nueva */
  debts: Debt[]
  favor: number
}
/** Lo que se cobró de más por estimar: se devuelve con una nota de crédito sobre aquella factura */
export type Refund = { readingId: number; documentId: number; receivableId: number; lines: Chosen[]; total: number }
/** Va en su propia factura: una multa no puede ir en la del servicio (Reglamento de Calidad, art. 77) */
export type FineBill = { lines: Line[]; totals: Totals; receivableIds: number[] }
export type Bill = {
  lines: Line[]
  totals: Totals
  water: number
  late: { receivableId: number; amount: number }[]
  /** Las lecturas estimadas que quedan corregidas con esta factura */
  adjusted: number[]
  refunds: Refund[]
  /** La multa que sale antes que esta factura */
  fine: FineBill | null
  debts: NonNullable<BillDetail["debts"]>
  stage: BillStage
  /** Las facturas del servicio que están vencidas: por esas se corta */
  overdue: { invoices: number; total: number }
  /** Con la multa */
  previousBalance: number
  /** El saldo a favor que se usa para pagarla */
  credit: number
  toPay: number
  /** Con medidor recién puesto y pagando lo que ya tenía: el total que habría dado el medidor, que hay que informar (Reglamento de Calidad, art. 69) */
  byMeter: number | null
}

/** Cuánto más se tendría que haber cobrado de agua; negativo si se cobró de más. */
const missing = ({ m3, billedM3, detail }: Estimate) => (m3 === billedM3 ? 0 : linesTotal(waterLines(detail.terms!, m3)) - detail.water!)

function refundOf(estimate: Estimate, amount: number): Refund {
  const { detail: { rules }, receivable } = estimate, chosen = waterCredit(estimate.lines, rules.regime === "gravada" && !rules.pricesIncludeVat ? withVat(amount) : amount)
  const credit = summarize(creditLines(estimate.lines, chosen, rules))
  return { readingId: estimate.readingId, documentId: estimate.documentId, receivableId: receivable.id, lines: chosen, total: credit.total - creditRounding(credit, receivable) }
}

/** Lo que cuesta no pagar una factura, además de la mora */
export const fineTotal = ({ fines, rules }: Pick<BillInput, "fines" | "rules">) => (fines.length ? roundedTotals(priceLines(fines.map((fee) => feeDraft(fee, 1, fee.amount)), rules)).total : 0)

/** Una multa por cada factura del mes que venció sin pagarse y que todavía no la tuvo */
function fineOf(debts: Debt[], { fines, day, rules, lateGraceDays }: BillInput): FineBill | null {
  const unpaid = fines.length ? debts.filter((debt) => debt.kind === "factura" && !debt.finedOn && isOverdue(debt, day) && isPastGrace({ dueOn: debt.dueOn, to: day, graceDays: lateGraceDays })) : []
  if (!unpaid.length) return null
  const lines = priceLines(unpaid.flatMap((debt) => fines.map((fee) => feeDraft(fee, 1, fee.amount, `factura ${debt.reference}`))), rules)
  return { lines, totals: roundedTotals(lines), receivableIds: unpaid.map((debt) => debt.id) }
}

const stageOf = (invoices: number, limits: BillInput["limits"]): BillStage => (!limits ? "normal" : invoices >= limits.cut ? "desconexion" : invoices >= limits.warn ? "ultimo_aviso" : "normal")

/** Lo que se contesta al volver a pedir una factura que ya salió */
export const ALREADY_BILLED = "Ya tiene su factura"
/** No es un problema: un plan sin cargo, o una cortada que no paga nada */
export const NOTHING_DUE = "No hay nada para cobrar"

/** La factura mensual de una conexión, o por qué no sale. No emite nada: sirve igual para mostrarla antes y para emitirla. */
export function draftBill(input: BillInput): { bill: Bill; skip: null } | { bill: null; skip: string } {
  const { period, day, rules, terms, reading, estimates } = input
  if (!terms) return { bill: null, skip: `El plan ${input.plan} no tiene precio para ${periodName(period)}` }
  if (terms.metered && !reading && !input.cut) return { bill: null, skip: "Falta la lectura" }
  const onlyCut = input.cut && !reading?.m3, service = onlyCut ? cutLines(terms, input.cutCharge) : waterLines(terms, reading?.m3 ?? 0)

  const refunds = estimates.filter((estimate) => missing(estimate) < 0).map((estimate) => refundOf(estimate, -missing(estimate)))
  const others = [
    ...estimates.map((estimate): DraftLine => ({ kind: "ajuste", description: `Ajuste de ${periodName(estimate.period)} por lectura real`, unit: "uni", quantity: 1, unitPrice: Math.max(0, missing(estimate)), tax: "regimen", erssan: true })),
    ...input.services.map((fee) => feeDraft(fee, 1, fee.amount)), ...input.charges.map(({ fee, quantity, unitPrice, note }) => feeDraft(fee, quantity, unitPrice, note)),
  ].filter((line) => line.unitPrice > 0)
  // Solo con mora no se factura: sigue corriendo y va en la próxima
  if (!service.length && !others.length) return { bill: null, skip: NOTHING_DUE }

  let favor = input.favor
  const debts = input.debts.map((debt) => {
    const refund = refunds.filter((item) => item.receivableId === debt.id).reduce((sum, item) => sum + item.total, 0)
    return { ...debt, owed: Math.max(0, debt.owed - refund) }
  })
  // Lo devuelto de una factura que ya estaba paga queda a favor
  for (const { receivableId, total } of refunds) favor += Math.max(0, total - (input.debts.find((debt) => debt.id === receivableId)?.owed ?? 0))
  const late = debts.map((debt) => ({ receivableId: debt.id, amount: debt.lateAccrued + lateInterest({ ...debt, from: debt.lateFrom, to: day, annualRate: input.lateRate, graceDays: input.lateGraceDays }) })).filter((item) => item.amount > 0)
  const interest = late.reduce((sum, item) => sum + item.amount, 0)
  const price = (water: DraftLine[]) => priceLines([...water, ...others, ...(interest ? [{ kind: "mora", description: "Interés por pago fuera de término", unit: "uni", quantity: 1, unitPrice: interest, tax: "regimen", erssan: true, net: true } satisfies DraftLine] : [])], rules)

  const { parts, rest } = coverOldest(debts, favor)
  const owed = debts.map((debt) => ({ ...debt, owed: debt.owed - (parts.find((part) => part.id === debt.id)?.amount ?? 0) })).filter((debt) => debt.owed > 0), fine = fineOf(owed, input)
  const unpaid = owed.filter((debt) => serviceDebts.includes(debt.kind) && isOverdue(debt, day)), overdue = { invoices: unpaid.length, total: unpaid.reduce((sum, debt) => sum + debt.owed, 0) }
  const previousBalance = owed.reduce((sum, debt) => sum + debt.owed, 0) + (fine?.totals.total ?? 0), lines = price(service), totals = roundedTotals(lines, previousBalance, rest), credit = Math.min(rest, totals.total)
  const measured = terms.previous && reading && !onlyCut ? roundedTotals(price(waterLines({ ...terms, previous: undefined }, reading.m3)), previousBalance, rest).total : 0
  return { skip: null, bill: {
    lines, totals, water: linesTotal(service), late, adjusted: estimates.filter((estimate) => missing(estimate) >= 0).map((estimate) => estimate.readingId), refunds, fine,
    debts: owed.map(({ kind, reference, dueOn, owed }) => ({ reference, dueOn, owed, ...(kind === "multa" && { fine: true }) })), stage: stageOf(overdue.invoices, input.limits), overdue,
    previousBalance, credit, toPay: previousBalance + totals.total - credit, byMeter: measured > totals.total ? measured : null,
  } }
}
