import { and, desc, eq, gt, lt, lte, max, ne, sql } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { accounts, cashCounts, journalEntries, journalLines, users } from "@/lib/db/schema"
import { countEntry } from "@/lib/domain/accounting"
import { cashProblem, cashTotal, gapText, type CashDetail, type CashMove } from "@/lib/domain/cash"
import { formatDay, localDate } from "@/lib/domain/dates"
import { entryKinds } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { lockBooks, post } from "./ledger"
import { getSettings } from "./settings"

const isCash = eq(accounts.key, "caja")

/** El efectivo que tiene que haber en la caja: lo que dicen los libros */
export async function cashBalance(db: Db | Tx = getDb()) {
  const [{ balance }] = await db.select({ balance: sql<number>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)`.mapWith(Number) }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(isCash)
  return balance
}

/** Lo que entró y salió de la caja por cada clase de asiento, después de uno y hasta otro. Va por número y no por fecha: un asiento con fecha vieja cargado hoy es de hoy. */
async function movesBetween(after: number, until?: number, except?: number | null): Promise<CashMove[]> {
  const found = await getDb().select({
    kind: journalEntries.kind, income: sql<number>`sum(${journalLines.debit})`.mapWith(Number), spent: sql<number>`sum(${journalLines.credit})`.mapWith(Number),
  }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(isCash, gt(journalEntries.id, after), until === undefined ? undefined : lte(journalEntries.id, until), except ? ne(journalEntries.id, except) : undefined)).groupBy(journalEntries.kind)
  return found.sort((a, b) => entryKinds.indexOf(a.kind) - entryKinds.indexOf(b.kind))
}

const counts = () => getDb().select({
  id: cashCounts.id, countedAt: cashCounts.countedAt, detail: cashCounts.detail, counted: cashCounts.counted, expected: cashCounts.expected, upTo: cashCounts.upTo, entryId: cashCounts.entryId, note: cashCounts.note, user: users.name,
}).from(cashCounts).leftJoin(users, eq(users.id, cashCounts.userId)).orderBy(desc(cashCounts.id)).$dynamic()

/** Los arqueos hechos, del último al primero */
export const listCounts = (page?: number, size?: number) => paged(counts(), page, size)

/** Cómo está la caja ahora, según los libros: lo que se contó la última vez y lo que se movió desde entonces */
export async function cashStatus() {
  const [last] = await counts().limit(1), [balance, moves, { cashLimit }] = await Promise.all([cashBalance(), movesBetween(last?.upTo ?? 0), getSettings()])
  return { balance, last: last ?? null, opening: last?.counted ?? 0, moves, limit: cashLimit }
}

/** Un arqueo con lo que pasó desde el anterior. No cambia nunca: lo que venga después es del siguiente. */
export async function getCount(id: number) {
  const [row] = await counts().where(eq(cashCounts.id, id))
  if (!row) return null
  const [previous] = await counts().where(lt(cashCounts.id, id)).limit(1)
  return { ...row, previous: previous ?? null, opening: previous?.counted ?? 0, moves: await movesBetween(previous?.upTo ?? 0, row.upTo, row.entryId) }
}
export type CashCount = NonNullable<Awaited<ReturnType<typeof getCount>>>

/** Guarda lo que se contó. Si no es lo que dicen los libros, un asiento los deja en lo que hay de verdad. `seen`: lo que la pantalla decía que tenía que haber. `at`: solo para armar la junta de ejemplo. */
export const countCash = (user: CurrentUser, { requestId, detail, note, seen, at = new Date() }: { requestId: string; detail: CashDetail; note: string; seen?: number; at?: Date }, confirmed = false) => getDb().transaction(async (tx) => {
  await lockBooks(tx)
  const [done] = await tx.select({ id: cashCounts.id }).from(cashCounts).where(eq(cashCounts.requestId, requestId))
  if (done) return done.id
  const problem = cashProblem(detail)
  if (problem) throw new AppError(problem)
  // Espera los cobros a medio guardar y frena los nuevos: así cada asiento es de un solo arqueo
  await tx.execute(sql`lock table ${journalEntries} in share row exclusive mode`)
  const expected = await cashBalance(tx), counted = cashTotal(detail), gap = counted - expected, moved = expected - (seen ?? expected), date = localDate(at)
  // Los arqueos no se borran: nadie tiene que quedar con una diferencia que no vio
  if (gap && moved) throw new AppError(`Mientras contabas, ${moved > 0 ? "entraron" : "salieron"} ${gs(Math.abs(moved))} ${moved > 0 ? "a" : "de"} la caja, así que ahora tiene que haber ${gs(expected)}. Volvé a contar.`)
  confirmAll([gap ? `Según los libros, ${gapText(gap)}: tiene que haber ${gs(expected)} y se contaron ${gs(counted)}. Volvé a contar; si está bien, la diferencia se anota en «Faltantes y sobrantes de caja».` : null], confirmed)
  const entryId = gap ? await post(tx, { date, kind: "arqueo", concept: `${gap < 0 ? "Faltante" : "Sobrante"} en el arqueo de caja del ${formatDay(date)}`, lines: countEntry(gap), userId: user.id }) : null
  const [{ last }] = await tx.select({ last: max(journalEntries.id) }).from(journalEntries)
  const [{ id }] = await tx.insert(cashCounts).values({ requestId, countedAt: at, detail, counted, expected, upTo: last ?? 0, entryId, note, userId: user.id }).returning({ id: cashCounts.id })
  await record(tx, user, "caja.arqueo", { countId: id, expected, counted })
  return id
})
