import { and, asc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { getDb } from "@/lib/db"
import { connections, documentLines, documents, zones } from "@/lib/db/schema"
import type { BillDetail } from "@/lib/domain/bill"
import { numberOf } from "@/lib/domain/fiscal"
import type { Column, ReportParams } from "@/lib/domain/report"
import { isValid, sign } from "@/lib/services/reports"
import { accountColumns } from "./shared"

const related = alias(documents, "related")
const part = (condition: SQL | undefined) => sql<number>`coalesce(sum(${sign} * ${documentLines.total}) filter (where ${condition}), 0)`.mapWith(Number)
const isFee = eq(documentLines.kind, "arancel")

/** La factura de un mes y la multa que salió con ella */
export const billedIn = (period: string) => or(eq(documents.period, period), eq(documents.withPeriod, period))
export const issuedIn = ({ from, to }: ReportParams["range"]) => and(gte(documents.issuedAt, from), lt(documents.issuedAt, to))

/** Comprobantes, con lo que lleva cada uno por concepto. Lo anulado no está, y una nota de crédito resta. El socio es el que dice el comprobante; la zona, la de ahora. */
const found = (condition: SQL | undefined) => getDb().select({
  id: documents.id, documentType: documents.documentType, own: { establishment: documents.establishment, point: documents.point, number: documents.number }, status: documents.status, withPeriod: documents.withPeriod, stage: documents.stage, issuedAt: documents.issuedAt, dueOn: documents.dueOn, reason: documents.reason,
  connectionId: connections.id, number: connections.number, customer: documents.customerName, ruc: documents.customerRuc, zoneId: zones.id, zone: zones.name, address: connections.address, reference: connections.reference, active: sql<boolean>`${connections.status} = 'activa'`,
  plan: sql<string | null>`${documents.detail} -> 'terms' ->> 'plan'`, m3: sql<number | null>`(${documents.detail} -> 'reading' ->> 'm3')::int`, contract: sql<string | null>`${documents.detail} -> 'procurement' ->> 'code'`, notice: sql<BillDetail["notice"] | null>`${documents.detail} -> 'notice'`,
  related: { establishment: related.establishment, point: related.point, number: related.number },
  water: part(inArray(documentLines.kind, ["minimo", "plan", "excedente", "ajuste"])), services: part(and(isFee, eq(documentLines.fine, false))), fines: part(and(isFee, eq(documentLines.fine, true))), late: part(eq(documentLines.kind, "mora")), fee: part(eq(documentLines.kind, "tasa")),
  rounding: sql<number>`${sign} * ${documents.rounding}`.mapWith(Number), total: sql<number>`${sign} * ${documents.total}`.mapWith(Number),
}).from(documents).innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(documentLines, eq(documentLines.documentId, documents.id)).leftJoin(related, eq(related.id, documents.relatedDocumentId))
  .where(and(isValid, condition)).groupBy(documents.id, connections.id, zones.id, related.id).$dynamic()
export type Issued = Awaited<ReturnType<typeof found>>[number]

/** Las facturas de un mes por zona y cuenta, cada multa detrás de la suya */
export const billsOf = (period: string, zoneId: number | null = null) => found(and(billedIn(period), zoneId ? eq(connections.zoneId, zoneId) : undefined)).orderBy(asc(zones.name), asc(connections.number), sql`${documents.withPeriod} nulls first`, asc(documents.id))
/** Lo emitido entre dos fechas, en orden */
export const issuedBetween = (range: ReportParams["range"], condition?: SQL) => found(and(issuedIn(range), condition)).orderBy(asc(documents.issuedAt), asc(documents.id))

export const documentHref = (row: { id: number }) => `/comprobantes/${row.id}`
/** Con qué empieza todo lo que va por comprobante */
export const documentColumns: Column<Pick<Issued, "own" | "number" | "customer" | "zone">>[] = [["Comprobante", "code", (row) => numberOf(row.own)], ...accountColumns]
type Parts = Pick<Issued, "water" | "services" | "fines" | "late" | "fee" | "rounding" | "total">
/** Lo que lleva por concepto. El redondeo resta: así las columnas suman el total. */
export const partColumns: Column<Parts>[] = [
  ["Agua", "number", (row) => row.water || null], ["Servicios", "number", (row) => row.services || null], ["Multas", "number", (row) => row.fines || null], ["Mora", "number", (row) => row.late || null], ["Tasa ERSSAN", "number", (row) => row.fee || null],
  ["Redondeo", "number", (row) => -row.rounding || null], ["Total", "number", (row) => row.total],
]
