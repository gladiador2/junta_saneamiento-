import { randomUUID } from "node:crypto"
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { connections, customers, meterChanges, readings, zones } from "@/lib/db/schema"
import { roundedTotals } from "@/lib/domain/billing"
import { daysBetween, localDate } from "@/lib/domain/dates"
import { DAMAGE_DAYS, meterCauseLabels, type MeterCause } from "@/lib/domain/labels"
import { formatM3 } from "@/lib/domain/money"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { takeAccount, type Held } from "./balances"
import { priceFees, requireBilled, separateInvoice } from "./billing"
import { addEvent, lockConnection, planOf, requireFreeMeter } from "./customers"
import type { ChosenFee } from "./cutoffs"
import { currentPeriod } from "./periods"
import { getSettings, rulesOf } from "./settings"

/** `dueOn`: se factura en el momento, con ese vencimiento; vacío, se le presenta la liquidación y se factura después */
export type Damage = { lines: ChosenFee[]; dueOn: string | null }
type Change = {
  requestId?: string; connectionId: number; changedOn: string; /** Vacía si estaba averiado y no se puede leer */ finalReading: number | null; newMeter: string; initialReading: number
  cause: MeterCause; reason: string; /** Lo que tiene que pagar el socio, si lo destruyó él */ damage?: Damage | null; issuedAt?: Date
}
type Row = typeof meterChanges.$inferSelect

const linesOf = ({ charge, oldMeter }: Pick<Row, "charge" | "oldMeter">) => (charge ?? []).map(({ feeId, amount }) => ({ feeId, quantity: 1, amount, note: oldMeter ? `N.º ${oldMeter}` : undefined }))
const priced = async (db: Db | Tx, change: Row) => { const lines = await priceFees(db, linesOf(change), rulesOf(await getSettings(db))); return { ...change, lines, total: roundedTotals(lines).total } }

async function billChange(tx: Tx, held: Held, change: Row, { requestId, dueOn }: { requestId: string; dueOn: string }, confirmed: boolean) {
  const documentId = await separateInvoice(tx, held, { requestId, lines: linesOf(change), cash: null, dueOn }, confirmed, daysBetween(held.day, dueOn) < DAMAGE_DAYS ? `El medidor que destruyó el socio se factura una sola vez y con ${DAMAGE_DAYS} días para pagarlo (Reglamento de Calidad, art. 27).` : null)
  await tx.update(meterChanges).set({ documentId }).where(eq(meterChanges.id, change.id))
  return documentId
}

/** Cambia el medidor, o vuelve a poner en cero el que dio la vuelta. Lo que marcó el viejo se factura con lo que marque el nuevo. Devuelve el id del cambio. */
export const changeMeter = (user: CurrentUser, { requestId = randomUUID(), connectionId, changedOn, finalReading, newMeter, initialReading, cause, reason, damage, issuedAt }: Change, confirmed = false) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId), [previous] = await tx.select({ id: meterChanges.id }).from(meterChanges).where(eq(meterChanges.requestId, requestId))
  if (previous) return previous.id
  const chosen = damage?.lines.filter((line) => line.amount > 0) ?? []
  if (chosen.length && cause !== "destruido") throw new AppError("Al socio se le cobra solo el medidor que destruyó o perdió: por otra causa lo paga la junta (Reglamento de Calidad, art. 27)")
  if (!(await planOf(tx, connection.planId)).metered || connection.status === "solicitada" || connection.status === "baja") throw new AppError("Esta conexión no tiene un medidor en uso")
  if (finalReading !== null && finalReading < connection.lastReading) throw new AppError(`La lectura final no puede ser menor que la última (${formatM3(connection.lastReading)})`)
  await requireFreeMeter(tx, newMeter, connectionId)
  const pendingM3 = connection.pendingM3 + (finalReading === null ? 0 : finalReading - connection.lastReading)
  await tx.update(connections).set({ meterNumber: newMeter, lastReading: initialReading, lastReadOn: changedOn, pendingM3 }).where(eq(connections.id, connectionId))
  // Sin una lectura final no hay con qué corregir lo que se estimó antes
  if (finalReading === null) await tx.update(readings).set({ settled: true }).where(and(eq(readings.connectionId, connectionId), isNotNull(readings.estimateReason), isNull(readings.realM3), eq(readings.settled, false)))
  const change = { oldMeter: connection.meterNumber, finalReading, newMeter, initialReading, cause, reason }
  const [created] = await tx.insert(meterChanges).values({ connectionId, changedOn, ...change, charge: chosen.length ? chosen : null, requestId, userId: user.id }).returning()
  await addEvent(tx, user, connectionId, "medidor", [`${connection.meterNumber ?? "Sin número"}${finalReading === null ? ", sin lectura final" : ` en ${formatM3(finalReading)}`}, por ${newMeter} desde ${formatM3(initialReading)}`, meterCauseLabels[cause], reason].filter(Boolean).join(". "), changedOn)
  await record(tx, user, "conexion.medidor", { connectionId, ...change, ...(created.charge && { charge: (await priced(tx, created)).total }) })
  if (created.charge && damage?.dueOn) await billChange(tx, await takeAccount(tx, user, connectionId, issuedAt), created, { requestId, dueOn: damage.dueOn }, confirmed)
  return created.id
})

/** Un medidor destruido que se le presentó al socio, tomado para cobrarlo o dejarlo sin efecto */
async function takeDamage(tx: Tx, user: CurrentUser, changeId: number) {
  const [found] = await tx.select({ connectionId: meterChanges.connectionId }).from(meterChanges).where(eq(meterChanges.id, changeId))
  if (!found) throw new AppError("Ese cambio de medidor no existe")
  const held = await takeAccount(tx, user, found.connectionId), [change] = await tx.select().from(meterChanges).where(eq(meterChanges.id, changeId)).for("update")
  if (!change.charge) throw new AppError("Por ese medidor no hay nada que cobrar")
  if (change.waivedOn) throw new AppError("Esa liquidación quedó sin efecto")
  return { held, change }
}

/** Factura lo que se le había presentado en la liquidación. Devuelve el id de la factura. */
export const billDamage = (user: CurrentUser, { changeId, requestId, dueOn }: { changeId: number; requestId: string; dueOn: string }, confirmed = false) => getDb().transaction(async (tx) => {
  const { held, change } = await takeDamage(tx, user, changeId)
  if (change.documentId) throw new AppError("Esa liquidación ya está facturada")
  return billChange(tx, held, change, { requestId, dueOn }, confirmed)
})

/** Al final no le corresponde pagarlo: la liquidación queda sin efecto. */
export const waiveDamage = (user: CurrentUser, { changeId, reason }: { changeId: number; reason: string }) => getDb().transaction(async (tx) => {
  const { change } = await takeDamage(tx, user, changeId)
  if (change.documentId) throw new AppError("Esa liquidación ya está facturada: se corrige con una nota de crédito, o cancelando la factura")
  await tx.update(meterChanges).set({ waivedOn: localDate(new Date()), waivedReason: reason }).where(eq(meterChanges.id, changeId))
  await record(tx, user, "conexion.medidor_sin_cobro", { connectionId: change.connectionId, total: (await priced(tx, change)).total, reason })
})

/** Las liquidaciones de una cuenta que todavía no se facturaron */
export async function damagesOf(connectionId: number) {
  const db = getDb(), rows = await db.select().from(meterChanges).where(and(eq(meterChanges.connectionId, connectionId), isNotNull(meterChanges.charge), isNull(meterChanges.documentId), isNull(meterChanges.waivedOn))).orderBy(asc(meterChanges.id))
  return Promise.all(rows.map((row) => priced(db, row)))
}

/** Todo lo que lleva impreso una liquidación; null si por ese cambio no se cobra nada */
export async function getDamage(changeId: number) {
  const db = getDb(), [row] = await db.select({ change: meterChanges, number: connections.number, address: connections.address, zone: zones.name, customer: customers.name }).from(meterChanges)
    .innerJoin(connections, eq(connections.id, meterChanges.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).where(eq(meterChanges.id, changeId))
  if (!row?.change.charge) return null
  const { change, ...account } = row
  return { ...account, ...(await priced(db, change)) }
}
export type DamageDetail = NonNullable<Awaited<ReturnType<typeof getDamage>>>

/** Pone el primer medidor. Durante dos períodos se compara con el plan que tenía (Reglamento de Calidad, art. 69). */
export const installMeter = (user: CurrentUser, { connectionId, planId, meterNumber, initialReading, installedOn }: { connectionId: number; planId: number; meterNumber: string; initialReading: number; installedOn: string }) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId), before = await planOf(tx, connection.planId), after = await planOf(tx, planId)
  if (before.metered) throw new AppError("Esta conexión ya tiene medidor")
  if (!after.metered) throw new AppError("Elegí un plan con medidor")
  if (connection.status !== "activa" && connection.status !== "cortada") throw new AppError("El medidor se instala en una conexión activa")
  if (!meterNumber) throw new AppError("Cargá el número del medidor")
  await requireFreeMeter(tx, meterNumber, connectionId)
  await requireBilled(tx, connectionId)
  const meteredSince = (await currentPeriod(tx))?.period ?? connection.billedFrom
  await tx.update(connections).set({ planId, previousPlanId: before.id, meteredSince, meterNumber, lastReading: initialReading, lastReadOn: installedOn, pendingM3: 0 }).where(eq(connections.id, connectionId))
  await tx.insert(meterChanges).values({ connectionId, changedOn: installedOn, newMeter: meterNumber, initialReading, reason: "Primer medidor", userId: user.id })
  await addEvent(tx, user, connectionId, "medidor", `Primer medidor: ${meterNumber}, desde ${formatM3(initialReading)}. Plan ${after.name}`, installedOn)
  await record(tx, user, "conexion.medidor", { connectionId, oldMeter: null, finalReading: null, newMeter: meterNumber, initialReading })
})

/** Cambia el precio que paga. Para empezar a medir está `installMeter`. */
export const changePlan = (user: CurrentUser, { connectionId, planId }: { connectionId: number; planId: number }, confirmed = false) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  const before = await planOf(tx, connection.planId), after = await planOf(tx, planId)
  if (before.id === after.id) throw new AppError("Ya tiene ese plan")
  if (!before.metered && after.metered && connection.status !== "solicitada") throw new AppError("Instalá el medidor para pasarla a un plan con medidor")
  await requireBilled(tx, connectionId)
  const unmetered = before.metered && !after.metered && connection.status !== "solicitada"
  confirmAll([unmetered ? "Deja de tener medidor: lo que haya marcado desde la última lectura no se va a facturar." : null], confirmed)
  await tx.update(connections).set({ planId, ...(unmetered && { meterNumber: null, lastReading: 0, lastReadOn: null, pendingM3: 0, previousPlanId: null, meteredSince: null }) }).where(eq(connections.id, connectionId))
  await addEvent(tx, user, connectionId, "plan", `De ${before.name} a ${after.name}`)
  await record(tx, user, "conexion.plan", { connectionId, before: before.name, after: after.name })
})
