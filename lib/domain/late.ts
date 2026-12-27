import { daysBetween } from "./dates"
import { HUNDRED } from "./money"

type Debt = {
  owed: number
  dueOn: string
  /** Desde cuándo falta cobrarla: el vencimiento, o el día hasta el que ya se facturó */
  from: string
  to: string
  annualRate: number
  graceDays: number
}

/** El «desde» de una deuda que no lleva mora, como una multa */
export const NO_LATE = "9999-12-31"

/** Si ya pasó el vencimiento, con los días de gracia */
export const isPastGrace = ({ dueOn, to, graceDays }: Pick<Debt, "dueOn" | "to" | "graceDays">) => daysBetween(dueOn, to) > graceDays

/** Interés simple por los días de atraso. Pasada la gracia, corre desde el vencimiento. */
export function lateInterest({ owed, dueOn, from, to, annualRate, graceDays }: Debt) {
  const days = daysBetween(from, to)
  if (days <= 0 || !isPastGrace({ dueOn, to, graceDays })) return 0
  return Math.round((owed * annualRate * days) / (HUNDRED * 365))
}
