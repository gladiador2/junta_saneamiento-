import { randomUUID } from "node:crypto"
import { and, asc, desc, eq } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { documents, fees, receivables } from "@/lib/db/schema"
import { INVOICE, type PaymentMethod } from "@/lib/domain/labels"
import { issueBills, issueSeparate } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { getDocument } from "@/lib/services/document-queries"
import { createCreditNote, createDebitNote } from "@/lib/services/notes"
import { registerPayment } from "@/lib/services/payments"
import { admin, at, connect, open, read } from "./helpers"

/** Lo último que se emitió a una conexión, de un tipo */
export const lastOf = async (connectionId: number, type = INVOICE) => (await getDb().select().from(documents).where(and(eq(documents.connectionId, connectionId), eq(documents.documentType, type))).orderBy(desc(documents.id)).limit(1))[0]
export const detailOf = async (documentId: number) => (await getDocument(documentId))!
export const pay = (connectionId: number, amount: number, on: string, method: PaymentMethod = "efectivo") => registerPayment(admin, { requestId: randomUUID(), connectionId, amount, method, reference: "", paidAt: at(on) })

/** Emite la factura de un período y devuelve su id */
export async function bill(connectionId: number, period: string, on: string, dueOn = "2027-06-30") {
  const { issued, skipped } = await issueBills(admin, { period, connectionIds: [connectionId], dueOn, issuedAt: at(on) }, true)
  if (!issued) throw new Error(skipped[0]?.reason)
  return (await lastOf(connectionId)).id
}

/** La factura del ejemplo del diseño: 41.262, con 30.600 de saldo anterior. */
export async function exampleBill(document: [number, string] = [1, "1234567"]) {
  const connectionId = await connect({ name: "Ana Benítez", document, meter: "M-77" })
  await open("2026-12")
  await read(connectionId, 10)
  const first = await bill(connectionId, "2026-12", "2026-12-31", "2027-01-15")
  await open("2027-01")
  await read(connectionId, 29)
  return { connectionId, first, id: await bill(connectionId, "2027-01", "2027-02-14", "2027-03-01") }
}

const unpaidFee = { name: "Multa por falta de pago", amount: 5_000, tax: "regimen" as const, erssan: false, billing: "aparte" as const, fine: true, moment: "mora" as const, active: true }
/** Pone en uso la multa por falta de pago de los ejemplos: 5.000 por cada factura vencida */
export const useFine = (values: Partial<typeof unpaidFee> & { id?: number } = {}, confirmed = true) => saveFee(admin, { ...unpaidFee, ...values }, confirmed)
export const finesOf = (connectionId: number) => getDb().select({ id: documents.id, withPeriod: documents.withPeriod, dueOn: documents.dueOn, total: documents.total, purpose: documents.purpose }).from(documents).innerJoin(receivables, eq(receivables.documentId, documents.id)).where(and(eq(documents.connectionId, connectionId), eq(receivables.kind, "multa"))).orderBy(asc(documents.id))

type Separate = { amount?: number; quantity?: number; cash?: { method: PaymentMethod; reference: string } | null; note?: string; dueOn?: string }
/** Una factura aparte: la forma más corta de tener un comprobante, sin períodos ni lecturas. */
export async function separate(connectionId: number, { amount = 50_000, quantity = 1, cash = null, note, dueOn = "2027-06-30" }: Separate = {}) {
  const [found] = await getDb().select({ id: fees.id }).from(fees).where(eq(fees.name, "Visita técnica"))
  const feeId = found?.id ?? await saveFee(admin, { name: "Visita técnica", amount: 50_000, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: null, active: true }, true)
  return issueSeparate(admin, { requestId: randomUUID(), connectionId, lines: [{ feeId, quantity, amount, note }], cash, dueOn: cash ? null : dueOn })
}

export const creditOf = async (documentId: number, amount = 10_000, reason = 1) => createCreditNote(admin, { requestId: randomUUID(), documentId, reason, lines: [{ lineId: (await detailOf(documentId)).lines[0].id, amount }] })
export const debitOf = (documentId: number, amount = 20_000, reason = 7) => createDebitNote(admin, { requestId: randomUUID(), documentId, reason, lines: [{ description: "Gastos de gestión", amount, erssan: false }], dueOn: "2027-06-30" })
