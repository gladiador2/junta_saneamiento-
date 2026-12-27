import { and, asc, desc, eq, gt, gte, like, lt, notInArray, or, sql, sum } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { hasWords, numberIn } from "@/lib/db/search"
import { allocations, connections, customers, documentLines, documents, payments, receivables, users, zones } from "@/lib/db/schema"
import { parseRange } from "@/lib/domain/dates"
import { buyerDocument } from "@/lib/domain/identity"
import { INVOICE, voidStatuses, type BillStage, type DocumentStatus } from "@/lib/domain/labels"
import { monthDays, shiftPeriod } from "@/lib/domain/periods"
import type { MonthBill } from "@/lib/domain/print"
import { nominatedBuyer } from "./documents"
import { creditable } from "./notes"
import { getSettings } from "./settings"

const summary = { id: documents.id, documentType: documents.documentType, status: documents.status, cdc: documents.cdc, establishment: documents.establishment, point: documents.point, number: documents.number, period: documents.period, withPeriod: documents.withPeriod, stage: documents.stage, total: documents.total, issuedAt: documents.issuedAt }

/** Un comprobante con todo lo que hace falta para mostrarlo, imprimirlo o armar su XML; null si no existe. */
export async function getDocument(documentId: number) {
  const db = getDb()
  const [row] = await db.select({ document: documents, connection: { id: connections.id, number: connections.number, status: connections.status }, customer: customers, user: users.name }).from(documents)
    .innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(customers, eq(customers.id, documents.customerId)).leftJoin(users, eq(users.id, documents.userId)).where(eq(documents.id, documentId))
  if (!row) return null
  const { document } = row, invoice = document.documentType === INVOICE
  const month = document.period ?? document.withPeriod
  const [junta, lines, [debt], covered, [cash], [related], notes, left, nominated, [companion]] = await Promise.all([
    getSettings(db),
    db.select().from(documentLines).where(eq(documentLines.documentId, documentId)).orderBy(asc(documentLines.id)),
    db.select().from(receivables).where(eq(receivables.documentId, documentId)),
    // Lo anulado queda en cero
    db.select({ paymentId: payments.id, receipt: payments.receipt, paidAt: payments.paidAt, method: payments.method, amount: sum(allocations.amount).mapWith(Number) }).from(allocations)
      .innerJoin(receivables, eq(receivables.id, allocations.receivableId)).innerJoin(payments, eq(payments.id, allocations.paymentId)).where(eq(receivables.documentId, documentId)).groupBy(payments.id).having(gt(sum(allocations.amount), "0")).orderBy(asc(payments.id)),
    db.select({ method: payments.method, reference: payments.reference }).from(payments).where(eq(payments.documentId, documentId)).limit(1),
    document.relatedDocumentId ? db.select(summary).from(documents).where(eq(documents.id, document.relatedDocumentId)) : [],
    db.select(summary).from(documents).where(eq(documents.relatedDocumentId, documentId)).orderBy(asc(documents.id)),
    invoice ? creditable(db, [documentId]) : null,
    invoice && !buyerDocument(document) ? nominatedBuyer(db, documentId) : null,
    month ? db.select(summary).from(documents).where(and(eq(documents.connectionId, document.connectionId), eq(document.period ? documents.withPeriod : documents.period, month), notInArray(documents.status, voidStatuses))).orderBy(desc(documents.id)).limit(1) : [],
  ])
  return {
    ...row, junta, lines, /** Cómo se pagó una factura al contado */ cash: cash ?? null, debt: debt ?? null, covered,
    /** La factura que corrige una nota, y las notas hechas sobre esta factura */
    related: related ?? null, notes, /** La multa que salió con esta factura del mes, o la factura con la que salió esta multa */ companion: companion ?? null, /** Lo que todavía se puede devolver de cada línea */ creditable: (left?.get(documentId) ?? []).filter((line) => line.left > 0),
    /** El comprador que se informó a la DNIT después de emitirla */
    nominated,
  }
}
export type DocumentDetail = NonNullable<Awaited<ReturnType<typeof getDocument>>>

type Range = ReturnType<typeof parseRange>
export type DocumentFilter = { text?: string; type?: number | null; status?: DocumentStatus | null; stage?: BillStage | null; period?: string | null; range?: Range; connectionId?: number; page?: number }

/** Lo que se escribió en el buscador: un CDC o su final, un número de comprobante o de cuenta, o el nombre del socio. */
function matching(text: string) {
  const digits = text.replace(/\s/g, "")
  if (/^\d{10,44}$/.test(digits)) return like(documents.cdc, `%${digits}%`)
  const [, establishment, point, own] = /^(\d{3})-(\d{3})-(\d{1,7})$/.exec(digits) ?? []
  if (own) return and(eq(documents.establishment, establishment), eq(documents.point, point), eq(documents.number, Number(own)))
  const number = numberIn(text)
  return number ? or(eq(documents.number, number), eq(connections.number, number)) : hasWords(documents.customerName, text)
}

const chosen = ({ text, type, status, stage, period, range, connectionId }: DocumentFilter) => and(
  text?.trim() ? matching(text.trim()) : undefined, type ? eq(documents.documentType, type) : undefined, status ? eq(documents.status, status) : undefined, stage ? eq(documents.stage, stage) : undefined, period ? or(eq(documents.period, period), eq(documents.withPeriod, period)) : undefined,
  range ? and(gte(documents.issuedAt, range.from), lt(documents.issuedAt, range.to)) : undefined, connectionId ? eq(documents.connectionId, connectionId) : undefined,
)

export function listDocuments({ page = 1, ...filter }: DocumentFilter) {
  return paged(getDb().select({ ...summary, connectionId: documents.connectionId, account: connections.number, customer: documents.customerName, dueOn: documents.dueOn, sifenMessage: documents.sifenMessage, approvedAt: documents.approvedAt, sentAt: documents.sentAt, owed: sql<number | null>`case when ${receivables.voidedAt} is null then ${receivables.total} - ${receivables.paid} end`.mapWith((value) => (value === null ? null : Number(value))) })
    .from(documents).innerJoin(connections, eq(connections.id, documents.connectionId)).leftJoin(receivables, eq(receivables.documentId, documents.id))
    .where(chosen(filter)).orderBy(desc(documents.id)).$dynamic(), page)
}
export type DocumentRow = Awaited<ReturnType<typeof listDocuments>>["rows"][number]

/** Todos los que cumplen los filtros, del primero al último: para llevarlos a una planilla */
export const everyDocument = (filter: Omit<DocumentFilter, "page">) => getDb().select({
  ...summary, account: connections.number, customer: documents.customerName, ruc: documents.customerRuc, identity: documents.customerIdentity, dueOn: documents.dueOn, taxed: documents.taxed, vat: documents.vat, exonerated: documents.exonerated, exempt: documents.exempt, rounding: documents.rounding, erssan: documents.erssan,
}).from(documents).innerJoin(connections, eq(connections.id, documents.connectionId)).where(chosen(filter)).orderBy(asc(documents.id))

/** Las facturas de un mes en el orden en que se reparten: por zona y por cuenta, cada multa detrás de la suya. Las que rechazó la DNIT se corrigen primero: acá solo se cuentan. */
export async function monthBills(period: string): Promise<{ bills: MonthBill[]; rejected: number }> {
  const rows = await getDb().select({ id: documents.id, status: documents.status, connectionId: connections.id, own: documents.period, stage: documents.stage, zoneId: zones.id, zone: zones.name, connection: connections.status }).from(documents)
    .innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(zones, eq(zones.id, connections.zoneId))
    .where(and(eq(documents.documentType, INVOICE), or(eq(documents.period, period), eq(documents.withPeriod, period)), notInArray(documents.status, voidStatuses)))
    .orderBy(asc(zones.name), asc(zones.id), asc(connections.number), sql`${documents.withPeriod} nulls first`, asc(documents.id))
  const stages = new Map(rows.filter((row) => row.own).map((row) => [row.connectionId, row.stage])), valid = rows.filter((row) => row.status !== "rechazado")
  return {
    bills: valid.map(({ id, own, connectionId, zoneId, zone, connection }) => ({ id, fine: !own, zoneId, zone, stage: stages.get(connectionId) ?? "normal", active: connection === "activa" })),
    rejected: rows.length - valid.length,
  }
}

/** Cuántos se emitieron en un mes, cuántos de ellos aprobó la DNIT y cuántos fueron el mes anterior */
export async function documentStats(month: string) {
  const db = getDb(), issuedIn = (period: string) => { const { from, to } = monthDays(period), range = parseRange(from, to); return and(gte(documents.issuedAt, range.from), lt(documents.issuedAt, range.to)) }
  const [issued, approved, previous] = await Promise.all([db.$count(documents, issuedIn(month)), db.$count(documents, and(issuedIn(month), eq(documents.status, "aprobado"))), db.$count(documents, issuedIn(shiftPeriod(month, -1)))])
  return { issued, approved, previous }
}
