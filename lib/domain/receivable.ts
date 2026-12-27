import { CASH_STEP } from "./billing"
import { gs } from "./money"

/** Lo que queda impreso en un recibo. `favor`: lo que sobró. `owed`: lo que se seguía debiendo. */
export type ReceiptDetail = { account: string; customer: string; covered: { reference: string; amount: number }[]; favor: number; owed: number }

/** Ya venció. Lo que falta de menos de 50 guaraníes no cuenta: no se puede pagar en efectivo, y se redondea con la factura siguiente. */
export const isOverdue = ({ dueOn, owed }: { dueOn: string; owed: number }, today: string) => dueOn < today && owed >= CASH_STEP

/** Una factura se guarda solo con su número; un saldo anterior, una multa o una nota, con su nombre */
export const debtName = (reference: string) => (/^\d/.test(reference) ? `Factura ${reference}` : reference)

/** Reparte un cobro entre las deudas, que vienen de la más vieja a la más nueva. */
export function coverOldest(debts: { id: number; owed: number }[], amount: number) {
  let rest = amount
  const parts = debts.flatMap(({ id, owed }) => {
    const part = Math.min(owed, rest)
    rest -= part
    return part > 0 ? [{ id, amount: part }] : []
  })
  return { parts, rest }
}

/** Qué va a pasar con la cuenta si paga ese importe, antes de cobrarlo */
export function paymentEffect(debts: { id: number; owed: number }[], amount: number) {
  if (!amount) return "Escribí cuánto paga."
  const { parts, rest } = coverOldest(debts, amount), left = debts.reduce((sum, { owed }) => sum + owed, 0) - (amount - rest)
  if (!debts.length) return `No debe nada: los ${gs(rest)} quedan a favor, para las próximas facturas.`
  if (!left) return rest ? `Paga todo y quedan ${gs(rest)} a favor, para las próximas facturas.` : "Paga todo: la cuenta queda al día."
  if (left < CASH_STEP) return `Paga todo, salvo ${gs(left)}: van en la próxima factura, redondeados.`
  const whole = parts.filter(({ id, amount: part }) => debts.find((debt) => debt.id === id)!.owed === part).length
  const paid = !whole ? "Paga parte de la más vieja" : `Paga ${whole} de ${debts.length}${parts.length > whole ? " y parte de la siguiente" : ""}`
  return `${paid}. Queda debiendo ${gs(left)}.`
}

/** Qué parte de lo pagado es tasa ERSSAN: lo primero que se cubre (Reglamento de Calidad, art. 78 inc. 5). Sale del total pagado, así no importa en cuántas veces se pagó. */
export const paidFee = ({ erssan }: { erssan: number }, paid: number) => Math.min(erssan, paid)
