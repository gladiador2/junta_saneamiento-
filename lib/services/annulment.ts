import { and, asc, desc, eq, gt, isNull, or, sql } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { charges, cutoffNotices, documentLines, documents, journalEntries, meterChanges, payments, readings, receivables } from "@/lib/db/schema"
import { invoiceEntry, releaseEntry, reverse } from "@/lib/domain/accounting"
import { cancelBlocker, numberOf } from "@/lib/domain/fiscal"
import { CREDIT_NOTE, documentName, INVOICE, voidStatuses } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { applyFavor, raiseDebt, voidDebt, type Held } from "./balances"
import { takeDocument, type Document } from "./documents"
import { post } from "./ledger"
import { invoiceName } from "./notes"
import { undoPayment } from "./payments"

const active = sql`${documents.status} not in ${voidStatuses}`
const debtOfDocument = async (tx: Tx, documentId: number) => (await tx.select().from(receivables).where(eq(receivables.documentId, documentId)))[0]

/** Lo que se emitió después contando con esta factura: sin ella, aquello quedaría mal cobrado. */
async function requireLast(tx: Tx, invoice: Document) {
  const notes = await tx.select().from(documents).where(eq(documents.relatedDocumentId, invoice.id)), blocker = cancelBlocker(notes)
  if (blocker) throw new AppError(blocker)
  const { id: receivableId, finedBy } = await debtOfDocument(tx, invoice.id)
  const [fine] = finedBy ? await tx.select().from(documents).where(and(eq(documents.id, finedBy), active)) : []
  if (fine) throw new AppError(`Primero anulá ${invoiceName(fine)}: es la multa por no haber pagado esta`)
  const adjusted = tx.select({ id: readings.adjustedBy }).from(readings).where(eq(readings.documentId, invoice.id))
  const [later] = await tx.select().from(documents).where(and(
    eq(documents.connectionId, invoice.connectionId), gt(documents.id, invoice.id), eq(documents.documentType, INVOICE), active,
    or(sql`${documents.id} in ${adjusted}`, sql`${documents.detail} -> 'late' @> ${JSON.stringify([{ receivableId }])}::jsonb`),
  )).orderBy(desc(documents.id)).limit(1)
  if (later) throw new AppError(`Primero anulá ${invoiceName(later)}: cobró la mora o la diferencia de lectura de esta`)
}

/** Lo que había facturado vuelve a quedar para facturarse, y el aviso de corte que daba queda sin efecto. */
async function release(tx: Tx, { day }: Held, invoice: Document) {
  await tx.update(cutoffNotices).set({ closedOn: day }).where(and(eq(cutoffNotices.documentId, invoice.id), isNull(cutoffNotices.closedOn)))
  await tx.update(readings).set({ documentId: null }).where(eq(readings.documentId, invoice.id))
  await tx.update(charges).set({ documentId: null }).where(eq(charges.documentId, invoice.id))
  await tx.update(meterChanges).set({ documentId: null }).where(eq(meterChanges.documentId, invoice.id))
  for (const { receivableId, amount } of invoice.detail.late ?? []) await tx.update(receivables).set({ lateAccrued: sql`${receivables.lateAccrued} + ${amount}` }).where(and(eq(receivables.id, receivableId), isNull(receivables.voidedAt)))
}

/** Deshace todo lo que movió un comprobante que queda sin efecto. Va en la transacción que lo deja así. */
export async function undoDocument(tx: Tx, held: Held, document: Document, reason: string) {
  if (document.documentType === INVOICE) await requireLast(tx, document)
  const lines = await tx.select().from(documentLines).where(eq(documentLines.documentId, document.id)).orderBy(asc(documentLines.id))
  const [original] = await tx.select().from(journalEntries).where(and(eq(journalEntries.documentId, document.id), isNull(journalEntries.reversesId))).orderBy(asc(journalEntries.id)).limit(1)
  const title = `${documentName(document.documentType)} ${numberOf(document)}, ${held.who}`, common = { documentId: document.id, userId: held.user.id }
  // Con la fecha del original: en el libro de ventas el comprobante figura en ese mes, sin importe
  const reversal = { ...common, date: original.date, kind: "anulacion" as const, concept: `Anulación de ${title}`, reversesId: original.id }
  // Una diferencia de lectura que cobró o devolvió vuelve a quedar pendiente
  await tx.update(readings).set({ settled: false, adjustedBy: null }).where(eq(readings.adjustedBy, document.id))

  if (document.documentType === CREDIT_NOTE) {
    await raiseDebt(tx, held, await debtOfDocument(tx, document.relatedDocumentId!), document)
    await post(tx, { ...reversal, lines: invoiceEntry(lines, document.rounding) })
  } else {
    const paid = await voidDebt(tx, held, await debtOfDocument(tx, document.id))
    await post(tx, { ...reversal, lines: reverse(invoiceEntry(lines, document.rounding)) })
    if (paid) await post(tx, { ...common, date: held.day, kind: "favor", concept: `Lo pagado de ${title}, queda a favor`, lines: releaseEntry(paid) })
    if (document.documentType === INVOICE) await release(tx, held, document)
    // Al contado, el dinero se devolvió junto con la factura
    const [cash] = await tx.select().from(payments).where(and(eq(payments.documentId, document.id), isNull(payments.voidedAt)))
    if (cash) await undoPayment(tx, held, cash, reason)
  }
  await applyFavor(tx, held, document.id)
}

/** Anula un comprobante que la DNIT nunca aprobó. Su número queda usado: después hay que informarlo como inutilizado. */
export const annulDocument = (user: CurrentUser, { documentId, reason }: { documentId: number; reason: string }) => getDb().transaction(async (tx) => {
  const { held, document } = await takeDocument(tx, user, documentId), { documentType, total } = document
  if (voidStatuses.includes(document.status)) throw new AppError("Ese comprobante ya no tiene efecto")
  if (document.status !== "rechazado" && (document.status !== "pendiente" || document.sentAt)) throw new AppError("Ese comprobante ya se envió a la DNIT: se cancela, o se corrige con una nota")
  await undoDocument(tx, held, document, reason)
  await tx.update(documents).set({ status: "cancelado" }).where(eq(documents.id, documentId))
  await record(tx, user, "factura.cancelacion", { documentId, number: numberOf(document), documentType, total, reason })
})
