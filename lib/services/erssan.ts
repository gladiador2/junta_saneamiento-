import { and, asc, eq, gte, isNull, lt, lte, sql, sum } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { allocations, documents, erssanDeposits, journalEntries, users } from "@/lib/db/schema"
import { depositEntry } from "@/lib/domain/accounting"
import { localDate, parseRange } from "@/lib/domain/dates"
import { CREDIT_NOTE, voidStatuses } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { monthDays, periodName, periodsBetween, shiftPeriod } from "@/lib/domain/periods"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { lockBooks, post, reverseEntry } from "./ledger"

const total = (column: Parameters<typeof sum>[0]) => sql<number>`coalesce(${sum(column)}, 0)`.mapWith(Number)
export const monthRange = (month: string) => { const { from, to } = monthDays(month); return parseRange(from, to) }

/** La tasa de un mes: se deposita sobre lo que se cobró, antes del día 10 del mes siguiente (Resolución ERSSAN 3/2009). */
export async function erssanStatement(month: string) {
  const db = getDb(), { from, to } = monthRange(month), isIn = and(gte(allocations.at, from), lt(allocations.at, to))
  const signed = sql`case when ${documents.documentType} = ${CREDIT_NOTE} then -${documents.erssan} else ${documents.erssan} end`
  const [[cashed], [before], [paidBefore], [issued], deposits] = await Promise.all([
    db.select({ collected: total(allocations.amount), fee: total(allocations.erssan) }).from(allocations).where(isIn),
    db.select({ fee: total(allocations.erssan) }).from(allocations).where(lt(allocations.at, from)),
    db.select({ amount: total(erssanDeposits.amount) }).from(erssanDeposits).where(and(lt(erssanDeposits.month, month), isNull(erssanDeposits.voidedAt))),
    db.select({ billed: total(signed) }).from(documents).where(and(gte(documents.issuedAt, from), lt(documents.issuedAt, to), sql`${documents.status} not in ${voidStatuses}`)),
    db.select({ id: erssanDeposits.id, amount: erssanDeposits.amount, depositedOn: erssanDeposits.depositedOn, reference: erssanDeposits.reference, voidedAt: erssanDeposits.voidedAt, user: users.name })
      .from(erssanDeposits).leftJoin(users, eq(users.id, erssanDeposits.userId)).where(eq(erssanDeposits.month, month)).orderBy(asc(erssanDeposits.id)),
  ])
  const deposited = deposits.reduce((sum, row) => sum + (row.voidedAt ? 0 : row.amount), 0)
  return {
    month, ...cashed, ...issued, deposited, pending: cashed.fee - deposited, deposits, dueOn: `${shiftPeriod(month, 1)}-09`,
    /** Lo que faltó depositar de los meses anteriores; negativo si se depositó de más */
    previous: before.fee - paidBefore.amount,
  }
}
export type ErssanStatement = Awaited<ReturnType<typeof erssanStatement>>

/** Lo mismo, mes por mes, para ver de un vistazo cuáles quedaron sin depositar */
export async function erssanMonths(first: string, last: string) {
  const db = getDb(), cashedIn = sql<string>`to_char(${allocations.at} at time zone 'Etc/GMT+3', 'YYYY-MM')`
  const [cashed, deposits] = await Promise.all([
    db.select({ month: cashedIn.as("month"), collected: total(allocations.amount), fee: total(allocations.erssan) }).from(allocations).where(and(gte(allocations.at, monthRange(first).from), lt(allocations.at, monthRange(last).to))).groupBy(cashedIn),
    db.select({ month: erssanDeposits.month, amount: total(erssanDeposits.amount) }).from(erssanDeposits).where(and(gte(erssanDeposits.month, first), lte(erssanDeposits.month, last), isNull(erssanDeposits.voidedAt))).groupBy(erssanDeposits.month),
  ])
  return periodsBetween(first, last).map((month) => {
    const { collected, fee } = cashed.find((row) => row.month === month) ?? { collected: 0, fee: 0 }, deposited = deposits.find((row) => row.month === month)?.amount ?? 0
    return { month, collected, fee, deposited, left: fee - deposited }
  })
}

export type DepositInput = { requestId: string; month: string; amount: number; depositedOn: string; reference: string; /** De dónde salió el dinero */ from: "caja" | "banco" }
export const registerDeposit = (user: CurrentUser, { from, ...input }: DepositInput, confirmed = false) => getDb().transaction(async (tx) => {
  await lockBooks(tx)
  const [previous] = await tx.select({ id: erssanDeposits.id }).from(erssanDeposits).where(eq(erssanDeposits.requestId, input.requestId))
  if (previous) return previous.id
  if (input.amount <= 0) throw new AppError("Escribí cuánto se depositó")
  if (input.depositedOn > localDate(new Date())) throw new AppError("La fecha del depósito es futura")
  const { pending, previous: owed } = await erssanStatement(input.month), left = Math.max(0, pending + owed)
  confirmAll([input.amount > left ? (left ? `De ${periodName(input.month)} falta depositar ${gs(left)}.` : `De ${periodName(input.month)} no falta depositar nada.`) : null], confirmed)
  const [deposit] = await tx.insert(erssanDeposits).values({ ...input, userId: user.id }).returning({ id: erssanDeposits.id })
  await post(tx, { date: input.depositedOn, kind: "deposito", concept: `Tasa ERSSAN de ${periodName(input.month)}${input.reference ? `, ${input.reference}` : ""}`, lines: depositEntry(input.amount, from), depositId: deposit.id, userId: user.id })
  await record(tx, user, "erssan.deposito", { month: input.month, amount: input.amount, reference: input.reference })
  return deposit.id
})

export const voidDeposit = (user: CurrentUser, { depositId, reason }: { depositId: number; reason: string }) => getDb().transaction(async (tx) => {
  const [deposit] = await tx.select().from(erssanDeposits).where(eq(erssanDeposits.id, depositId)).for("update")
  if (!deposit) throw new AppError("El depósito no existe")
  if (deposit.voidedAt) throw new AppError("Ese depósito ya está anulado")
  await tx.update(erssanDeposits).set({ voidedAt: new Date() }).where(eq(erssanDeposits.id, depositId))
  const [entry] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.depositId, depositId), isNull(journalEntries.reversesId)))
  await reverseEntry(tx, entry.id, { date: localDate(new Date()), concept: `Anulación del depósito de la tasa ERSSAN de ${periodName(deposit.month)}`, userId: user.id })
  await record(tx, user, "erssan.deposito_anulado", { month: deposit.month, amount: deposit.amount, reference: deposit.reference, reason })
})
