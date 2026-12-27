import { and, asc, desc, eq, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, receivables, zones } from "@/lib/db/schema"
import { daysBetween } from "@/lib/domain/dates"
import { connectionLabels, counted } from "@/lib/domain/labels"
import { percentOf } from "@/lib/domain/money"
import { debtName } from "@/lib/domain/receivable"
import { reportsOf, type Column, type ReportParams } from "@/lib/domain/report"
import { isOwed, lateOf, oldestFirst, overdueCount, overdueSum, owed } from "@/lib/services/receivables"
import { aging, type Aging } from "@/lib/services/reports"
import { getSettings } from "@/lib/services/settings"
import { accountColumns, accountHref, accountsIn, add, gather, TOP } from "./shared"

const report = reportsOf("deuda")
const TODAY = "Es la deuda de hoy, sin el interés que todavía no se facturó."

type Bucket = Exclude<keyof Aging["totals"], "total">
const buckets: [Bucket, string][] = [["current", "Sin vencer"], ["days30", "Hasta 30 días"], ["days60", "31 a 60"], ["days90", "61 a 90"], ["older", "Más de 90"]]
type Late = { rows: Aging["rows"] }
const bucketColumns: Column<Late>[] = [...buckets.map(([key, title]): Column<Late> => [title, "number", ({ rows }) => add(rows, (row) => row[key]) || null]), ["Total", "number", ({ rows }) => add(rows, (row) => row.total)]]

/** Cada cuenta que debe algo: cuántas facturas del servicio tiene vencidas, cuánto venció y cuánto debe en total */
const debtors = ({ today, zoneId }: ReportParams) => getDb().select({
  connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, status: connections.status, phone: customers.phone, invoices: overdueCount(today), overdue: overdueSum(today), owed: sql<number>`sum(${owed})`.mapWith(Number),
}).from(receivables).innerJoin(connections, eq(connections.id, receivables.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId))
  .where(and(isOwed, zoneId ? eq(connections.zoneId, zoneId) : undefined)).groupBy(connections.id, customers.id, zones.id).orderBy(desc(sql`sum(${owed})`), asc(connections.number))

export const debt = [
  report({
    key: "deuda-por-antiguedad", title: "Deuda por antigüedad", detail: "Lo que debe cada cuenta, según hace cuánto venció", filters: ["zona"], wide: true,
    rows: async ({ today, zoneId }: ReportParams) => (await aging(today, zoneId)).rows.map((row) => ({ ...row, rows: [row] })), href: accountHref, columns: [...accountColumns, ...bucketColumns], note: TODAY,
  }),
  report({
    key: "deuda-por-zona", title: "Deuda por zona", detail: "Cuánto se debe en cada zona, según hace cuánto venció", wide: true,
    rows: async ({ today }: ReportParams) => { const { rows, totals } = await aging(today); return gather(rows, (row) => row.zone).map((group) => ({ ...group, whole: totals.total })) },
    columns: [["Zona", "text", (row) => row.name], ["Cuentas", "number", ({ rows }) => rows.length], ...bucketColumns, ["Del total", "percent", ({ rows, whole }) => percentOf(add(rows, (row) => row.total), whole)]], note: TODAY,
  }),
  report({
    key: "mayores-deudores", title: "Mayores deudores", detail: `Las ${TOP} cuentas que más deben, para saber por dónde empezar a cobrar`, filters: ["zona"], wide: true, rows: async (params: ReportParams) => (await debtors(params)).slice(0, TOP), href: accountHref,
    columns: [...accountColumns, ["Estado", "text", (row) => connectionLabels[row.status]], ["Teléfono", "code", (row) => row.phone], ["Facturas vencidas", "number", (row) => row.invoices, false], ["Vencido", "number", (row) => row.overdue], ["Debe", "number", (row) => row.owed]], note: TODAY,
  }),
  report({
    key: "morosos-por-facturas", title: "Morosos por facturas vencidas", detail: "Cuántas cuentas deben una factura, cuántas dos, cuántas más, y cuánto suman", filters: ["zona"],
    rows: async (params: ReportParams) => [...Map.groupBy((await debtors(params)).filter((row) => row.overdue), (row) => row.invoices)].sort(([a], [b]) => a - b).map(([invoices, rows]) => ({ invoices, rows })),
    columns: [["Deben", "text", ({ invoices }) => (invoices ? counted(invoices, "factura vencida", "facturas vencidas") : "Solo multas u otras deudas")], ["Cuentas", "number", ({ rows }) => rows.length], ["Vencido", "number", ({ rows }) => add(rows, (row) => row.overdue)]],
    note: "Se cuentan las facturas del servicio, que son las que pueden llevar a un corte. En el importe entran también las multas y lo demás que venció.",
  }),
  report({
    key: "facturas-pendientes", title: "Facturas pendientes de pago", detail: "Una por una: cuándo vencieron, cuántos días de atraso llevan y qué interés les corresponde hasta hoy", filters: ["zona"], wide: true,
    rows: async ({ today, zoneId }: ReportParams) => {
      const junta = await getSettings(), rows = await getDb().select({ connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, debt: receivables }).from(receivables)
        .innerJoin(connections, eq(connections.id, receivables.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).where(and(isOwed, zoneId ? eq(connections.zoneId, zoneId) : undefined)).orderBy(asc(zones.name), asc(connections.number), ...oldestFirst)
      return rows.map((row) => ({ ...row, days: daysBetween(row.debt.dueOn, today), late: lateOf(row.debt, junta, today) }))
    },
    href: accountHref,
    columns: [
      ...accountColumns, ["Comprobante", "text", (row) => debtName(row.debt.reference)], ["Vence", "day", (row) => row.debt.dueOn], ["Días de atraso", "number", (row) => (row.days > 0 ? row.days : null), false], ["Importe", "number", (row) => row.debt.total],
      ["Pagado", "number", (row) => row.debt.paid || null], ["Falta pagar", "number", (row) => row.debt.total - row.debt.paid], ["Interés sin facturar", "number", (row) => row.late || null],
    ],
  }),
  report({
    key: "saldos-a-favor", title: "Saldos a favor", detail: "Quiénes pagaron de más: se les descuenta en las próximas facturas", filters: ["zona"], rows: async ({ zoneId }: ReportParams) => (await accountsIn(zoneId)).filter((row) => row.favor), href: accountHref,
    columns: [...accountColumns, ["Estado", "text", (row) => connectionLabels[row.status]], ["A favor", "number", (row) => row.favor]],
  }),
]
