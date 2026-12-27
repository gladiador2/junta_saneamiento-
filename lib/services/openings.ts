import { and, eq, isNull } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { journalEntries, payments, receivables } from "@/lib/db/schema"
import { openingEntry } from "@/lib/domain/accounting"
import { formatDay } from "@/lib/domain/dates"
import { gs } from "@/lib/domain/money"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { addDebt, applyFavor, takeAccount, voidDebt, type Held } from "./balances"
import { post, reverseEntry } from "./ledger"
import { takePayment } from "./payments"
import { openDebts } from "./receivables"

/** Lo que un socio ya debía, o tenía a favor, al empezar a usar el sistema. `erssan`: qué parte de la deuda es tasa, que se deposita al cobrarla. */
export type Opening = { kind: "deuda"; amount: number; erssan: number; dueOn: string } | { kind: "favor"; amount: number }

/** Entra sin factura: su IVA y su tasa ya se facturaron antes, así que no los vuelve a llevar. */
export async function insertOpening(tx: Tx, held: Held, opening: Opening) {
  const { amount } = opening
  if (amount <= 0) throw new AppError("Escribí el importe")
  if (opening.kind === "favor") return void await takePayment(tx, held, { amount, method: "anterior", reference: "" }, await openDebts(held.connection.id, tx))
  if (opening.erssan > amount) throw new AppError("La parte de tasa ERSSAN no puede ser mayor que la deuda")
  // La mora corre desde que se carga: la de antes ya viene en el importe
  const debt = await addDebt(tx, held, { kind: "anterior", reference: "Saldo anterior", dueOn: opening.dueOn, total: amount, erssan: opening.erssan, lateFrom: opening.dueOn > held.day ? opening.dueOn : held.day })
  await post(tx, { date: held.day, kind: "apertura", concept: `Saldo anterior, ${held.who}`, lines: openingEntry(amount, opening.erssan), receivableId: debt.id, userId: held.user.id })
  await applyFavor(tx, held)
}

export const addOpening = (user: CurrentUser, { connectionId, at, ...opening }: Opening & { connectionId: number; at?: Date }, confirmed = false) => getDb().transaction(async (tx) => {
  const held = await takeAccount(tx, user, connectionId, at), { kind, amount } = opening
  const repeated = kind === "deuda"
    ? await tx.$count(receivables, and(eq(receivables.connectionId, connectionId), eq(receivables.kind, "anterior"), eq(receivables.total, amount), eq(receivables.dueOn, opening.dueOn), isNull(receivables.voidedAt)))
    : await tx.$count(payments, and(eq(payments.connectionId, connectionId), eq(payments.method, "anterior"), eq(payments.amount, amount), isNull(payments.voidedAt)))
  confirmAll([repeated ? `La cuenta ya tiene un saldo anterior de ${gs(amount)}${kind === "deuda" ? ` vencido el ${formatDay(opening.dueOn)}` : " a favor"}.` : null], confirmed)
  await insertOpening(tx, held, opening)
  await record(tx, user, "conexion.saldo_anterior", { connectionId, amount, ...(kind === "deuda" && { dueOn: opening.dueOn }) })
})

/** Quita una deuda anterior mal cargada. Un saldo a favor se anula como un cobro. */
export const voidOpening = (user: CurrentUser, { receivableId, reason }: { receivableId: number; reason: string }) => getDb().transaction(async (tx) => {
  const [found] = await tx.select({ connectionId: receivables.connectionId }).from(receivables).where(and(eq(receivables.id, receivableId), eq(receivables.kind, "anterior")))
  if (!found) throw new AppError("Ese saldo anterior no existe")
  const held = await takeAccount(tx, user, found.connectionId)
  const [debt] = await tx.select().from(receivables).where(eq(receivables.id, receivableId))
  if (debt.voidedAt) throw new AppError("Ese saldo ya está anulado")
  if (debt.paid) throw new AppError("Ya se cobró una parte: primero anulá el cobro")
  await voidDebt(tx, held, debt)
  const [entry] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.receivableId, receivableId), isNull(journalEntries.reversesId)))
  await reverseEntry(tx, entry.id, { date: held.day, concept: `Anulación de un saldo anterior, ${held.who}`, userId: user.id })
  await record(tx, user, "conexion.saldo_anulado", { connectionId: debt.connectionId, amount: debt.total, reason })
})
