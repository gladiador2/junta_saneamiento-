import { and, asc, count, desc, eq, exists, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { hasWords } from "@/lib/db/search"
import { connections, customers, documentLines, documents, plans, readings, zones } from "@/lib/db/schema"
import { formatDay, localDate } from "@/lib/domain/dates"
import { averageM3, isUnusual, spread } from "@/lib/domain/estimates"
import { counted, type EstimateReason } from "@/lib/domain/labels"
import { formatGs, formatM3 } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { lockConnection, planOf } from "./customers"
import { billable, monthlyDocument, requirePeriod } from "./periods"

type Database = Db | Tx
/** Para saber si un consumo llama la atención */
const REVIEW_PERIODS = 6
/** Para estimar el de quien no se pudo leer (Reglamento de Calidad, art. 68) */
const ESTIMATE_PERIODS = 4

/** Lo que de verdad se consumió en un período: lo leído, o lo que se supo después de haberlo estimado */
export const realM3 = sql<number>`coalesce(${readings.realM3}, ${readings.m3})`.mapWith(Number)
const isReal = or(isNull(readings.estimateReason), isNotNull(readings.realM3))

async function lastConsumption(tx: Tx, connectionId: number, period: string, limit: number) {
  const rows = await tx.select({ m3: realM3 }).from(readings).where(and(eq(readings.connectionId, connectionId), lt(readings.period, period), isReal)).orderBy(desc(readings.period)).limit(limit)
  return rows.map((row) => row.m3)
}

/** Los períodos estimados después de la última lectura de verdad: lo que marque la próxima es el consumo de todos. */
async function gapBefore(tx: Tx, connectionId: number, period: string) {
  const lastRead = tx.select({ period: sql`coalesce(max(${readings.period}), '')` }).from(readings).where(and(eq(readings.connectionId, connectionId), lt(readings.period, period), isNull(readings.estimateReason)))
  const rows = await tx.select().from(readings).where(and(eq(readings.connectionId, connectionId), lt(readings.period, period), sql`${readings.period} > (${lastRead})`)).orderBy(asc(readings.period))
  // Lo que ya se devolvió con una nota de crédito tiene su consumo definido
  return { rows, open: rows.filter((row) => !row.settled), known: rows.reduce((sum, row) => sum + (row.adjustedBy ? row.realM3! : 0), 0) }
}
type Gap = Awaited<ReturnType<typeof gapBefore>>

/** Anota qué parte del consumo fue de cada período estimado; sin partes, vuelve a no saberse. */
const storeShares = async (tx: Tx, { open }: Gap, shares?: number[]) => { for (const [at, row] of open.entries()) await tx.update(readings).set({ realM3: shares?.[at] ?? null }).where(eq(readings.id, row.id)) }

type Connection = Awaited<ReturnType<typeof lockConnection>>
type Reading = typeof readings.$inferSelect

async function readable(tx: Tx, connectionId: number) {
  const { period } = await requirePeriod(tx), connection = await lockConnection(tx, connectionId)
  if (!(await planOf(tx, connection.planId)).metered) throw new AppError("Esta conexión no tiene medidor")
  if (connection.status !== "activa" && connection.status !== "cortada") throw new AppError("Solo se leen las conexiones activas o cortadas")
  if (connection.billedFrom! > period) throw new AppError(`Esta conexión se factura desde ${periodName(connection.billedFrom!)}`)
  const [existing] = await tx.select().from(readings).where(and(eq(readings.connectionId, connectionId), eq(readings.period, period)))
  if (existing?.documentId) throw new AppError("Esta lectura ya se facturó: para corregirla hay que cancelar la factura o emitir una nota")
  // Una cortada se factura sin lectura: si después se carga una, nadie cobraría ese consumo
  const [billed] = await tx.select({ id: connections.id }).from(connections).where(and(eq(connections.id, connectionId), exists(monthlyDocument(tx, period))))
  if (billed) throw new AppError(`Ya tiene su factura de ${periodName(period)}: lo que consuma ahora va en la siguiente`)
  return { period, connection, existing }
}

/** Cómo estaba el medidor antes de la lectura de este período */
function before(connection: Connection, existing?: Reading) {
  if (!existing || existing.current === null) return { previous: connection.lastReading, previousOn: connection.lastReadOn, carried: connection.pendingM3 }
  if (existing.current !== connection.lastReading || connection.pendingM3) throw new AppError("Después de esta lectura se cambió el medidor: ya no se puede modificar")
  return { previous: existing.previous, previousOn: existing.previousOn, carried: existing.carried }
}

/** Nadie leyó un medidor mañana */
export function requirePast(readOn: string) {
  if (readOn > localDate(new Date())) throw new AppError("La fecha de la lectura es futura")
}

export type ReadingInput = { connectionId: number; current: number; readOn?: string; confirmed?: boolean }
export async function takeReading(tx: Tx, user: CurrentUser, { connectionId, current, readOn = localDate(new Date()), confirmed = false }: ReadingInput) {
  requirePast(readOn)
  const { period, connection, existing } = await readable(tx, connectionId), base = before(connection, existing), gap = await gapBefore(tx, connectionId, period)
  if (base.previousOn && readOn < base.previousOn) throw new AppError(`La fecha de la lectura no puede ser anterior a la de la última: ${formatDay(base.previousOn)}`)
  if (current < base.previous) throw new AppError(`La lectura no puede ser menor que la anterior (${formatGs(base.previous)}). Si se cambió el medidor o dio la vuelta, cargalo antes en la cuenta como cambio de medidor. Si la anterior está mal, ahí también se corrige`)
  // Si hubo períodos estimados, el consumo es de todos ellos
  const shares = spread(Math.max(0, current - base.previous + base.carried - gap.known), gap.open.length + 1), m3 = shares.at(-1)!
  const average = averageM3(await lastConsumption(tx, connectionId, gap.rows[0]?.period ?? period, REVIEW_PERIODS)), last = gap.rows.at(-1)
  confirmAll([
    isUnusual(m3, average) ? `Son ${formatM3(m3)}${gap.open.length ? " por período" : ""} y el promedio es de ${formatM3(average!)}: revisá la lectura.` : null,
    last?.estimateReason === "medidor averiado" && last.current === null && last.previous === base.previous && last.carried === base.carried
      ? `${periodName(last.period)} se estimó porque el medidor estaba averiado, y no se cambió: esta lectura cobra también lo que haya marcado ese mes.` : null,
  ], confirmed)
  const values = { ...base, meterNumber: connection.meterNumber, current, m3, estimateReason: null, settled: false, readOn, userId: user.id }
  await storeShares(tx, gap, shares)
  await tx.insert(readings).values({ connectionId, period, ...values }).onConflictDoUpdate({ target: [readings.connectionId, readings.period], set: values })
  await tx.update(connections).set({ lastReading: current, lastReadOn: readOn, pendingM3: 0 }).where(eq(connections.id, connectionId))
  if (existing && existing.m3 !== m3) await record(tx, user, "lectura.cambio", { connectionId, period, before: existing.m3, after: m3 })
  return { m3, average, unusual: isUnusual(m3, average), /** Entre cuántos períodos se repartió */ shared: shares.length }
}
export const saveReading = (user: CurrentUser, input: ReadingInput) => getDb().transaction((tx) => takeReading(tx, user, input))

type EstimateInput = { connectionId: number; reason: EstimateReason; m3?: number | null; meterNow?: number | null; readOn?: string; confirmed?: boolean }
async function estimate(tx: Tx, user: CurrentUser, { connectionId, reason, m3, meterNow, readOn = localDate(new Date()), confirmed = false }: EstimateInput) {
  const { period, connection, existing } = await readable(tx, connectionId), base = before(connection, existing), gap = await gapBefore(tx, connectionId, period)
  const estimated = m3 ?? averageM3(await lastConsumption(tx, connectionId, gap.rows[0]?.period ?? period, ESTIMATE_PERIODS))
  if (estimated === null) throw new AppError("No tiene lecturas anteriores para promediar: escribí los m³ a mano")
  const broken = reason === "medidor averiado", current = broken ? meterNow ?? null : null
  if (current !== null && current < base.previous) throw new AppError(`El medidor no puede marcar menos que cuando se instaló (${formatGs(base.previous)})`)
  const row = gap.rows.length
  confirmAll([row >= 2 ? `Ya van ${row === 2 ? "dos" : row} períodos seguidos sin lectura, el máximo que admite el Reglamento de Calidad (art. 68).` : null], confirmed)
  const values = { ...base, meterNumber: connection.meterNumber, current, m3: estimated, estimateReason: reason, settled: broken, readOn, userId: user.id }
  await tx.insert(readings).values({ connectionId, period, ...values }).onConflictDoUpdate({ target: [readings.connectionId, readings.period], set: values })
  // Con el medidor nuevo ya no hay con qué corregir lo que se estimó antes
  await storeShares(tx, gap)
  if (current !== null && gap.open.length) await tx.update(readings).set({ settled: true }).where(inArray(readings.id, gap.open.map((open) => open.id)))
  // Una lectura que se reemplaza por una estimación deja el medidor como estaba antes de ella
  await tx.update(connections).set(current === null ? { lastReading: base.previous, lastReadOn: base.previousOn, pendingM3: base.carried } : { lastReading: current, lastReadOn: readOn, pendingM3: 0 }).where(eq(connections.id, connectionId))
  return { m3: estimated }
}
/** Para quien no se pudo leer. `m3` reemplaza al promedio; `meterNow` es lo que marca un medidor recién puesto en lugar del averiado. */
export const estimateReading = (user: CurrentUser, input: EstimateInput) => getDb().transaction((tx) => estimate(tx, user, input))

/** Las que se tenían que leer y no se leyeron. Las cortadas no hace falta. */
const unread = (db: Database, period: string) => db.select({ id: connections.id }).from(connections).innerJoin(plans, eq(plans.id, connections.planId))
  .where(and(eq(connections.status, "activa"), eq(plans.metered, true), billable(period), notExists(db.select({ id: readings.id }).from(readings).where(readIn(period))), notExists(monthlyDocument(db, period))))
export const countUnread = async (period: string, db: Database = getDb()) => (await unread(db, period)).length

/** Estima con su promedio todas las que faltan. `missing`: las que no tienen lecturas anteriores, que se cargan a mano. */
export async function estimateMissing(user: CurrentUser, confirmed = false) {
  const db = getDb(), { period } = await requirePeriod(db), pending = await unread(db, period)
  const lastRead = sql`coalesce((select max(real.period) from ${readings} real where real.connection_id = ${readings.connectionId} and real.period < ${period} and real.estimate_reason is null), '')`
  const repeated = pending.length ? await db.select({ id: readings.connectionId }).from(readings).where(and(inArray(readings.connectionId, pending.map((row) => row.id)), lt(readings.period, period), sql`${readings.period} > ${lastRead}`)).groupBy(readings.connectionId).having(sql`count(*) >= 2`) : []
  confirmAll([repeated.length ? `${counted(repeated.length, "conexión ya lleva", "conexiones ya llevan")} dos períodos seguidos sin lectura, el máximo que admite el Reglamento de Calidad (art. 68).` : null], confirmed)
  let estimated = 0
  for (const { id } of pending) {
    try {
      await db.transaction((tx) => estimate(tx, user, { connectionId: id, reason: "sin acceso", confirmed: true }))
      estimated++
    } catch (error) {
      if (!(error instanceof AppError)) throw error
    }
  }
  return { estimated, missing: pending.length - estimated }
}

export const removeReading = (user: CurrentUser, connectionId: number) => getDb().transaction(async (tx) => {
  const { period, connection, existing } = await readable(tx, connectionId)
  if (!existing) throw new AppError("Este período no tiene lectura")
  const { previous, previousOn, carried } = before(connection, existing)
  await storeShares(tx, await gapBefore(tx, connectionId, period))
  await tx.delete(readings).where(eq(readings.id, existing.id))
  await tx.update(connections).set({ lastReading: previous, lastReadOn: previousOn, pendingM3: carried }).where(eq(connections.id, connectionId))
  await record(tx, user, "lectura.borrada", { connectionId, period, m3: existing.m3 })
})

/** Las que se leen en un período, más las que ya se leyeron aunque después se hayan suspendido. A quien ya se le facturó sin lectura no hay qué leerle. */
const readIn = (period: string) => and(eq(readings.connectionId, connections.id), eq(readings.period, period))
const inSheet = (period: string) => or(isNotNull(readings.id), and(eq(plans.metered, true), billable(period), notExists(monthlyDocument(getDb(), period))))

export type ReadingState = "pendientes" | "leidas" | "revisar"
export type ReadingFilter = { text?: string; zoneId?: number | null; state?: ReadingState | null; page?: number; size?: number }
export async function listReadings(period: string, { text, zoneId, state, page = 1, size }: ReadingFilter = {}) {
  const average = sql<number | null>`(select round(avg(past.m3)) from (select coalesce(r.real_m3, r.m3) as m3 from ${readings} r where r.connection_id = ${connections.id} and r.period < ${period} and (r.estimate_reason is null or r.real_m3 is not null) order by r.period desc limit ${REVIEW_PERIODS}) past)`
  const { rows, hasMore } = await paged(getDb().select({
    connectionId: connections.id, number: connections.number, customer: customers.name, address: connections.address, reference: connections.reference, zone: zones.name, meterNumber: connections.meterNumber, status: connections.status,
    previous: sql<number>`coalesce(${readings.previous}, ${connections.lastReading})`.mapWith(Number), carried: sql<number>`coalesce(${readings.carried}, ${connections.pendingM3})`.mapWith(Number),
    current: readings.current, m3: readings.m3, estimateReason: readings.estimateReason, readOn: readings.readOn, documentId: readings.documentId, average: average.mapWith(Number),
    /** Lo que ya se facturó con esta lectura */
    billed: { water: sql<number>`(select coalesce(sum(line.total), 0) from ${documentLines} line where line.document_id = ${documents.id} and line.kind in ('minimo', 'plan', 'excedente'))`.mapWith(Number), vat: documents.vat, erssan: documents.erssan, rounding: documents.rounding, total: documents.total },
  }).from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(readings, readIn(period)).leftJoin(documents, eq(documents.id, readings.documentId))
    .where(and(
      inSheet(period), zoneId ? eq(connections.zoneId, zoneId) : undefined,
      text?.trim() ? or(hasWords(customers.name, text), hasWords(connections.address, text), sql`lower(${connections.meterNumber}) = lower(${text.trim()})`, /^\D*0*\d+$/.test(text.trim()) ? eq(connections.number, Number(text.replace(/\D/g, "").slice(0, 9))) : undefined) : undefined,
      state === "pendientes" ? isNull(readings.id) : state === "leidas" ? isNotNull(readings.id) : state === "revisar" ? sql`${readings.m3} > ${average} * 1.6 and ${readings.m3} > ${average} + 5` : undefined,
    )).orderBy(asc(zones.name), asc(connections.number)).$dynamic(), page, size)
  return { rows: rows.map((row) => ({ ...row, unusual: row.m3 !== null && isUnusual(row.m3, row.average) })), hasMore }
}
export type ReadingRow = Awaited<ReturnType<typeof listReadings>>["rows"][number]

/** Cuántas van de las que hay que leer: una cortada cuenta solo si se leyó */
export async function readingProgress(period: string) {
  const [row] = await getDb().select({ total: sql<number>`count(*) filter (where ${isNotNull(readings.id)} or ${connections.status} = 'activa')`.mapWith(Number), read: count(readings.id), estimated: count(readings.estimateReason) }).from(connections).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(readings, readIn(period)).where(inSheet(period))
  return row
}

/** Las lecturas de una conexión, de la más nueva a la más vieja */
export const readingHistory = (connectionId: number, limit = 24) =>
  getDb().select({ period: readings.period, previous: readings.previous, current: readings.current, m3: realM3, billedM3: readings.m3, estimateReason: readings.estimateReason, settled: readings.settled, readOn: readings.readOn, documentId: readings.documentId })
    .from(readings).where(eq(readings.connectionId, connectionId)).orderBy(desc(readings.period)).limit(limit)
