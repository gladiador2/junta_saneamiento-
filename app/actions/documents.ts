"use server"

import { after } from "next/server"
import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { documentStatusLabels, staff } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { ask, run } from "@/lib/run-action"
import { annulDocument } from "@/lib/services/annulment"
import { getDocument } from "@/lib/services/document-queries"
import { createCreditNote, createDebitNote } from "@/lib/services/notes"
import { cancelDocument, nominateInvoice, pendingSummary, retryRejected, syncDocuments } from "@/lib/services/transmission"
import { checkbox, context, day, id, money, number, picked, requiredReason, rowsOf, text } from "@/lib/validation"

type Values = Record<string, string>

/** Manda y consulta lo que esté esperando, hasta donde alcance el tiempo del servidor. Devuelve cuántos faltan; no actualiza las pantallas. */
export async function syncAction() {
  return ask(staff, async () => {
    const { error } = await syncDocuments(), { count, rejected } = await pendingSummary()
    return { error, count, rejected }
  })
}

const statusOf = async (documentId: number) => documentStatusLabels[(await getDocument(documentId))!.document.status]

/** Manda uno ahora, o pregunta en qué quedó. Devuelve el estado, para contarlo. */
export async function syncDocumentAction(documentId: number) {
  return run(staff, async () => {
    const { error } = await syncDocuments({ documentId: id.parse(documentId), force: true })
    if (error) throw new AppError(error)
    return statusOf(documentId)
  })
}
/** Vuelve a mandar uno rechazado con los datos de ahora */
export async function retryDocumentAction(documentId: number) {
  return run(staff, async (user) => { await retryRejected(user, id.parse(documentId)); return statusOf(documentId) })
}
/** Deja sin efecto uno que la DNIT nunca aprobó */
export async function annulDocumentAction(documentId: number, values: Values) {
  return run(staff, async (user) => { await annulDocument(user, { documentId: id.parse(documentId), reason: requiredReason(values.reason) }); return null })
}
/** Cancela uno aprobado, también ante la DNIT */
export async function cancelDocumentAction(documentId: number, values: Values) {
  return run(staff, async (user) => { await cancelDocument(user, { documentId: id.parse(documentId), reason: requiredReason(values.reason) }); return null })
}
export async function nominateAction(documentId: number, values: Values) {
  return run(staff, async (user) => {
    const input = z.object({ documentType: z.coerce.number().int(), documentNumber: text(3, 20), name: text(4, 250) }).parse(values)
    await nominateInvoice(user, { documentId: id.parse(documentId), type: input.documentType, number: input.documentNumber, name: input.name, reason: requiredReason(values.reason) })
    return null
  })
}

/** Lo que se escribió para devolver de cada línea; vacío o cero, nada */
const returned = (values: Values) => rowsOf(values, "devolver").map(({ key, value }) => ({ lineId: picked.parse(key), amount: number(money).parse(value) })).filter((line) => line.amount > 0)

export async function creditNoteAction(documentId: number, values: Values, save: SaveContext) {
  return run(staff, async (user) => {
    const { requestId } = context.parse(save), noteId = await createCreditNote(user, { requestId, documentId: id.parse(documentId), reason: picked.parse(values.reason), lines: returned(values) })
    after(() => syncDocuments({ documentId: noteId }))
    return noteId
  })
}
export async function debitNoteAction(documentId: number, values: Values, save: SaveContext) {
  return run(staff, async (user) => {
    const { requestId, confirmed } = context.parse(save), { description, amount, erssan, reason, dueOn } = z.object({ description: text(3, 200), amount: number(money), erssan: checkbox, reason: picked, dueOn: day }).parse(values)
    const noteId = await createDebitNote(user, { requestId, documentId: id.parse(documentId), reason, lines: [{ description, amount, erssan }], dueOn }, confirmed)
    after(() => syncDocuments({ documentId: noteId }))
    return noteId
  })
}
