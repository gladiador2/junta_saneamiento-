import { and, asc, desc, eq, isNull, sql, sum } from "drizzle-orm"
import type { Tx } from "@/lib/db"
import { allocations, customers, payments, receivables, zones } from "@/lib/db/schema"
import { favorEntry } from "@/lib/domain/accounting"
import { localDate } from "@/lib/domain/dates"
import { accountCode } from "@/lib/domain/labels"
import { lateInterest } from "@/lib/domain/late"
import { paidFee } from "@/lib/domain/receivable"
import type { CurrentUser } from "./accounts"
import { lockConnection } from "./customers"
import { post } from "./ledger"
import { closeNotice, pendingNotice } from "./notices"
import { debtOf, openDebts, type Receivable } from "./receivables"
import { getSettings, type Settings } from "./settings"

/** Toma una cuenta para mover su plata: nadie más la toca hasta que termine la transacción. */
export async function takeAccount(tx: Tx, user: CurrentUser, connectionId: number, at = new Date(), settings?: Settings) {
  const connection = await lockConnection(tx, connectionId), junta = settings ?? await getSettings(tx)
  const [{ customer, zone }] = await tx.select({ customer: customers, zone: zones.name }).from(customers).innerJoin(zones, eq(zones.id, connection.zoneId)).where(eq(customers.id, connection.customerId))
  const account = accountCode(junta.accountPrefix, connection.number)
  return { user, junta, connection, customer, zone, account, /** Cómo se la nombra en los asientos */ who: `${account} ${customer.name}`, at, day: localDate(at) }
}
export type Held = Awaited<ReturnType<typeof takeAccount>>

type NewDebt = Pick<typeof receivables.$inferInsert, "kind" | "documentId" | "reference" | "dueOn" | "total" | "erssan"> & { lateFrom?: string }
export async function addDebt(tx: Tx, { connection, day }: Held, debt: NewDebt): Promise<Receivable> {
  const [created] = await tx.insert(receivables).values({ connectionId: connection.id, issuedOn: day, lateFrom: debt.dueOn, ...debt }).returning()
  return created
}

/** Un aviso de corte deja de valer cuando ya no se deben las facturas que lo justifican: si vuelve a deberlas, hay que avisar de nuevo. */
async function settleNotice(tx: Tx, { junta, connection }: Held) {
  const today = localDate(new Date()), notice = await pendingNotice(tx, connection.id)
  if (notice && (await debtOf(connection.id, tx, today)).invoices < junta.cutInvoices) await closeNotice(tx, notice.id, today)
}

/** Cubre parte de una deuda con un cobro. Si está vencida, deja anotada la mora hasta ese día: después ya no habría sobre qué calcularla. */
export async function cover(tx: Tx, held: Held, debt: Receivable, paymentId: number, amount: number): Promise<Receivable> {
  const { junta, at, day } = held
  const late = lateInterest({ owed: debt.total - debt.paid, dueOn: debt.dueOn, from: debt.lateFrom, to: day, annualRate: junta.lateRate, graceDays: junta.lateGraceDays }), paid = debt.paid + amount
  await tx.insert(allocations).values({ paymentId, receivableId: debt.id, amount, erssan: paidFee(debt, paid) - paidFee(debt, debt.paid), at })
  const [after] = await tx.update(receivables).set({ paid, ...(late && { lateAccrued: debt.lateAccrued + late, lateFrom: day }) }).where(eq(receivables.id, debt.id)).returning()
  await settleNotice(tx, held)
  return after
}

/** Deshace lo que un cobro cubrió de una deuda. La mora anotada sigue: hasta ese día se debía, y desde ahí vuelve a correr. */
export async function uncover(tx: Tx, { at }: Held, debt: Receivable, paymentId: number, amount: number) {
  const paid = debt.paid - amount
  await tx.insert(allocations).values({ paymentId, receivableId: debt.id, amount: -amount, erssan: paidFee(debt, paid) - paidFee(debt, debt.paid), at })
  await tx.update(receivables).set({ paid }).where(eq(receivables.id, debt.id))
}

/** Los cobros que tienen algo sin usar, del más viejo al más nuevo */
const unusedPayments = (tx: Tx, connectionId: number) => {
  const left = sql<number>`${payments.amount} - coalesce(sum(${allocations.amount}), 0)`.mapWith(Number)
  return tx.select({ id: payments.id, left }).from(payments).leftJoin(allocations, eq(allocations.paymentId, payments.id)).where(and(eq(payments.connectionId, connectionId), isNull(payments.voidedAt))).groupBy(payments.id).having(sql`${left} > 0`).orderBy(asc(payments.id))
}

/** Usa el saldo a favor para cubrir lo que se debe, empezando por lo más viejo. */
export async function applyFavor(tx: Tx, held: Held, documentId?: number) {
  const credits = await unusedPayments(tx, held.connection.id)
  let applied = 0
  if (credits.length) for (let debt of await openDebts(held.connection.id, tx)) for (const credit of credits) {
    const amount = Math.min(credit.left, debt.total - debt.paid)
    if (!amount) continue
    debt = await cover(tx, held, debt, credit.id, amount)
    credit.left -= amount
    applied += amount
  }
  if (applied) await post(tx, { date: held.day, kind: "favor", concept: `Saldo a favor aplicado, ${held.who}`, lines: favorEntry(applied), documentId, userId: held.user.id })
  return applied
}

/** Deshace la parte más nueva de lo que los cobros cubrieron de una deuda: queda a favor. */
async function giveBack(tx: Tx, at: Date, receivableId: number, amount: number, erssan: number) {
  if (!amount && !erssan) return
  const covered = await tx.select({ paymentId: allocations.paymentId, amount: sum(allocations.amount).mapWith(Number) }).from(allocations).where(eq(allocations.receivableId, receivableId))
    .groupBy(allocations.paymentId).having(sql`sum(${allocations.amount}) > 0`).orderBy(desc(allocations.paymentId))
  let rest = amount
  const parts = covered.map(({ paymentId, amount }) => { const part = Math.min(amount, rest); rest -= part; return { paymentId, part } }).filter(({ part }, index) => part > 0 || !index)
  await tx.insert(allocations).values(parts.map(({ paymentId, part }, index) => ({ paymentId, receivableId, amount: -part, erssan: index ? 0 : erssan, at })))
}

/** Baja una deuda por una nota de crédito. Devuelve lo que ya estaba pago de esa parte, que queda a favor. */
export async function lowerDebt(tx: Tx, held: Held, debt: Receivable, less: { total: number; erssan: number }) {
  const total = debt.total - less.total, erssan = debt.erssan - less.erssan, paid = Math.min(debt.paid, total)
  await giveBack(tx, held.at, debt.id, debt.paid - paid, paidFee({ erssan }, paid) - paidFee(debt, debt.paid))
  await tx.update(receivables).set({ total, erssan, paid }).where(eq(receivables.id, debt.id))
  await settleNotice(tx, held)
  return debt.paid - paid
}

/** Vuelve a cargar lo que había bajado una nota de crédito que quedó sin efecto. */
export async function raiseDebt(tx: Tx, { at }: Held, debt: Receivable, more: { total: number; erssan: number }) {
  const total = debt.total + more.total, erssan = debt.erssan + more.erssan
  // Lo pagado es lo mismo, pero ahora otra parte es tasa
  await giveBack(tx, at, debt.id, 0, paidFee({ erssan }, debt.paid) - paidFee(debt, debt.paid))
  await tx.update(receivables).set({ total, erssan }).where(eq(receivables.id, debt.id))
}

/** Deja sin efecto una deuda. Devuelve lo que ya estaba pago, que queda a favor. */
export async function voidDebt(tx: Tx, held: Held, debt: Receivable) {
  await giveBack(tx, held.at, debt.id, debt.paid, -paidFee(debt, debt.paid))
  await tx.update(receivables).set({ paid: 0, lateAccrued: 0, voidedAt: held.at }).where(eq(receivables.id, debt.id))
  await settleNotice(tx, held)
  return debt.paid
}
