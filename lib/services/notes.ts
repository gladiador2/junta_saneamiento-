import { and, asc, eq, inArray, sql, sum } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { documentLines, documents, receivables } from "@/lib/db/schema"
import { creditEntry, invoiceEntry } from "@/lib/domain/accounting"
import { priceLines, roundedTotals, summarize } from "@/lib/domain/billing"
import { creditLines, creditRounding, type Chosen, type Creditable } from "@/lib/domain/credit"
import { numberOf } from "@/lib/domain/fiscal"
import { buyerDocument, onDocument } from "@/lib/domain/identity"
import { CREDIT_NOTE, creditReasons, DEBIT_NOTE, debitReasons, INVOICE, voidStatuses } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { addDebt, applyFavor, lowerDebt, type Held } from "./balances"
import { checkDue, issueDocument, nominatedBuyer, takeDocument, type Buyer, type Document } from "./documents"
import { post } from "./ledger"

/** Las líneas de estas facturas, con lo que le queda a cada una sin acreditar */
export async function creditable(db: Db | Tx, documentIds: number[]): Promise<Map<number, Creditable[]>> {
  if (!documentIds.length) return new Map()
  const credited = db.select({ lineId: documentLines.invoiceLineId, total: sum(documentLines.total).mapWith(Number).as("credited") }).from(documentLines).innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(and(inArray(documents.relatedDocumentId, documentIds), eq(documents.documentType, CREDIT_NOTE), sql`${documents.status} not in ${voidStatuses}`)).groupBy(documentLines.invoiceLineId).as("notes")
  const rows = await db.select({ line: documentLines, credited: credited.total }).from(documentLines).leftJoin(credited, eq(credited.lineId, documentLines.id)).where(inArray(documentLines.documentId, documentIds)).orderBy(asc(documentLines.id))
  const found = new Map<number, Creditable[]>()
  for (const { line: { documentId, invoiceLineId: _of, ...line }, credited } of rows) found.set(documentId, [...(found.get(documentId) ?? []), { ...line, left: line.total - (credited ?? 0) }])
  return found
}

/** Para nombrar una factura en una frase */
export const invoiceName = (invoice: Pick<Document, "period" | "establishment" | "point" | "number">) => (invoice.period ? `la factura de ${periodName(invoice.period)}` : `la factura ${numberOf(invoice)}`)

function requireValid(invoice: Document | undefined): asserts invoice is Document {
  if (!invoice || invoice.documentType !== INVOICE) throw new AppError("La factura no existe")
  if (invoice.status === "rechazado" || voidStatuses.includes(invoice.status)) throw new AppError(`${invoiceName(invoice).replace(/^la/, "La")} está rechazada, cancelada o inutilizada: no se emite nada más sobre ella`)
}

/** La DNIT exige que una nota identifique al comprador, aunque su factura haya salido sin documento. */
async function noteBuyer(tx: Tx, { customer }: Held, invoice: Document): Promise<Buyer> {
  const { customerName, customerRuc, customerIdentityType, customerIdentity } = invoice, current = onDocument(customer)
  if (buyerDocument(invoice)) return { customerName, customerRuc, customerIdentityType, customerIdentity }
  const nominated = await nominatedBuyer(tx, invoice.id)
  if (nominated) return nominated
  if (!buyerDocument(current)) throw new AppError(`Para corregir ${invoiceName(invoice)} hace falta el documento del socio: la DNIT lo exige en las notas`)
  if (invoice.status === "enviado" || invoice.status === "aprobado") throw new AppError(`${invoiceName(invoice).replace(/^la/, "La")} salió sin el documento del socio: primero informale el comprador a la DNIT desde ese comprobante`)
  return current
}

export type CreditInput = { documentId: number; reason: number; chosen: Chosen[]; requestId?: string }

/** Devuelve parte de una factura, con su tasa ERSSAN. La cuenta ya tiene que estar tomada. */
export async function creditInvoice(tx: Tx, held: Held, { documentId, reason, chosen, requestId }: CreditInput) {
  const [invoice] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.connectionId, held.connection.id))).for("update")
  requireValid(invoice)
  const lines = (await creditable(tx, [documentId])).get(documentId)!
  for (const { lineId, amount } of chosen) {
    const line = lines.find((item) => item.id === lineId && item.kind !== "tasa")
    if (!line) throw new AppError("Esa línea no es de la factura")
    if (amount > line.left) throw new AppError(`De «${line.description}» quedan ${gs(line.left)} para devolver`)
  }
  const { account, address, zone, rules, procurement } = invoice.detail, credit = creditLines(lines, chosen, rules)
  if (!credit.length) throw new AppError("Elegí qué devolver")
  const [debt] = await tx.select().from(receivables).where(eq(receivables.documentId, invoice.id)), totals = summarize(credit, creditRounding(summarize(credit), debt))
  if (totals.total <= 0) throw new AppError(`${invoiceName(invoice).replace(/^la/, "La")} ya se devolvió entera: lo que falta es el redondeo, que no se cobró`)
  const note = await issueDocument(tx, held, { documentType: CREDIT_NOTE, purpose: "nota", relatedDocumentId: invoice.id, reason, buyer: await noteBuyer(tx, held, invoice), lines: credit, rounding: totals.rounding, detail: { account, address, zone, rules, procurement }, requestId })
  const released = await lowerDebt(tx, held, debt, totals), number = numberOf(note)
  await post(tx, { date: held.day, kind: "nota", concept: `Nota de crédito ${number} de la factura ${numberOf(invoice)}, ${held.who}`, lines: creditEntry(credit, released, totals.rounding), documentId: note.id, userId: held.user.id })
  // Lo que estaba pago de más cubre lo que el socio deba de otras facturas
  if (released) await applyFavor(tx, held, note.id)
  await record(tx, held.user, "factura.nota", { documentId: note.id, number, total: totals.total, invoice: numberOf(invoice), reason: creditReasons[reason] })
  return note
}

/** El mismo pedido repetido devuelve lo que ya se hizo */
const issuedBy = async (tx: Tx, requestId: string) => (await tx.select({ id: documents.id }).from(documents).where(eq(documents.requestId, requestId)))[0]?.id

export type CreditNoteInput = { requestId: string; documentId: number; reason: number; lines: Chosen[]; issuedAt?: Date }
export const createCreditNote = (user: CurrentUser, { requestId, documentId, reason, lines, issuedAt }: CreditNoteInput) => getDb().transaction(async (tx) => {
  const { held } = await takeDocument(tx, user, documentId, issuedAt), previous = await issuedBy(tx, requestId)
  if (previous) return previous
  if (!creditReasons[reason]) throw new AppError("Elegí el motivo")
  return (await creditInvoice(tx, held, { documentId, reason, chosen: lines, requestId })).id
})

export type DebitNoteInput = { requestId: string; documentId: number; reason: number; lines: { description: string; amount: number; /** Si entra en la base de la tasa ERSSAN */ erssan: boolean }[]; dueOn: string; issuedAt?: Date }
/** Cobra algo que faltó en una factura. Es una deuda aparte, con las reglas de impuestos de aquella factura. */
export const createDebitNote = (user: CurrentUser, { requestId, documentId, reason, lines, dueOn, issuedAt }: DebitNoteInput, confirmed = false) => getDb().transaction(async (tx) => {
  const { held, document: invoice } = await takeDocument(tx, user, documentId, issuedAt), previous = await issuedBy(tx, requestId)
  if (previous) return previous
  requireValid(invoice)
  if (!debitReasons[reason]) throw new AppError("Elegí el motivo")
  if (!lines.length || lines.some((line) => !line.description || line.amount <= 0)) throw new AppError("Escribí qué se cobra y el importe")
  checkDue(held.day, dueOn, confirmed)
  const { account, address, zone, rules, procurement } = invoice.detail, buyer = await noteBuyer(tx, held, invoice)
  const priced = priceLines(lines.map(({ description, amount, erssan }) => ({ kind: "ajuste", description, unit: "uni", quantity: 1, unitPrice: amount, tax: "regimen", erssan })), rules)
  const note = await issueDocument(tx, held, { documentType: DEBIT_NOTE, purpose: "nota", relatedDocumentId: invoice.id, reason, buyer, lines: priced, rounding: roundedTotals(priced).rounding, detail: { account, address, zone, rules, procurement }, dueOn, requestId }), number = numberOf(note)
  await post(tx, { date: held.day, kind: "nota", concept: `Nota de débito ${number} de la factura ${numberOf(invoice)}, ${held.who}`, lines: invoiceEntry(priced, note.rounding), documentId: note.id, userId: user.id })
  await addDebt(tx, held, { kind: "debito", documentId: note.id, reference: `Nota de débito ${number}`, dueOn, total: note.total, erssan: note.erssan })
  await applyFavor(tx, held, note.id)
  await record(tx, user, "factura.debito", { documentId: note.id, number, total: note.total, invoice: numberOf(invoice), reason: debitReasons[reason] })
  return note.id
})
