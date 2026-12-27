import { eq, inArray } from "drizzle-orm"
import type { Tx } from "@/lib/db"
import { accounts, journalEntries, journalLines, settings } from "@/lib/db/schema"
import { isBalanced, type Posting } from "@/lib/domain/accounting"

type Entry = Omit<typeof journalEntries.$inferInsert, "createdAt">
export type EntryLine = { accountId: number; debit: number; credit: number }

/** Guarda un asiento. Va en la transacción de la operación que lo origina: si no cierra, no queda ninguna de las dos. */
export async function saveLines(tx: Tx, entry: Entry, lines: EntryLine[]) {
  if (!isBalanced(lines)) throw new Error(`El asiento no cierra: ${entry.concept}`)
  const [created] = await tx.insert(journalEntries).values(entry).returning({ id: journalEntries.id })
  await tx.insert(journalLines).values(lines.map(({ accountId, debit, credit }) => ({ entryId: created.id, accountId, debit, credit })))
  return created.id
}

/** Un asiento automático, con las cuentas que usa el sistema */
export async function post(tx: Tx, { lines, ...entry }: Entry & { lines: Posting[] }) {
  const found = await tx.select({ id: accounts.id, key: accounts.key }).from(accounts).where(inArray(accounts.key, lines.map((line) => line.key)))
  return saveLines(tx, entry, lines.map(({ key, debit, credit }) => ({ accountId: found.find((account) => account.key === key)!.id, debit, credit })))
}

/** El asiento contrario a otro, línea por línea */
export async function reverseEntry(tx: Tx, entryId: number, by: Pick<Entry, "date" | "concept" | "userId">) {
  const [{ documentId, paymentId, depositId, receivableId }] = await tx.select().from(journalEntries).where(eq(journalEntries.id, entryId))
  const lines = await tx.select().from(journalLines).where(eq(journalLines.entryId, entryId)).orderBy(journalLines.id)
  return saveLines(tx, { ...by, kind: "anulacion", documentId, paymentId, depositId, receivableId, reversesId: entryId }, lines.map(({ accountId, debit, credit }) => ({ accountId, debit: credit, credit: debit })))
}

/** Las operaciones contables que no son de una cuenta van de a una: así un doble clic encuentra lo que hizo el primero. */
export const lockBooks = async (tx: Tx) => { await tx.select({ id: settings.id }).from(settings).for("update") }
