import { and, asc, count, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { auditLog, connections, customers, documentLines, documents, fees, periods, receivables, users, voidedRanges, zones } from "@/lib/db/schema"
import { localDate } from "@/lib/domain/dates"
import { NOTHING_DUE } from "@/lib/domain/draft"
import { numberOf } from "@/lib/domain/fiscal"
import { CREDIT_NOTE, creditReasons, DEBIT_NOTE, debitReasons, documentStatusLabels, documentTitle, documentTypeLabels, documentTypes, stageLabels, voidStatuses, type BillStage, type DocumentStatus, type LineKind } from "@/lib/domain/labels"
import { percentOf } from "@/lib/domain/money"
import { periodName, shortPeriod } from "@/lib/domain/periods"
import { toHand } from "@/lib/domain/print"
import { reportsOf, yearTo, type Column, type ReportParams } from "@/lib/domain/report"
import { previewBills } from "@/lib/services/billing"
import { monthBills } from "@/lib/services/document-queries"
import { billedByMonth, collectedByMonth, documentMonth, isValid, sign } from "@/lib/services/reports"
import { billsOf, documentColumns, documentHref, issuedBetween, issuedIn, partColumns, type Issued } from "./issued"
import { accountColumns, accountHref, add, gather, sinceFirst } from "./shared"

const report = reportsOf("facturacion")
const MONTHLY = "Son las facturas del mes y las multas que salieron con ellas. Las notas y las facturas aparte están en «Facturado por concepto» y en el libro de ventas."

type Group = { name: string; rows: Issued[]; whole: number }
const grouped = (label: string): Column<Group>[] => [
  [label, "text", (row) => row.name], ["Facturas", "number", ({ rows }) => rows.length],
  ...partColumns.map(([title, kind, of]): Column<Group> => [title, kind, ({ rows }) => add(rows, (row) => Number(of!(row) ?? 0)) || null]), ["Del total", "percent", ({ rows, whole }) => percentOf(add(rows, (row) => row.total), whole)],
]
const withWhole = (groups: Omit<Group, "whole">[]) => { const whole = add(groups, ({ rows }) => add(rows, (row) => row.total)); return groups.map((group) => ({ ...group, whole })) }

const concepts: Record<Exclude<LineKind, "arancel">, [group: string, name: string]> = {
  minimo: ["Agua", "Consumo mínimo"], plan: ["Agua", "Importe del plan"], excedente: ["Agua", "Excedente"], ajuste: ["Agua", "Ajustes y diferencias de lectura"], mora: ["Mora", "Interés por pago fuera de término"], tasa: ["Tasa ERSSAN", "Para depositar en ERSSAN"],
}
const conceptOrder = ["Agua", "Servicios", "Multas", "Mora", "Tasa ERSSAN", "Redondeo"], waterOrder = Object.values(concepts).map(([, name]) => name)
/** Lo facturado entre dos fechas, juntado por lo que se cobró */
async function byConcept(range: ReportParams["range"]) {
  const db = getDb(), isIn = and(isValid, issuedIn(range)), signed = (column: typeof documentLines.total) => sql<number>`sum(${sign} * ${column})`.mapWith(Number)
  const lines = await db.select({ kind: documentLines.kind, fine: documentLines.fine, fee: fees.name, count: count(), amount: signed(documentLines.total), vat: signed(documentLines.vat) }).from(documentLines).innerJoin(documents, eq(documents.id, documentLines.documentId)).leftJoin(fees, eq(fees.id, documentLines.feeId)).where(isIn).groupBy(documentLines.kind, documentLines.fine, fees.name)
  const [rounded] = await db.select({ count: sql<number>`count(*) filter (where ${documents.rounding} > 0)`.mapWith(Number), amount: sql<number>`coalesce(-sum(${sign} * ${documents.rounding}), 0)`.mapWith(Number) }).from(documents).where(isIn)
  const rows = lines.map(({ kind, fine, fee, ...row }) => { const [group, name] = kind === "arancel" ? [fine ? "Multas" : "Servicios", fee ?? "Otros"] : concepts[kind]; return { group, name, ...row } })
  return [...rows, ...(rounded.count ? [{ group: "Redondeo", name: "A favor del socio (SEDECO)", vat: 0, ...rounded }] : [])]
    .sort((a, b) => conceptOrder.indexOf(a.group) - conceptOrder.indexOf(b.group) || waterOrder.indexOf(a.name) - waterOrder.indexOf(b.name) || a.name.localeCompare(b.name, "es"))
}

/** Los aranceles, o las multas, de lo emitido entre dos fechas. `owed`: lo que falta cobrar de cada renglón. */
async function feeLines(range: ReportParams["range"], fine: boolean) {
  const rows = await getDb().select({
    id: documents.id, own: { establishment: documents.establishment, point: documents.point, number: documents.number }, connectionId: connections.id, number: connections.number, customer: documents.customerName, zone: zones.name, issuedAt: documents.issuedAt,
    name: sql<string>`coalesce(${fees.name}, ${documentLines.description})`, quantity: documentLines.quantity, amount: sql<number>`${sign} * ${documentLines.total}`.mapWith(Number), left: sql<number>`coalesce(${receivables.total} - ${receivables.paid}, 0)`.mapWith(Number),
  }).from(documentLines).innerJoin(documents, eq(documents.id, documentLines.documentId)).innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(zones, eq(zones.id, connections.zoneId)).leftJoin(fees, eq(fees.id, documentLines.feeId)).leftJoin(receivables, and(eq(receivables.documentId, documents.id), isNull(receivables.voidedAt)))
    .where(and(isValid, issuedIn(range), eq(documentLines.kind, "arancel"), eq(documentLines.fine, fine))).orderBy(asc(documents.issuedAt), asc(documents.id), asc(documentLines.id))
  const left = new Map(rows.map((row) => [row.id, row.left]))
  return rows.map((row) => { const owed = Math.max(0, Math.min(left.get(row.id)!, row.amount)); left.set(row.id, left.get(row.id)! - owed); return { ...row, owed } })
}

/** Los que quedaron sin efecto entre dos fechas: cancelados, o informados como números no utilizados */
const voidedIn = ({ from, to }: ReportParams["range"]) => {
  const at = sql<Date>`coalesce(${auditLog.createdAt}, ${voidedRanges.createdAt})`.mapWith(documents.issuedAt)
  return getDb().select({
    id: documents.id, documentType: documents.documentType, own: { establishment: documents.establishment, point: documents.point, number: documents.number }, number: connections.number, customer: documents.customerName, zone: zones.name, issuedAt: documents.issuedAt, total: documents.total,
    voidedAt: at, reason: sql<string | null>`coalesce(${auditLog.detail} ->> 'reason', ${voidedRanges.reason})`, user: users.name,
  }).from(documents).innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(zones, eq(zones.id, connections.zoneId))
    .leftJoin(auditLog, and(eq(auditLog.action, "factura.cancelacion"), sql`(${auditLog.detail} ->> 'documentId')::int = ${documents.id}`))
    .leftJoin(voidedRanges, and(eq(voidedRanges.documentType, documents.documentType), eq(voidedRanges.timbrado, documents.timbrado), eq(voidedRanges.establishment, documents.establishment), eq(voidedRanges.point, documents.point), sql`${documents.number} between ${voidedRanges.firstNumber} and ${voidedRanges.lastNumber}`))
    .leftJoin(users, sql`${users.id} = coalesce(${auditLog.userId}, ${voidedRanges.userId})`)
    .where(and(inArray(documents.status, voidStatuses), gte(at, from), lt(at, to))).orderBy(asc(at), asc(documents.id))
}

export const billing = [
  report({
    key: "facturas-del-periodo", title: "Facturas del mes", detail: "Todas las de un mes, con lo que lleva cada una: agua, servicios, multas, mora, tasa y redondeo", filters: ["periodo", "zona"], wide: true,
    rows: ({ period, zoneId }: ReportParams) => billsOf(period, zoneId), href: documentHref,
    columns: [["Factura", "code", (row) => numberOf(row.own)], ...accountColumns, ["Clase", "text", (row) => (row.withPeriod ? "Multa" : stageLabels[row.stage])], ["Vence", "day", (row) => row.dueOn], ["Consumo m³", "number", (row) => row.m3], ...partColumns], note: MONTHLY,
  }),
  report({ key: "facturado-por-zona", title: "Facturado por zona", detail: "Cuánto se facturó en cada zona en un mes, y de qué", filters: ["periodo"], wide: true, rows: async ({ period }: ReportParams) => withWhole(gather(await billsOf(period), (row) => row.zone)), columns: grouped("Zona"), note: MONTHLY }),
  report({
    key: "facturado-por-plan", title: "Facturado por plan", detail: "Cuánto pagaron en un mes quienes tienen cada plan", filters: ["periodo"], wide: true,
    rows: async ({ period }: ReportParams) => {
      const rows = await billsOf(period), plans = new Map(rows.filter((row) => row.plan).map((row) => [row.connectionId, row.plan!]))
      return withWhole(gather(rows, (row) => plans.get(row.connectionId) ?? "Sin la factura del mes"))
    },
    columns: grouped("Plan"), note: `Es el plan con el que salió cada factura. ${MONTHLY}`,
  }),
  report({
    key: "facturas-por-clase", title: "Facturas por clase", detail: "Cuántas salieron normales, cuántas con último aviso, cuántas de desconexión y cuántas multas", filters: ["periodo"],
    rows: async ({ period }: ReportParams) => {
      const rows = await billsOf(period), monthly = rows.filter((row) => !row.withPeriod)
      return rows.length ? [...(Object.keys(stageLabels) as BillStage[]).map((stage) => ({ name: stageLabels[stage], rows: monthly.filter((row) => row.stage === stage) })), { name: "Multas por falta de pago", rows: rows.filter((row) => row.withPeriod) }] : []
    },
    columns: [["Clase", "text", (row) => row.name], ["Facturas", "number", ({ rows }) => rows.length], ["Total", "number", ({ rows }) => add(rows, (row) => row.total)]],
  }),
  report({
    key: "facturado-por-concepto", title: "Facturado por concepto", detail: "Todo lo emitido entre dos fechas, separado por lo que se cobró: agua, cada servicio, cada multa, mora y tasa", filters: ["rango"], rows: ({ range }: ReportParams) => byConcept(range),
    columns: [["Qué es", "text", (row) => row.group], ["Concepto", "text", (row) => row.name], ["Renglones", "number", (row) => row.count, false], ["IVA incluido", "number", (row) => row.vat], ["Importe", "number", (row) => row.amount]],
    note: "Las notas de crédito restan y lo anulado no cuenta: el total es el del libro de ventas de esas fechas.",
  }),
  report({
    key: "sin-emitir", title: "Facturas sin emitir", detail: "A quiénes les falta la factura de un mes, cuánto saldría y qué falta para poder emitirla", filters: ["periodo", "zona"], start: "open",
    rows: async ({ period, zoneId }: ReportParams) => ((await getDb().$count(periods, eq(periods.period, period))) ? (await previewBills({ period, zoneId })).rows.filter((row) => row.skip !== NOTHING_DUE) : []), href: accountHref,
    columns: [...accountColumns, ["Plan", "text", (row) => row.plan], ["Consumo m³", "number", (row) => row.reading?.m3], ["Factura", "number", (row) => row.total || null], ["Multa", "number", (row) => row.fine || null], ["Total", "number", (row) => row.total + row.fine || null], ["Estado", "text", (row) => row.skip ?? "Se puede emitir"]],
    note: "Es lo que saldría si se emitiera hoy: la mora corre todos los días. A quien no tiene nada que pagar, como una conexión cortada sin cargo, no se le emite.",
  }),
  report({
    key: "notas", title: "Notas de crédito y débito", detail: "Las emitidas entre dos fechas: qué factura corrigen, por qué y por cuánto", filters: ["rango"], wide: true,
    rows: ({ range }: ReportParams) => issuedBetween(range, inArray(documents.documentType, [CREDIT_NOTE, DEBIT_NOTE])), href: documentHref,
    columns: [
      ...documentColumns, ["Fecha", "day", (row) => localDate(row.issuedAt)], ["Nota", "text", (row) => documentTitle(row.documentType)], ["Factura", "code", (row) => row.related && numberOf(row.related)],
      ["Motivo", "text", (row) => (row.documentType === CREDIT_NOTE ? creditReasons : debitReasons)[row.reason!]], ["Importe", "number", (row) => row.total],
    ],
  }),
  report({
    key: "anulados", title: "Comprobantes anulados", detail: "Los que quedaron sin efecto entre dos fechas, quién los anuló y por qué", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => voidedIn(range), href: documentHref,
    columns: [...documentColumns, ["Emitido", "day", (row) => localDate(row.issuedAt)], ["Tipo", "text", (row) => documentTitle(row.documentType)], ["Anulado", "day", (row) => localDate(row.voidedAt)], ["Motivo", "text", (row) => row.reason], ["Usuario", "text", (row) => row.user], ["Importe", "number", (row) => row.total]],
  }),
  report({
    key: "facturado-al-estado", title: "Facturado al Estado", detail: "Lo emitido a entidades del Estado entre dos fechas, con su código de contratación", filters: ["rango"], wide: true,
    rows: ({ range }: ReportParams) => issuedBetween(range, sql`jsonb_exists(${documents.detail}, 'procurement')`), href: documentHref,
    columns: [...documentColumns, ["Fecha", "day", (row) => localDate(row.issuedAt)], ["Tipo", "text", (row) => documentTitle(row.documentType)], ["RUC", "code", (row) => row.ruc], ["Contratación", "code", (row) => row.contract ?? "Sin cargar"], ["Importe", "number", (row) => row.total]],
  }),
  report({
    key: "aranceles-facturados", title: "Servicios facturados", detail: "Conexiones, reconexiones, medidores y lo demás que se cobró aparte del agua entre dos fechas", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => feeLines(range, false), href: documentHref,
    columns: [...documentColumns, ["Fecha", "day", (row) => localDate(row.issuedAt)], ["Servicio", "text", (row) => row.name], ["Cantidad", "number", (row) => row.quantity], ["Importe", "number", (row) => row.amount]],
  }),
  report({
    key: "multas", title: "Multas facturadas", detail: "Las que salieron entre dos fechas, por falta de pago o por otra causa, y cuánto falta cobrar", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => feeLines(range, true), href: documentHref,
    columns: [...documentColumns, ["Fecha", "day", (row) => localDate(row.issuedAt)], ["Multa", "text", (row) => row.name], ["Importe", "number", (row) => row.amount], ["Falta cobrar", "number", (row) => row.owed || null]],
  }),
  report({
    key: "planilla-de-reparto", title: "Planilla para repartir facturas", detail: "Casa por casa, en el orden en que salen impresas, con lugar para la firma de quien la recibe", filters: ["periodo", "zona"], wide: true,
    rows: async ({ period, zoneId }: ReportParams) => {
      const hand = new Set(toHand((await monthBills(period)).bills, { zoneId }).map((bill) => bill.id)), rows = (await billsOf(period, zoneId)).filter((row) => hand.has(row.id))
      return [...Map.groupBy(rows, (row) => row.connectionId).values()].map((rows) => ({ ...rows[0], rows }))
    },
    href: accountHref,
    columns: [
      ...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Clase", "text", (row) => stageLabels[row.stage]], ["Facturas", "number", ({ rows }) => rows.length], ["Importe", "number", ({ rows }) => add(rows, (row) => row.total)],
      ["Recibió (firma)", "blank"], ["Fecha", "blank"],
    ],
    note: "No están las cuentas cortadas, suspendidas ni de baja, igual que en la impresión de todas las facturas.",
  }),
  report({
    key: "facturado-y-cobrado", title: "Facturado y cobrado por mes", detail: "Cuánto se facturó y cuánto entró en cada uno de doce meses", filters: ["doce"],
    rows: async ({ month }: ReportParams) => {
      const months = yearTo(month), [billed, collected] = await Promise.all([billedByMonth(months), collectedByMonth(months)]), amountOf = (rows: { period: string; amount: number }[], at: string) => rows.find((row) => row.period === at)?.amount ?? 0
      return sinceFirst(months.map((at) => ({ at, billed: amountOf(billed, at), collected: amountOf(collected, at) })), (row) => row.billed || row.collected)
    },
    columns: [["Mes", "text", (row) => periodName(row.at)], ["Facturado", "number", (row) => row.billed], ["Cobrado", "number", (row) => row.collected], ["Diferencia", "number", (row) => row.billed - row.collected]],
    note: "Lo cobrado es lo que entró ese mes, sea de la factura que sea. Una factura cuenta en el mes que factura, y lo demás en el de su emisión.",
  }),
  report({
    key: "facturado-por-cuenta", title: "Facturado a cada cuenta en el año", detail: "Mes por mes, lo que se le facturó a cada conexión en doce meses", filters: ["doce", "zona"], wide: true,
    rows: async ({ month, zoneId }: ReportParams) => {
      const rows = await getDb().select({ connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, at: documentMonth.as("month"), amount: sql<number>`sum(${sign} * ${documents.total})`.mapWith(Number) })
        .from(documents).innerJoin(connections, eq(connections.id, documents.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId))
        .where(and(isValid, inArray(documentMonth, yearTo(month)), zoneId ? eq(connections.zoneId, zoneId) : undefined)).groupBy(connections.id, customers.id, zones.id, documentMonth).orderBy(asc(zones.name), asc(connections.number))
      return [...Map.groupBy(rows, (row) => row.connectionId).values()].map((rows) => ({ ...rows[0], rows }))
    },
    href: accountHref,
    columns: ({ month }) => [...accountColumns, ...yearTo(month).map((at): Column<{ rows: { at: string; amount: number }[] }> => [shortPeriod(at), "number", ({ rows }) => rows.find((row) => row.at === at)?.amount]), ["Total", "number", ({ rows }) => add(rows, (row) => row.amount)]],
  }),
  report({
    key: "comprobantes-dnit", title: "Comprobantes ante la DNIT", detail: "Cuántos se emitieron de cada tipo entre dos fechas y cómo están: enviados, aprobados o rechazados", filters: ["rango"], wide: true,
    rows: async ({ range }: ReportParams) => {
      const found = await getDb().select({ type: documents.documentType, status: documents.status, count: count() }).from(documents).where(issuedIn(range)).groupBy(documents.documentType, documents.status)
      return documentTypes.map((type) => ({ type, found: found.filter((row) => row.type === type) })).filter((row) => row.found.length)
    },
    columns: [
      ["Comprobante", "text", (row) => documentTypeLabels[row.type]], ...(Object.keys(documentStatusLabels) as DocumentStatus[]).map((status): Column<{ found: { status: DocumentStatus; count: number }[] }> => [documentStatusLabels[status], "number", ({ found }) => found.find((row) => row.status === status)?.count ?? 0]),
      ["Total", "number", ({ found }) => add(found, (row) => row.count)],
    ],
  }),
]
