import { alias } from "drizzle-orm/pg-core"
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { accounts, cashCounts, journalEntries, journalLines, users } from "@/lib/db/schema"
import { isBalanced } from "@/lib/domain/accounting"
import { localDate, type parseRange } from "@/lib/domain/dates"
import type { AccountKey, AccountKind, EntryKind } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { difference, record } from "./audit"
import { lockBooks, reverseEntry, saveLines, type EntryLine } from "./ledger"

type Range = ReturnType<typeof parseRange>
/** Las que tienen que coincidir siempre con las cuentas de los socios: solo las mueven las operaciones del sistema */
const controlled: (AccountKey | null)[] = ["cobrar", "tasa", "favor"]

export const listAccounts = () => getDb().select().from(accounts).orderBy(asc(accounts.code))
export type AccountRow = Awaited<ReturnType<typeof listAccounts>>[number]
/** Las que se pueden usar en un asiento manual */
export const manualAccounts = async () => (await listAccounts()).filter((account) => account.active && !controlled.includes(account.key))

export type AccountInput = { id?: number; code: string; name: string; kind: AccountKind; active: boolean }
export const saveAccount = (user: CurrentUser, { id, ...input }: AccountInput) => getDb().transaction(async (tx) => {
  await lockBooks(tx)
  const [taken] = await tx.select({ name: accounts.name }).from(accounts).where(and(eq(accounts.code, input.code), ne(accounts.id, id ?? 0)))
  if (taken) throw new AppError(`El código ${input.code} ya es de «${taken.name}»`)
  if (!id) {
    const [created] = await tx.insert(accounts).values(input).returning({ id: accounts.id })
    await record(tx, user, "cuenta.alta", { ...input })
    return created.id
  }
  const [before] = await tx.select().from(accounts).where(eq(accounts.id, id))
  if (!before) throw new AppError("La cuenta no existe")
  if (before.key && (!input.active || input.kind !== before.kind)) throw new AppError(`«${before.name}» la usan los asientos del sistema: se puede cambiar su código y su nombre, nada más`)
  if (input.kind !== before.kind && await tx.$count(journalLines, eq(journalLines.accountId, id))) throw new AppError("Una cuenta con movimientos no cambia de tipo: creá otra")
  const changes = difference<Record<string, unknown>>(before, input)
  if (changes) {
    await tx.update(accounts).set(input).where(eq(accounts.id, id))
    await record(tx, user, "cuenta.cambio", { account: `${before.code} ${before.name}`, ...changes })
  }
  return id
})

export type EntryInput = { requestId: string; date: string; concept: string; lines: EntryLine[] }
/** Un asiento cargado a mano: gastos, sueldos, depósitos, ajustes del contador. */
export const saveEntry = (user: CurrentUser, { lines, ...input }: EntryInput) => getDb().transaction(async (tx) => {
  await lockBooks(tx)
  const [previous] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.requestId, input.requestId))
  if (previous) return previous.id
  if (lines.length < 2) throw new AppError("Un asiento tiene al menos dos líneas")
  if (lines.some(({ debit, credit }) => debit < 0 || credit < 0 || (debit > 0) === (credit > 0))) throw new AppError("Cada línea lleva el debe o el haber, uno solo")
  if (input.date > localDate(new Date())) throw new AppError("La fecha del asiento es futura")
  const found = await tx.select().from(accounts).where(inArray(accounts.id, lines.map((line) => line.accountId)))
  for (const { accountId } of lines) {
    const account = found.find((item) => item.id === accountId)
    if (!account?.active) throw new AppError(account ? `«${account.name}» ya no se usa` : "Elegí la cuenta de cada línea")
    if (controlled.includes(account.key)) throw new AppError(`«${account.name}» la lleva el sistema y tiene que coincidir con las cuentas de los socios: se mueve con facturas, cobros, notas y depósitos`)
  }
  const [debits, credits] = [lines.reduce((sum, line) => sum + line.debit, 0), lines.reduce((sum, line) => sum + line.credit, 0)]
  if (!isBalanced(lines)) throw new AppError(`El asiento no cierra: el debe suma ${gs(debits)} y el haber, ${gs(credits)}`)
  const entryId = await saveLines(tx, { ...input, kind: "manual", userId: user.id }, lines)
  await record(tx, user, "asiento.manual", { entryId, concept: input.concept, total: debits })
  return entryId
})

export const voidEntry = (user: CurrentUser, { entryId, reason }: { entryId: number; reason: string }) => getDb().transaction(async (tx) => {
  await lockBooks(tx)
  const [entry] = await tx.select().from(journalEntries).where(eq(journalEntries.id, entryId))
  if (!entry) throw new AppError("El asiento no existe")
  if (entry.kind !== "manual") throw new AppError("Es un asiento automático: se anula desde la operación que lo originó")
  if (await tx.$count(journalEntries, eq(journalEntries.reversesId, entryId))) throw new AppError("Ese asiento ya está anulado")
  await reverseEntry(tx, entryId, { date: localDate(new Date()), concept: `Anulación: ${entry.concept}`, userId: user.id })
  await record(tx, user, "asiento.anulacion", { entryId, concept: entry.concept, reason })
})

/** Libro diario: cada asiento con sus líneas, del último al primero o en el orden del libro */
export async function listEntries({ range, kind, page = 1, size, oldestFirst }: { range: Range; kind?: EntryKind | null; page?: number; size?: number; oldestFirst?: boolean }) {
  const db = getDb(), reversal = alias(journalEntries, "reversal"), order = oldestFirst ? asc : desc
  const { rows, hasMore } = await paged(db.select({
    id: journalEntries.id, date: journalEntries.date, kind: journalEntries.kind, concept: journalEntries.concept, documentId: journalEntries.documentId, paymentId: journalEntries.paymentId, countId: cashCounts.id, user: users.name, reversedBy: reversal.id,
  }).from(journalEntries).leftJoin(cashCounts, eq(cashCounts.entryId, journalEntries.id)).leftJoin(users, eq(users.id, journalEntries.userId)).leftJoin(reversal, eq(reversal.reversesId, journalEntries.id))
    .where(and(gte(journalEntries.date, range.fromText), lte(journalEntries.date, range.toText), kind ? eq(journalEntries.kind, kind) : undefined)).orderBy(order(journalEntries.date), order(journalEntries.id)).$dynamic(), page, size)
  const lines = rows.length ? await db.select({ entryId: journalLines.entryId, code: accounts.code, name: accounts.name, debit: journalLines.debit, credit: journalLines.credit }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(inArray(journalLines.entryId, rows.map((row) => row.id))).orderBy(sql`${journalLines.debit} = 0`, asc(journalLines.id)) : []
  return { rows: rows.map((row) => ({ ...row, lines: lines.filter((line) => line.entryId === row.id).map(({ entryId: _entry, ...line }) => line) })), hasMore }
}
export type EntryRow = Awaited<ReturnType<typeof listEntries>>["rows"][number]

const amount = (column: typeof journalLines.debit | typeof journalLines.credit, when: ReturnType<typeof sql>) => sql<number>`coalesce(sum(${column}) filter (where ${when}), 0)`.mapWith(Number)

/** Sumas y saldos: cómo llegó cada cuenta al período, qué se movió y cómo quedó. Los saldos deudores son positivos. */
export async function trialBalance({ fromText, toText }: Range) {
  const isBefore = sql`${journalEntries.date} < ${fromText}`, isIn = sql`${journalEntries.date} >= ${fromText}`
  const found = await getDb().select({
    accountId: accounts.id, code: accounts.code, name: accounts.name, kind: accounts.kind, key: accounts.key,
    before: sql<number>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}) filter (where ${isBefore}), 0)`.mapWith(Number), debit: amount(journalLines.debit, isIn), credit: amount(journalLines.credit, isIn),
  }).from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(lte(journalEntries.date, toText)).groupBy(accounts.id).orderBy(asc(accounts.code))
  const rows = found.map(({ before, ...row }) => ({ ...row, opening: before, closing: before + row.debit - row.credit }))
  const moved = (kind: AccountKind) => rows.reduce((sum, row) => sum + (row.kind === kind ? row.credit - row.debit : 0), 0)
  const income = moved("ingreso"), expense = 0 - moved("gasto")
  return { rows, totals: { debit: rows.reduce((sum, row) => sum + row.debit, 0), credit: rows.reduce((sum, row) => sum + row.credit, 0) }, result: { income, expense, net: income - expense } }
}
export type TrialBalance = Awaited<ReturnType<typeof trialBalance>>

/** Libro mayor de una cuenta: cada movimiento con el saldo que va quedando */
export async function accountLedger(accountId: number, { fromText, toText }: Range) {
  const db = getDb(), mine = eq(journalLines.accountId, accountId)
  const [[account], [before], moves] = await Promise.all([
    db.select().from(accounts).where(eq(accounts.id, accountId)),
    db.select({ balance: sql<number>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)`.mapWith(Number) }).from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId)).where(and(mine, lt(journalEntries.date, fromText))),
    db.select({ entryId: journalEntries.id, date: journalEntries.date, concept: journalEntries.concept, debit: journalLines.debit, credit: journalLines.credit }).from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .where(and(mine, gte(journalEntries.date, fromText), lte(journalEntries.date, toText))).orderBy(asc(journalEntries.date), asc(journalEntries.id)),
  ])
  if (!account) return null
  let balance = before.balance
  return { account, opening: before.balance, rows: moves.map((row) => ({ ...row, balance: (balance += row.debit - row.credit) })), closing: balance }
}
