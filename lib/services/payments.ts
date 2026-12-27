import { and, asc, desc, eq, gte, isNotNull, isNull, lt, or, sql, sum } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { hasWords, numberIn } from "@/lib/db/search"
import { allocations, connections, customers, documents, journalEntries, payments, receivables, users, zones } from "@/lib/db/schema"
import { paymentEntry, reverse } from "@/lib/domain/accounting"
import { CASH_STEP, inCash } from "@/lib/domain/billing"
import { formatDay, localDate, type parseRange } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { CREDIT_NOTE, documentName, voidStatuses, type BillStage, type PaymentMethod, type PaymentOrigin } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { coverOldest } from "@/lib/domain/receivable"
import { amountInWords } from "@/lib/domain/words"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { applyFavor, cover, takeAccount, uncover, type Held } from "./balances"
import { nextNumber } from "./counters"
import { post } from "./ledger"
import { debtOf, openDebts, type Receivable } from "./receivables"

type Payment = typeof payments.$inferSelect
type NewPayment = { amount: number; method: PaymentOrigin; reference: string; documentId?: number; requestId?: string }

/** Registra un cobro sobre estas deudas, en ese orden. Lo que sobra queda a favor. */
export async function takePayment(tx: Tx, held: Held, input: NewPayment, debts: Receivable[]) {
  const { user, connection, customer, account, at, day, who } = held, debtBy = (id: number) => debts.find((debt) => debt.id === id)!
  // Las deudas de antes no tienen número: se distinguen por su vencimiento
  const nameOf = ({ kind, reference, dueOn }: Receivable) => (kind === "anterior" ? `${reference}, vencía el ${formatDay(dueOn)}` : reference)
  const { parts, rest: favor } = coverOldest(debts.map((debt) => ({ id: debt.id, owed: debt.total - debt.paid })), input.amount), covered = input.amount - favor
  const { owed } = await debtOf(connection.id, tx)
  // Un saldo de antes de usar el sistema no es un cobro: no lleva recibo
  const receipt = input.method === "anterior" ? null : await nextNumber(tx, "recibo")
  const detail = { account, customer: customer.name, covered: parts.map(({ id, amount }) => ({ reference: nameOf(debtBy(id)), amount })), favor, owed: owed - covered }
  const [payment] = await tx.insert(payments).values({ ...input, connectionId: connection.id, receipt, detail, paidAt: at, userId: user.id }).returning()
  for (const { id, amount } of parts) await cover(tx, held, debtBy(id), payment.id, amount)
  const entry = receipt ? { kind: "cobro" as const, concept: `Recibo ${receipt}, ${who}` } : { kind: "apertura" as const, concept: `Saldo a favor anterior, ${who}` }
  await post(tx, { ...entry, date: day, lines: paymentEntry(input.method, covered, favor), paymentId: payment.id, documentId: input.documentId, userId: user.id })
  return payment
}

export type PaymentInput = { requestId: string; connectionId: number; amount: number; method: PaymentMethod; reference: string; paidAt?: Date }
/** Cobra lo que se debe, empezando por lo más viejo. Devuelve el id del cobro. */
export const registerPayment = (user: CurrentUser, { connectionId, paidAt, ...input }: PaymentInput) => getDb().transaction(async (tx) => {
  const held = await takeAccount(tx, user, connectionId, paidAt)
  const [previous] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.requestId, input.requestId))
  if (previous) return previous.id
  if (input.amount <= 0) throw new AppError("Escribí cuánto paga")
  const payable = inCash(input.amount)
  if (input.method === "efectivo" && payable < input.amount) throw new AppError(`La moneda más chica es de ${gs(CASH_STEP)}: en efectivo ${payable ? `cobrá ${gs(payable)}` : "no se puede cobrar menos"}`)
  if (held.day > localDate(new Date())) throw new AppError("La fecha del cobro es futura")
  return (await takePayment(tx, held, input, await openDebts(connectionId, tx))).id
})

/** Da vuelta un cobro: lo que cubrió vuelve a deberse y lo que había sobrado deja de estar a favor. */
export async function undoPayment(tx: Tx, held: Held, payment: Payment, reason: string) {
  const used = await tx.select({ debt: receivables, amount: sum(allocations.amount).mapWith(Number) }).from(allocations).innerJoin(receivables, eq(receivables.id, allocations.receivableId))
    .where(eq(allocations.paymentId, payment.id)).groupBy(receivables.id).having(sql`sum(${allocations.amount}) > 0`)
  for (const { debt, amount } of used) await uncover(tx, held, debt, payment.id, amount)
  await tx.update(payments).set({ voidedAt: held.at, voidReason: reason }).where(eq(payments.id, payment.id))
  const covered = used.reduce((total, { amount }) => total + amount, 0)
  const [entry] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.paymentId, payment.id), isNull(journalEntries.reversesId)))
  await post(tx, {
    date: held.day, kind: "anulacion", concept: `Anulación ${payment.receipt ? `del recibo ${payment.receipt}` : "de un saldo a favor anterior"}, ${held.who}`,
    lines: reverse(paymentEntry(payment.method, covered, payment.amount - covered)), paymentId: payment.id, reversesId: entry.id, userId: held.user.id,
  })
}

export const voidPayment = (user: CurrentUser, { paymentId, reason }: { paymentId: number; reason: string }) => getDb().transaction(async (tx) => {
  const [found] = await tx.select({ connectionId: payments.connectionId }).from(payments).where(eq(payments.id, paymentId))
  if (!found) throw new AppError("El cobro no existe")
  const held = await takeAccount(tx, user, found.connectionId)
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId))
  if (payment.voidedAt) throw new AppError("Ese cobro ya está anulado")
  const [cash] = payment.documentId ? await tx.select({ paid: receivables.paid }).from(receivables).where(eq(receivables.documentId, payment.documentId)) : []
  if (cash?.paid) throw new AppError("Es el cobro de una factura al contado: anulá la factura y el cobro se anula con ella")
  await undoPayment(tx, held, payment, reason)
  // Si había otro saldo a favor, cubre lo que vuelve a deberse
  await applyFavor(tx, held)
  const { receipt, amount, connectionId } = payment
  await (receipt ? record(tx, user, "cobro.anulacion", { connectionId, receipt, amount, reason }) : record(tx, user, "conexion.saldo_anulado", { connectionId, amount, reason }))
})

/** Todo lo que va en el recibo; null si no existe */
export async function getReceipt(paymentId: number) {
  const [row] = await getDb().select({ payment: payments, user: users.name, holder: { name: customers.name, phone: customers.phone } }).from(payments).leftJoin(users, eq(users.id, payments.userId))
    .innerJoin(connections, eq(connections.id, payments.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).where(eq(payments.id, paymentId))
  if (!row) return null
  const { detail, ...payment } = row.payment
  // El titular de ahora puede ser otro: a ese no se le manda el recibo
  return { ...payment, ...detail, words: amountInWords(payment.amount), user: row.user, phone: row.holder.name === detail.customer ? row.holder.phone : "" }
}
export type Receipt = NonNullable<Awaited<ReturnType<typeof getReceipt>>>

type Range = ReturnType<typeof parseRange>
const paidIn = (range?: Range) => (range ? and(gte(payments.paidAt, range.from), lt(payments.paidAt, range.to)) : undefined)

const receipts = () => getDb().select({
  id: payments.id, receipt: sql<number>`${payments.receipt}`.mapWith(Number), paidAt: payments.paidAt, amount: payments.amount, method: payments.method, reference: payments.reference, voidedAt: payments.voidedAt,
  connectionId: connections.id, number: connections.number, customer: customers.name, /** A nombre de quién salió el recibo */ holder: sql<string>`${payments.detail} ->> 'customer'`, zone: zones.name, user: users.name,
}).from(payments).innerJoin(connections, eq(connections.id, payments.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).leftJoin(users, eq(users.id, payments.userId)).$dynamic()

export type PaymentFilter = { text?: string; range?: Range; method?: PaymentMethod | null; page?: number }
/** Los cobros con recibo, del último al primero */
export function listPayments({ text, range, method, page = 1 }: PaymentFilter) {
  const number = numberIn(text ?? "")
  const matches = text?.trim() ? or(hasWords(customers.name, text), number ? or(eq(payments.receipt, number), eq(connections.number, number)) : undefined) : undefined
  return paged(receipts().where(and(isNotNull(payments.receipt), matches, paidIn(range), method ? eq(payments.method, method) : undefined)).orderBy(desc(payments.id)), page)
}
export type PaymentRow = Awaited<ReturnType<typeof listPayments>>["rows"][number]

/** Todos los de esas fechas, en orden, para la planilla */
export const everyPayment = (range: Range) => receipts().where(and(isNotNull(payments.receipt), paidIn(range))).orderBy(asc(payments.id))

/** Cuánto entró por cada forma de pago */
export const paymentTotals = (range: Range) =>
  getDb().select({ method: payments.method, amount: sum(payments.amount).mapWith(Number), count: sql<number>`count(*)`.mapWith(Number) }).from(payments).where(and(isNotNull(payments.receipt), isNull(payments.voidedAt), paidIn(range))).groupBy(payments.method).orderBy(desc(sum(payments.amount)))

/** Todo lo que movió una cuenta, de lo último a lo primero, con el saldo que fue quedando: positivo si debía, negativo si tenía a favor. */
export async function accountStatement(connectionId: number) {
  const db = getDb()
  const [issued, paid, openings] = await Promise.all([
    db.select({ id: documents.id, documentType: documents.documentType, establishment: documents.establishment, point: documents.point, number: documents.number, period: documents.period, withPeriod: documents.withPeriod, stage: documents.stage, at: documents.issuedAt, total: documents.total, status: documents.status }).from(documents).where(eq(documents.connectionId, connectionId)),
    db.select({ id: payments.id, receipt: payments.receipt, at: payments.paidAt, amount: payments.amount, method: payments.method, voidedAt: payments.voidedAt }).from(payments).where(eq(payments.connectionId, connectionId)),
    db.select().from(receivables).where(and(eq(receivables.connectionId, connectionId), eq(receivables.kind, "anterior"))).orderBy(asc(receivables.id)),
  ])
  const link = { documentId: null as number | null, paymentId: null as number | null, receivableId: null as number | null, reference: "", period: null as string | null, /** Si es una multa por falta de pago */ fine: false, stage: "normal" as BillStage, /** Solo de un saldo anterior: una factura ya dice la suya */ dueOn: null as string | null }
  const rows = [
    ...openings.map((row) => ({ ...link, order: 0, id: row.id, at: new Date(`${row.issuedOn}T00:00:00-03:00`), kind: "saldo anterior", amount: row.total, voided: row.voidedAt !== null, receivableId: row.id, dueOn: row.dueOn })),
    ...issued.map((row) => ({ ...link, order: 1, id: row.id, at: row.at, kind: documentName(row.documentType), amount: row.documentType === CREDIT_NOTE ? -row.total : row.total, voided: voidStatuses.includes(row.status), documentId: row.id, reference: numberOf(row), period: row.period, fine: row.withPeriod !== null, stage: row.stage })),
    ...paid.map((row) => ({ ...link, order: 2, id: row.id, at: row.at, kind: row.receipt ? "cobro" : "saldo a favor anterior", amount: -row.amount, voided: row.voidedAt !== null, paymentId: row.id, reference: row.receipt ? String(row.receipt) : "" })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order || a.id - b.id)
  let balance = 0
  return rows.map(({ order: _order, id: _id, ...row }) => ({ ...row, day: localDate(row.at), balance: (balance += row.voided ? 0 : row.amount) })).reverse()
}
export type StatementRow = Awaited<ReturnType<typeof accountStatement>>[number]
