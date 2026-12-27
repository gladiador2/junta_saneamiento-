import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, documents, meterChanges, readings, receivables, users, zones } from "@/lib/db/schema"
import { daysBetween, fullMonths } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { IMPORTED } from "@/lib/domain/imports"
import { connectionLabels, memberStatuses, meterCauseLabels } from "@/lib/domain/labels"
import { reportsOf, type ReportParams } from "@/lib/domain/report"
import { getDamage } from "@/lib/services/meters"
import { owed } from "@/lib/services/receivables"
import { accountColumns, accountHref, accountsIn, statusStory } from "./shared"

const report = reportsOf("medidores")
/** La vida útil de un medidor (Reglamento de Calidad, art. 27) */
const METER_YEARS = 7
const LIFE = `Después de ${METER_YEARS} años lo cambia la junta, a su costo (Reglamento de Calidad, art. 27).`

/** Los que están puestos y desde cuándo. De los que vinieron en una planilla no se sabe, hasta que se cambien. */
async function installed({ zoneId, today }: ReportParams) {
  const all = (await accountsIn(zoneId)).filter((row) => row.metered && row.meterNumber && row.status !== "baja")
  const [changes, story] = await Promise.all([getDb().select({ connectionId: meterChanges.connectionId, on: meterChanges.changedOn, cause: meterChanges.cause }).from(meterChanges).orderBy(asc(meterChanges.id)), statusStory()])
  // El que dio la vuelta sigue siendo el mismo
  const placed = new Map([...story.filter((row) => row.kind === "alta" && row.note !== IMPORTED), ...changes.filter((row) => row.cause !== "vuelta")].map((row) => [row.connectionId, row.on]))
  return all.map((row) => { const on = placed.get(row.id), years = on ? Math.floor(fullMonths(on, today) / 12) : null; return { ...row, on, years, old: years !== null && years >= METER_YEARS } })
}

/** Desde qué día se sabe que no anda cada medidor que en la última lectura figuró averiado */
async function broken() {
  const db = getDb(), at = { connectionId: readings.connectionId, meterNumber: readings.meterNumber, reason: readings.estimateReason, on: readings.readOn }
  const last = (await db.selectDistinctOn([readings.connectionId], at).from(readings).orderBy(readings.connectionId, desc(readings.period))).filter((row) => row.reason === "medidor averiado")
  const past = Map.groupBy(last.length ? await db.select(at).from(readings).where(inArray(readings.connectionId, last.map((row) => row.connectionId))).orderBy(desc(readings.period)) : [], (row) => row.connectionId)
  return new Map(last.map((row) => { const all = past.get(row.connectionId)!, end = all.findIndex((one) => one.reason !== row.reason || one.meterNumber !== row.meterNumber); return [row.connectionId, { meterNumber: row.meterNumber, on: all.at(end < 0 ? -1 : end - 1)!.on }] }))
}

const changesIn = ({ fromText, toText }: ReportParams["range"], destroyed = false) => getDb().select({
  id: meterChanges.id, connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, on: meterChanges.changedOn, oldMeter: meterChanges.oldMeter, finalReading: meterChanges.finalReading, newMeter: meterChanges.newMeter, initialReading: meterChanges.initialReading,
  cause: meterChanges.cause, reason: meterChanges.reason, charge: meterChanges.charge, waivedReason: meterChanges.waivedReason, user: users.name, document: { id: documents.id, establishment: documents.establishment, point: documents.point, number: documents.number, total: documents.total }, owed,
}).from(meterChanges).innerJoin(connections, eq(connections.id, meterChanges.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).leftJoin(users, eq(users.id, meterChanges.userId)).leftJoin(documents, eq(documents.id, meterChanges.documentId)).leftJoin(receivables, eq(receivables.documentId, documents.id))
  .where(and(gte(meterChanges.changedOn, fromText), lte(meterChanges.changedOn, toText), destroyed ? eq(meterChanges.cause, "destruido") : undefined)).orderBy(asc(meterChanges.changedOn), asc(meterChanges.id))
type Change = Awaited<ReturnType<typeof changesIn>>[number]

/** Cómo va el cobro de un medidor que destruyó el socio */
async function withCharge(row: Change) {
  if (row.document) return { ...row, state: `Factura ${numberOf(row.document)}`, total: row.document.total, left: row.owed }
  if (!row.charge) return { ...row, state: "No se le cobra", total: null, left: null }
  const total = (await getDamage(row.id))!.total
  return row.waivedReason === null ? { ...row, state: "Falta facturarlo", total, left: total } : { ...row, state: `Sin efecto: ${row.waivedReason}`, total: null, left: null }
}

export const meters = [
  report({
    key: "medidores-instalados", title: "Medidores instalados", detail: "Cuál tiene cada conexión, desde cuándo, y cuáles ya cumplieron su vida útil", filters: ["zona"], wide: true, rows: installed, href: accountHref,
    columns: [
      ...accountColumns, ["Medidor", "code", (row) => row.meterNumber], ["Instalado el", "day", (row) => row.on], ["Años", "number", (row) => row.years, false], ["Vida útil", "text", (row) => (row.old ? "Cumplida" : null)],
      ["Última lectura", "number", (row) => row.lastReading, false], ["Leído el", "day", (row) => row.lastReadOn], ["Estado", "text", (row) => connectionLabels[row.status]],
    ],
    note: `${LIFE} Si la cuenta vino en una planilla no se sabe desde cuándo tiene el medidor, y queda en blanco hasta que se cambie.`,
  }),
  report({
    key: "medidores-para-cambiar", title: "Medidores para cambiar", detail: `Los que figuran averiados desde la última lectura y los que ya cumplieron ${METER_YEARS} años`, filters: ["zona"], wide: true,
    rows: async (params: ReportParams) => {
      const bad = await broken()
      return (await installed(params)).flatMap((row) => {
        const fault = bad.get(row.id), out = fault?.meterNumber === row.meterNumber ? { why: "Averiado", since: fault.on } : row.old ? { why: `Cumplió ${METER_YEARS} años`, since: `${Number(row.on!.slice(0, 4)) + METER_YEARS}${row.on!.slice(4)}` } : null
        return out ? [{ ...row, ...out, days: daysBetween(out.since, params.today) }] : []
      })
    },
    href: accountHref, columns: [...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Medidor", "code", (row) => row.meterNumber], ["Por qué", "text", (row) => row.why], ["Desde", "day", (row) => row.since], ["Días", "number", (row) => row.days, false]],
    note: `El averiado se cambia dentro de los 30 días: si pasan, hasta que se cambie solo se puede facturar el cargo fijo (Reglamento de Calidad, art. 30). ${LIFE}`,
  }),
  report({
    key: "cambios-de-medidor", title: "Cambios de medidor", detail: "Los que se pusieron o se cambiaron entre dos fechas, con qué lectura quedó cada uno y por qué", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => changesIn(range), href: accountHref,
    columns: [
      ...accountColumns, ["Fecha", "day", (row) => row.on], ["Medidor anterior", "code", (row) => row.oldMeter], ["Lectura final", "number", (row) => row.finalReading, false], ["Medidor nuevo", "code", (row) => row.newMeter], ["Lectura inicial", "number", (row) => row.initialReading, false],
      ["Causa", "text", (row) => row.cause && meterCauseLabels[row.cause]], ["Detalle", "text", (row) => row.reason], ["Usuario", "text", (row) => row.user],
    ],
  }),
  report({
    key: "medidores-destruidos", title: "Medidores destruidos por el socio", detail: "Los que tiene que pagar quien los rompió o los perdió, y cómo va el cobro de cada uno", filters: ["rango"], wide: true, rows: async ({ range }: ReportParams) => Promise.all((await changesIn(range, true)).map(withCharge)), href: accountHref,
    columns: [...accountColumns, ["Fecha", "day", (row) => row.on], ["Medidor", "code", (row) => row.oldMeter], ["Motivo", "text", (row) => row.reason], ["Cobro", "text", (row) => row.state], ["Importe", "number", (row) => row.total], ["Falta cobrar", "number", (row) => row.left || null]],
  }),
  report({
    key: "sin-medidor", title: "Conexiones sin medidor", detail: "Las que pagan un importe fijo, para planear a quiénes ponerles uno", filters: ["zona"], rows: async ({ zoneId }: ReportParams) => (await accountsIn(zoneId)).filter((row) => !row.metered && memberStatuses.includes(row.status)), href: accountHref,
    columns: [...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Plan", "text", (row) => row.plan], ["Estado", "text", (row) => connectionLabels[row.status]]],
    note: "El Reglamento de Calidad pide un medidor en cada conexión, salvo que la ERSSAN autorice otra cosa (art. 27).",
  }),
]
