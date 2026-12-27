import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { auditLog, connections, documents, payments, receivables, users, zones } from "@/lib/db/schema"
import { localDate } from "@/lib/domain/dates"
import { paymentLabels } from "@/lib/domain/labels"
import { percentOf } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { reportsOf, yearTo, type Column, type ReportParams } from "@/lib/domain/report"
import { everyPayment } from "@/lib/services/payments"
import { isOverdue, owed } from "@/lib/services/receivables"
import { accountColumns, add, gather } from "./shared"

const report = reportsOf("cobranza")

/** Los que valen, a nombre de quien dice el recibo */
const paymentsIn = async ({ range }: ReportParams) => (await everyPayment(range)).filter((row) => !row.voidedAt).map(({ holder, ...row }) => ({ ...row, customer: holder }))
type Payment = Awaited<ReturnType<typeof paymentsIn>>[number]
type Group = { name: string; rows: Payment[]; whole: number }
const amountOf = (rows: Payment[]) => add(rows, (row) => row.amount), inCash = (rows: Payment[]) => amountOf(rows.filter((row) => row.method === "efectivo"))
const groups = async (params: ReportParams, nameOf: (row: Payment) => string) => { const rows = await paymentsIn(params), whole = amountOf(rows); return gather(rows, nameOf).map((group) => ({ ...group, whole })) }
const split: Column<Group>[] = [["Cobros", "number", ({ rows }) => rows.length], ["En efectivo", "number", ({ rows }) => inCash(rows) || null], ["De otra forma", "number", ({ rows }) => amountOf(rows) - inCash(rows) || null], ["Importe", "number", ({ rows }) => amountOf(rows)]]
const shared: Column<Group>[] = [["Cobros", "number", ({ rows }) => rows.length], ["Importe", "number", ({ rows }) => amountOf(rows)], ["Del total", "percent", ({ rows, whole }) => percentOf(amountOf(rows), whole)]]

/** Los que se anularon entre dos fechas. Quién: el de la anulación del cobro, o el de la factura al contado que se anuló con él. */
const voidedIn = ({ from, to }: ReportParams["range"]) => getDb().selectDistinctOn([payments.id], {
  id: payments.id, receipt: sql<number>`${payments.receipt}`.mapWith(Number), number: connections.number, customer: sql<string>`${payments.detail} ->> 'customer'`, zone: zones.name, paidAt: payments.paidAt, method: payments.method, voidedAt: payments.voidedAt, reason: payments.voidReason, user: users.name, amount: payments.amount,
}).from(payments).innerJoin(connections, eq(connections.id, payments.connectionId)).innerJoin(zones, eq(zones.id, connections.zoneId))
  .leftJoin(auditLog, or(and(eq(auditLog.action, "cobro.anulacion"), sql`(${auditLog.detail} ->> 'receipt')::int = ${payments.receipt}`), and(eq(auditLog.action, "factura.cancelacion"), sql`(${auditLog.detail} ->> 'documentId')::int = ${payments.documentId}`)))
  .leftJoin(users, eq(users.id, auditLog.userId)).where(and(isNotNull(payments.receipt), gte(payments.voidedAt, from), lt(payments.voidedAt, to))).orderBy(asc(payments.id), asc(auditLog.id))

export const collection = [
  report({
    key: "cobros", title: "Cobros", detail: "Todos los recibos de unas fechas: quién pagó, cómo y quién cobró", filters: ["rango"], wide: true, rows: paymentsIn, href: (row) => `/cobros/${row.id}`,
    columns: [
      ["Recibo", "code", (row) => row.receipt], ["Fecha", "time", (row) => row.paidAt], ...accountColumns, ["Forma", "text", (row) => paymentLabels[row.method]], ["Referencia", "code", (row) => row.reference], ["Cobró", "text", (row) => row.user], ["Importe", "number", (row) => row.amount],
    ],
    note: "Los anulados no están: tienen su propio reporte.",
  }),
  report({
    key: "cobros-por-dia", title: "Cobros por día", detail: "Cuánto entró cada día, en efectivo y de otras formas", filters: ["rango"],
    rows: async (params: ReportParams) => (await groups(params, (row) => localDate(row.paidAt))), columns: [["Día", "day", (row) => row.name], ...split],
  }),
  report({
    key: "cobros-por-forma", title: "Cobros por forma de pago", detail: "Cuánto entró en efectivo, por transferencia, con cheque, tarjeta o QR", filters: ["rango"],
    rows: async (params: ReportParams) => (await groups(params, (row) => paymentLabels[row.method])).sort((a, b) => amountOf(b.rows) - amountOf(a.rows)), columns: [["Forma de pago", "text", (row) => row.name], ...shared],
  }),
  report({ key: "cobros-por-cobrador", title: "Cobros por cobrador", detail: "Cuánto cobró cada usuario, para comparar con lo que entregó", filters: ["rango"], rows: (params: ReportParams) => groups(params, (row) => row.user ?? "Sistema"), columns: [["Cobrador", "text", (row) => row.name], ...split] }),
  report({ key: "cobros-por-zona", title: "Cobros por zona", detail: "De qué zonas vino lo que se cobró", filters: ["rango"], rows: (params: ReportParams) => groups(params, (row) => row.zone), columns: [["Zona", "text", (row) => row.name], ...shared] }),
  report({
    key: "cobros-anulados", title: "Cobros anulados", detail: "Los recibos que se anularon entre dos fechas, quién lo hizo y por qué", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => voidedIn(range), href: (row) => `/cobros/${row.id}`,
    columns: [
      ["Recibo", "code", (row) => row.receipt], ...accountColumns, ["Cobrado", "time", (row) => row.paidAt], ["Forma", "text", (row) => paymentLabels[row.method]], ["Anulado", "time", (row) => row.voidedAt], ["Motivo", "text", (row) => row.reason], ["Lo anuló", "text", (row) => row.user], ["Importe", "number", (row) => row.amount],
    ],
  }),
  report({
    key: "efectividad", title: "Efectividad de la cobranza", detail: "De lo que se facturó cada mes, qué parte ya se cobró y qué parte sigue sin pagar", filters: ["doce"],
    rows: async ({ month, today }: ReportParams) => {
      const at = sql<string>`coalesce(${documents.period}, ${documents.withPeriod})`, late = isOverdue(today), months = yearTo(month)
      return getDb().select({
        at: at.as("month"), billed: sql<number>`sum(${receivables.total})`.mapWith(Number), paid: sql<number>`sum(${receivables.paid})`.mapWith(Number),
        overdue: sql<number>`coalesce(sum(${owed}) filter (where ${late}), 0)`.mapWith(Number), pending: sql<number>`coalesce(sum(${owed}) filter (where not ${late}), 0)`.mapWith(Number),
      }).from(receivables).innerJoin(documents, eq(documents.id, receivables.documentId)).where(and(isNull(receivables.voidedAt), inArray(at, months))).groupBy(at).orderBy(asc(at))
    },
    columns: [
      ["Mes", "text", (row) => periodName(row.at)], ["Facturado", "number", (row) => row.billed], ["Cobrado", "number", (row) => row.paid], ["Vencido", "number", (row) => row.overdue || null], ["Sin vencer", "number", (row) => row.pending || null],
      ["Parte cobrada", "percent", (row) => percentOf(row.paid, row.billed), (rows) => percentOf(add(rows, (row) => row.paid), add(rows, (row) => row.billed))],
    ],
    note: "Son las facturas del mes y sus multas, menos lo que se devolvió con notas de crédito. Lo cobrado cuenta aunque se haya pagado meses después.",
  }),
]
