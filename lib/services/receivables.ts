import { and, asc, eq, gt, inArray, isNull, lt, or, sql, sum } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { allocations, payments, receivables } from "@/lib/db/schema"
import { CASH_STEP } from "@/lib/domain/billing"
import { localDate } from "@/lib/domain/dates"
import { serviceDebts } from "@/lib/domain/labels"
import { lateInterest } from "@/lib/domain/late"
import { HUNDRED } from "@/lib/domain/money"

type Database = Db | Tx
export type Receivable = typeof receivables.$inferSelect
export const owed = sql<number>`(${receivables.total} - ${receivables.paid})`.mapWith(Number)
/** Las que tienen algo por cobrar */
export const isOwed = and(isNull(receivables.voidedAt), sql`${receivables.paid} < ${receivables.total}`)
/** También las que ya se pagaron, si falta facturar su mora */
export const isPending = and(isNull(receivables.voidedAt), or(sql`${receivables.paid} < ${receivables.total}`, gt(receivables.lateAccrued, 0)))
/** De la más vieja a la más nueva: en ese orden se cobran. Una multa va después de la factura que vence el mismo día. */
export const oldestFirst = [asc(receivables.dueOn), asc(sql`${receivables.kind} = 'multa'`), asc(receivables.id)]

export const openDebts = (connectionId: number, db: Database = getDb()) => db.select().from(receivables).where(and(eq(receivables.connectionId, connectionId), isOwed)).orderBy(...oldestFirst)
/** También las pagadas que esperan que se les facture su mora */
export const pendingDebts = (connectionId: number, db: Database = getDb()) => db.select().from(receivables).where(and(eq(receivables.connectionId, connectionId), isPending)).orderBy(...oldestFirst)

/** Lo mismo que `isOverdue`, en la base */
export const isOverdue = (day: string) => sql`(${receivables.dueOn} < ${day} and ${owed} >= ${CASH_STEP})`
const isServiceOverdue = (day: string) => sql`${isOverdue(day)} and ${inArray(receivables.kind, serviceDebts)}`
/** Cuántas facturas del servicio están vencidas a ese día, y cuánto suman: es lo que cuenta para el corte */
export const overdueCount = (day: string) => sql<number>`count(*) filter (where ${isServiceOverdue(day)})`.mapWith(Number)
export const serviceSum = (day: string) => sql<number>`coalesce(sum(${owed}) filter (where ${isServiceOverdue(day)}), 0)`.mapWith(Number)
/** Todo lo vencido, también las multas y las facturas aparte */
export const overdueSum = (day: string) => sql<number>`coalesce(sum(${owed}) filter (where ${isOverdue(day)}), 0)`.mapWith(Number)

/** Cuánto debe una conexión, cuánto está vencido y, de eso, cuántas facturas del servicio son y cuánto suman */
export async function debtOf(connectionId: number, db: Database = getDb(), today = localDate(new Date())) {
  const [row] = await db.select({ owed: sql<number>`coalesce(sum(${owed}), 0)`.mapWith(Number), overdue: overdueSum(today), invoices: overdueCount(today), service: serviceSum(today) }).from(receivables).where(and(eq(receivables.connectionId, connectionId), isOwed))
  return row
}

type LateRules = { lateRate: number; lateGraceDays: number }
/** La mora de una deuda hasta un día que todavía no se le facturó */
export const lateOf = (row: Pick<Receivable, "total" | "paid" | "dueOn" | "lateFrom" | "lateAccrued">, { lateRate, lateGraceDays }: LateRules, day: string) =>
  row.lateAccrued + lateInterest({ owed: row.total - row.paid, dueOn: row.dueOn, from: row.lateFrom, to: day, annualRate: lateRate, graceDays: lateGraceDays })

/** Antes de cambiar la tasa de mora, deja anotado lo que corrió hasta hoy con la que regía: la nueva vale desde ahora. Es la misma cuenta que `lateInterest`. */
export const closeLate = (tx: Tx, { lateRate, lateGraceDays }: LateRules, today: string) => tx.update(receivables)
  .set({ lateAccrued: sql`${receivables.lateAccrued} + round(${owed}::numeric * ${lateRate} * (${today}::date - ${receivables.lateFrom}) / ${HUNDRED * 365})`, lateFrom: today })
  // En los días de gracia todavía no corrió nada
  .where(and(isOwed, lt(receivables.lateFrom, today), lateRate ? sql`${today}::date - ${receivables.dueOn} > ${lateGraceDays}` : undefined))

/** Lo que ya venció queda sin multa por falta de pago */
export const skipFines = (tx: Tx, today: string) => tx.update(receivables).set({ finedOn: today }).where(and(eq(receivables.kind, "factura"), isNull(receivables.finedOn), isOwed, lt(receivables.dueOn, today)))

/** Lo que pagó de más cada conexión y todavía no se usó. Las que no tienen, no están. */
export async function favorsOf(db: Database, connectionIds: number[]) {
  const mine = inArray(payments.connectionId, connectionIds)
  const paid = await db.select({ id: payments.connectionId, amount: sum(payments.amount).mapWith(Number) }).from(payments).where(and(mine, isNull(payments.voidedAt))).groupBy(payments.connectionId)
  // Las de un cobro anulado suman cero
  const used = await db.select({ id: payments.connectionId, amount: sum(allocations.amount).mapWith(Number) }).from(allocations).innerJoin(payments, eq(payments.id, allocations.paymentId)).where(mine).groupBy(payments.connectionId)
  const spent = new Map(used.map((row) => [row.id, row.amount]))
  return new Map(paid.map(({ id, amount }) => [id, amount - (spent.get(id) ?? 0)] as const).filter(([, left]) => left > 0))
}
export const favorOf = async (connectionId: number, db: Database = getDb()) => (await favorsOf(db, [connectionId])).get(connectionId) ?? 0
