import { and, asc, count, countDistinct, eq, gte, inArray, isNotNull, isNull, lt, sql, sum } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, documents, payments, readings, receivables, zones } from "@/lib/db/schema"
import { daysBetween, localDate, type parseRange } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { buyerDocument } from "@/lib/domain/identity"
import { CREDIT_NOTE, voidStatuses } from "@/lib/domain/labels"
import { monthDays, periodsBetween, shiftPeriod } from "@/lib/domain/periods"
import { monthRange } from "./erssan"
import { isOverdue, isOwed, owed } from "./receivables"

type Range = ReturnType<typeof parseRange>
const total = (value: Parameters<typeof sum>[0]) => sql<number>`coalesce(${sum(value)}, 0)`.mapWith(Number)
/** Una nota de crédito resta */
export const sign = sql`case when ${documents.documentType} = ${CREDIT_NOTE} then -1 else 1 end`
export const isValid = sql`${documents.status} not in ${voidStatuses}`

/** Libro de ventas: todo lo emitido, en orden. Lo cancelado figura en cero y una nota de crédito resta. El total es la suma de lo demás menos el redondeo. */
export async function salesBook({ from, to }: Range) {
  const found = await getDb().select({
    id: documents.id, documentType: documents.documentType, establishment: documents.establishment, point: documents.point, number: documents.number, timbrado: documents.timbrado, cdc: documents.cdc, issuedAt: documents.issuedAt, status: documents.status,
    customerName: documents.customerName, customerRuc: documents.customerRuc, customerIdentityType: documents.customerIdentityType, customerIdentity: documents.customerIdentity,
    total: documents.total, rounding: documents.rounding, vat: documents.vat, taxed: documents.taxed, exonerated: documents.exonerated, exempt: documents.exempt,
  }).from(documents).where(and(gte(documents.issuedAt, from), lt(documents.issuedAt, to))).orderBy(asc(documents.issuedAt), asc(documents.id))
  const rows = found.map((row) => {
    const voided = voidStatuses.includes(row.status), sign = voided ? 0 : row.documentType === CREDIT_NOTE ? -1 : 1
    // Sin esto, un importe en cero de una nota de crédito sería -0
    const value = (amount: number) => sign * amount || 0
    return {
      documentId: row.id, documentType: row.documentType, number: numberOf(row), timbrado: row.timbrado, cdc: row.cdc, day: localDate(row.issuedAt), status: row.status, voided, customer: row.customerName, document: buyerDocument(row)?.join(" ") ?? "Sin documento",
      total: value(row.total), rounding: value(row.rounding), taxed: value(row.taxed), base: value(row.taxed - row.vat), vat: value(row.vat), exonerated: value(row.exonerated), exempt: value(row.exempt),
    }
  })
  const add = (key: "total" | "rounding" | "taxed" | "base" | "vat" | "exonerated" | "exempt") => rows.reduce((sum, row) => sum + row[key], 0)
  return { rows, totals: { total: add("total"), rounding: add("rounding"), taxed: add("taxed"), base: add("base"), vat: add("vat"), exonerated: add("exonerated"), exempt: add("exempt") } }
}
export type SalesBook = Awaited<ReturnType<typeof salesBook>>

const buckets = { current: 0, days30: 0, days60: 0, days90: 0, older: 0, total: 0 }
/** Cuánto debe cada cuenta según hace cuánto venció: sin vencer, hasta 30 días, hasta 60, hasta 90 y más */
export async function aging(day = localDate(new Date()), zoneId: number | null = null) {
  const debts = await getDb().select({ connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, dueOn: receivables.dueOn, owed })
    .from(receivables).innerJoin(connections, eq(connections.id, receivables.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).where(and(isOwed, zoneId ? eq(connections.zoneId, zoneId) : undefined)).orderBy(asc(connections.number))
  const rows = new Map<number, typeof buckets & { connectionId: number; number: number; customer: string; zone: string }>(), totals = { ...buckets }
  for (const { dueOn, owed, ...account } of debts) {
    const late = daysBetween(dueOn, day), key = late <= 0 ? "current" : late <= 30 ? "days30" : late <= 60 ? "days60" : late <= 90 ? "days90" : "older"
    const row = rows.get(account.connectionId) ?? { ...account, ...buckets }
    rows.set(account.connectionId, row)
    for (const item of [row, totals]) { item[key] += owed; item.total += owed }
  }
  return { rows: [...rows.values()], totals }
}
export type Aging = Awaited<ReturnType<typeof aging>>

const MONTHS_SHOWN = 6
/** El mes al que pertenece un comprobante: el que factura, el de la factura con la que salió o, si no, el de su emisión */
export const documentMonth = sql<string>`coalesce(${documents.period}, ${documents.withPeriod}, to_char(${documents.issuedAt} at time zone 'Etc/GMT+3', 'YYYY-MM'))`
const paidMonth = sql<string>`to_char(${payments.paidAt} at time zone 'Etc/GMT+3', 'YYYY-MM')`

/** Lo facturado en cada mes. Los que no tienen nada, no están. */
export const billedByMonth = (months: string[]) => getDb().select({ period: documentMonth.as("month"), amount: total(sql`${sign} * ${documents.total}`), documents: count() }).from(documents).where(and(isValid, inArray(documentMonth, months))).groupBy(documentMonth)
/** Lo cobrado en cada uno, y cuánto de eso hasta un día del mes */
export const collectedByMonth = (months: string[], upTo = "31") => getDb().select({ period: paidMonth.as("month"), amount: total(payments.amount), sameDays: sql<number>`coalesce(sum(${payments.amount}) filter (where to_char(${payments.paidAt} at time zone 'Etc/GMT+3', 'DD') <= ${upTo}), 0)`.mapWith(Number) }).from(payments)
  .where(and(isNotNull(payments.receipt), isNull(payments.voidedAt), gte(payments.paidAt, monthRange(months[0]).from), lt(payments.paidAt, monthRange(months.at(-1)!).to))).groupBy(paidMonth)

/** Lo que muestra el resumen: lo leído y facturado de un período y lo cobrado en un mes, que suele ser el siguiente. El mes en curso se compara con los mismos días del anterior. */
export async function dashboard(period: string, month = period, today = localDate(new Date())) {
  const db = getDb(), last = month > period ? month : period, months = periodsBetween(shiftPeriod(last, 1 - MONTHS_SHOWN), last), previous = shiftPeriod(period, -1), monthBefore = shiftPeriod(month, -1)
  const isLate = isOverdue(today), upTo = today.slice(0, 7) === month && today < monthDays(month).to ? today.slice(8) : "31"
  const [billed, collected, water, [owing], [bills], states] = await Promise.all([
    billedByMonth(months), collectedByMonth(months, upTo),
    db.select({ period: readings.period, m3: total(sql`coalesce(${readings.realM3}, ${readings.m3})`) }).from(readings).where(inArray(readings.period, [previous, period])).groupBy(readings.period),
    db.select({ amount: total(owed), connections: countDistinct(receivables.connectionId) }).from(receivables).where(and(isOwed, isLate)),
    db.select({
      count: count(), total: total(receivables.total), paid: total(receivables.paid),
      late: sql<number>`coalesce(sum(${owed}) filter (where ${isLate}), 0)`.mapWith(Number), pending: sql<number>`coalesce(sum(${owed}) filter (where not ${isLate}), 0)`.mapWith(Number),
    }).from(receivables).innerJoin(documents, eq(documents.id, receivables.documentId)).where(and(eq(documents.period, period), isNull(receivables.voidedAt))),
    db.select({ status: connections.status, count: count() }).from(connections).groupBy(connections.status),
  ])
  const billedIn = (at: string) => billed.find((row) => row.period === at), collectedIn = (at: string) => collected.find((row) => row.period === at)?.amount ?? 0
  // Los meses que siguen al último facturado todavía no se emitieron, que no es lo mismo que facturar cero
  const lastBilled = months.findLast((at) => billedIn(at)) ?? ""
  const waterIn = (at: string) => water.find((row) => row.period === at)?.m3 ?? 0, withStatus = (status: string) => states.find((row) => row.status === status)?.count ?? 0
  return {
    billed: { amount: billedIn(period)?.amount ?? 0, previous: billedIn(previous)?.amount ?? 0, documents: billedIn(period)?.documents ?? 0 },
    collected: { amount: collectedIn(month), previous: collected.find((row) => row.period === monthBefore)?.sameDays ?? 0 },
    overdue: owing, water: { m3: waterIn(period), previous: waterIn(previous) }, period: bills,
    connections: { active: withStatus("activa"), cut: withStatus("cortada"), requested: withStatus("solicitada") },
    months: months.map((at) => ({ period: at, billed: billedIn(at)?.amount ?? (at < lastBilled ? 0 : null), collected: collectedIn(at) })),
  }
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>
