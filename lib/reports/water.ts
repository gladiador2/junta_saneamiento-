import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, documents, plans, readings, zones } from "@/lib/db/schema"
import { averageM3 } from "@/lib/domain/estimates"
import type { EstimateReason } from "@/lib/domain/labels"
import { percentOf } from "@/lib/domain/money"
import { periodName, shiftPeriod, shortPeriod } from "@/lib/domain/periods"
import { reportsOf, yearTo, type Column, type ReportParams } from "@/lib/domain/report"
import { listReadings, realM3 } from "@/lib/services/readings"
import { accountColumns, accountHref, add, everyPage, gather, TOP } from "./shared"

const report = reportsOf("consumo")
const REAL = "Si un mes se estimó y después se pudo leer el medidor, acá va lo que se consumió de verdad, que puede no ser lo que se facturó."
const reasons: Record<EstimateReason, string> = { "sin acceso": "Sin acceso", "medidor averiado": "Medidor averiado" }

/** Las lecturas de unos meses. El plan es el que se facturó; si todavía no se facturó, el de ahora. */
const readingsIn = (months: string[], zoneId: number | null) => getDb().select({
  connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, plan: sql<string>`coalesce(${documents.detail} -> 'terms' ->> 'plan', ${plans.name})`,
  period: readings.period, meterNumber: readings.meterNumber, previous: readings.previous, current: readings.current, carried: readings.carried, m3: realM3, reason: readings.estimateReason, readOn: readings.readOn,
}).from(readings).innerJoin(connections, eq(connections.id, readings.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(documents, eq(documents.id, readings.documentId))
  .where(and(inArray(readings.period, months), zoneId ? eq(connections.zoneId, zoneId) : undefined)).orderBy(asc(zones.name), asc(connections.number), asc(readings.period))
type Reading = Awaited<ReturnType<typeof readingsIn>>[number]
const m3Of = (rows: Reading[]) => add(rows, (row) => row.m3)

/** Cuántos meses seguidos, hasta ese, les viene pasando lo mismo */
async function withRuns(period: string, rows: Reading[], holds: (row: { m3: number; reason: EstimateReason | null }) => boolean) {
  const past = await getDb().select({ connectionId: readings.connectionId, m3: realM3, reason: readings.estimateReason }).from(readings).where(and(inArray(readings.connectionId, rows.map((row) => row.connectionId)), lte(readings.period, period))).orderBy(desc(readings.period))
  const mine = Map.groupBy(past, (row) => row.connectionId)
  return rows.map((row) => { const all = mine.get(row.connectionId)!, end = all.findIndex((one) => !holds(one)); return { ...row, run: end < 0 ? all.length : end } })
}

const grouped = (key: string, title: string, label: string, detail: string, nameOf: (row: Reading) => string) => report({
  key, title, detail, filters: ["periodo"],
  rows: async ({ period }: ReportParams) => { const rows = await readingsIn([period], null), whole = m3Of(rows); return gather(rows, nameOf).map((group) => ({ ...group, whole })) },
  columns: [
    [label, "text", (row) => row.name], ["Conexiones", "number", ({ rows }) => rows.length], ["Consumo m³", "number", ({ rows }) => m3Of(rows)],
    ["Promedio", "number", ({ rows }) => averageM3(rows.map((row) => row.m3)), (groups) => averageM3(groups.flatMap(({ rows }) => rows.map((row) => row.m3)))], ["Del total", "percent", ({ rows, whole }) => percentOf(m3Of(rows), whole)],
  ],
  note: REAL,
})

const steps: [string, number, number][] = [["Sin consumo", 0, 0], ["1 a 5 m³", 1, 5], ["6 a 10 m³", 6, 10], ["11 a 15 m³", 11, 15], ["16 a 20 m³", 16, 20], ["21 a 30 m³", 21, 30], ["31 a 50 m³", 31, 50], ["Más de 50 m³", 51, Infinity]]

export const water = [
  report({
    key: "lecturas", title: "Lecturas del mes", detail: "Lo que marcó cada medidor, lo que se consumió y lo que se tuvo que estimar", filters: ["periodo", "zona"], wide: true,
    rows: ({ period, zoneId }: ReportParams) => readingsIn([period], zoneId), href: accountHref,
    columns: [
      ...accountColumns, ["Medidor", "code", (row) => row.meterNumber], ["Anterior", "number", (row) => row.previous, false], ["Actual", "number", (row) => row.current, false], ["Del medidor anterior", "number", (row) => row.carried || null, false],
      ["Consumo m³", "number", (row) => row.m3], ["Leída el", "day", (row) => row.readOn], ["Observación", "text", (row) => row.reason && `Estimada: ${row.reason}`],
    ],
    note: REAL,
  }),
  grouped("consumo-por-zona", "Consumo por zona", "Zona", "Cuánta agua se consumió en cada zona en un mes", (row) => row.zone),
  grouped("consumo-por-plan", "Consumo por plan", "Plan", "Cuánta agua consumieron en un mes quienes tienen cada plan", (row) => row.plan),
  report({
    key: "consumo-por-rangos", title: "Consumo por tramos", detail: "Cuántas conexiones consumieron poco, cuántas mucho, y qué parte del agua se llevó cada grupo", filters: ["periodo"],
    rows: async ({ period }: ReportParams) => {
      const all = await readingsIn([period], null)
      return steps.map(([name, from, to]) => ({ name, all, rows: all.filter(({ m3 }) => m3 >= from && m3 <= to) }))
    },
    columns: [
      ["Tramo", "text", (row) => row.name], ["Conexiones", "number", ({ rows }) => rows.length], ["De las conexiones", "percent", ({ rows, all }) => percentOf(rows.length, all.length)],
      ["Consumo m³", "number", ({ rows }) => m3Of(rows)], ["Del consumo", "percent", ({ rows, all }) => percentOf(m3Of(rows), m3Of(all))],
    ],
    note: REAL,
  }),
  report({
    key: "mayores-consumos", title: "Mayores consumos", detail: `Las ${TOP} conexiones que más agua usaron en un mes`, filters: ["periodo", "zona"],
    rows: async ({ period, zoneId }: ReportParams) => { const rows = await readingsIn([period], zoneId), whole = m3Of(rows); return rows.filter((row) => row.m3).sort((a, b) => b.m3 - a.m3 || a.number - b.number).slice(0, TOP).map((row) => ({ ...row, whole })) },
    href: accountHref, columns: [...accountColumns, ["Plan", "text", (row) => row.plan], ["Consumo m³", "number", (row) => row.m3], ["Del total", "percent", (row) => percentOf(row.m3, row.whole)]],
    note: "El total es el de todas las conexiones de la zona elegida, no solo el de estas.",
  }),
  report({
    key: "consumo-cero", title: "Medidores sin consumo", detail: "Los que marcaron lo mismo que el mes anterior: la casa puede estar vacía, o el medidor trancado", filters: ["periodo", "zona"],
    rows: async ({ period, zoneId }: ReportParams) => withRuns(period, (await readingsIn([period], zoneId)).filter((row) => !row.m3 && !row.reason), (row) => !row.m3 && !row.reason),
    href: accountHref, columns: [...accountColumns, ["Medidor", "code", (row) => row.meterNumber], ["Lectura", "number", (row) => row.current, false], ["Leída el", "day", (row) => row.readOn], ["Meses seguidos", "number", (row) => row.run, false]],
  }),
  report({
    key: "consumo-fuera-de-lo-normal", title: "Consumos fuera de lo normal", detail: "Los que pasaron por más de 60 % su propio promedio: puede haber una pérdida, o estar mal la lectura", filters: ["periodo", "zona"],
    rows: ({ period, zoneId }: ReportParams) => everyPage((page, size) => listReadings(period, { state: "revisar", zoneId, page, size })), href: accountHref,
    columns: [...accountColumns, ["Medidor", "code", (row) => row.meterNumber], ["Consumo m³", "number", (row) => row.m3], ["Promedio anterior", "number", (row) => row.average, false], ["Por encima", "percent", (row) => percentOf(row.m3! - row.average!, row.average!)]],
  }),
  report({
    key: "lecturas-estimadas", title: "Lecturas estimadas", detail: "Las que no se pudieron leer, por qué, y cuántos meses seguidos van", filters: ["periodo", "zona"],
    rows: async ({ period, zoneId }: ReportParams) => withRuns(period, (await readingsIn([period], zoneId)).filter((row) => row.reason), (row) => row.reason !== null), href: accountHref,
    columns: [...accountColumns, ["Medidor", "code", (row) => row.meterNumber], ["Motivo", "text", (row) => reasons[row.reason!]], ["Consumo m³", "number", (row) => row.m3], ["Meses seguidos", "number", (row) => row.run, false]],
    note: "No se puede estimar más de dos períodos seguidos (Reglamento de Calidad, art. 68).",
  }),
  report({
    key: "consumo-mes-por-mes", title: "Consumo mes por mes", detail: "El agua medida en doce meses y cómo fue cambiando", filters: ["doce"],
    rows: async ({ month }: ReportParams) => {
      const months = yearTo(month), found = Map.groupBy(await readingsIn([shiftPeriod(months[0], -1), ...months], null), (row) => row.period)
      return months.filter((at) => found.has(at)).map((at) => ({ at, rows: found.get(at)!, before: found.get(shiftPeriod(at, -1)) }))
    },
    columns: [
      ["Mes", "text", (row) => periodName(row.at)], ["Lecturas", "number", ({ rows }) => rows.length], ["Estimadas", "number", ({ rows }) => rows.filter((row) => row.reason).length], ["Consumo m³", "number", ({ rows }) => m3Of(rows)],
      ["Promedio", "number", ({ rows }) => averageM3(rows.map((row) => row.m3)), false], ["Contra el anterior", "percent", ({ rows, before }) => { const past = before ? m3Of(before) : 0; return past ? percentOf(m3Of(rows) - past, past) : null }],
    ],
    note: REAL,
  }),
  report({
    key: "historial-por-cuenta", title: "Consumo de cada cuenta en el año", detail: "Mes por mes, el consumo de cada conexión con medidor en doce meses", filters: ["doce", "zona"], wide: true,
    rows: async ({ month, zoneId }: ReportParams) => [...Map.groupBy(await readingsIn(yearTo(month), zoneId), (row) => row.connectionId).values()].map((rows) => ({ ...rows[0], rows })), href: accountHref,
    columns: ({ month }) => [
      ...accountColumns, ...yearTo(month).map((at): Column<{ rows: Reading[] }> => [shortPeriod(at), "number", ({ rows }) => rows.find((row) => row.period === at)?.m3]),
      ["Total m³", "number", ({ rows }) => m3Of(rows)], ["Promedio", "number", ({ rows }) => averageM3(rows.map((row) => row.m3)), false],
    ],
    note: REAL,
  }),
  report({
    key: "planilla-de-lecturas", title: "Planilla para salir a leer", detail: "Los medidores que faltan leer, con la última lectura y lugar para anotar la nueva", filters: ["periodo", "zona"], start: "open", wide: true,
    rows: ({ period, zoneId }: ReportParams) => everyPage((page, size) => listReadings(period, { state: "pendientes", zoneId, page, size })), href: accountHref, footer: false,
    columns: [
      ...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Medidor", "code", (row) => row.meterNumber], ["Lectura anterior", "number", (row) => row.previous],
      ["Lectura", "blank"], ["Observaciones", "blank", (row) => (row.status === "cortada" ? "Cortada" : null)],
    ],
  }),
]
