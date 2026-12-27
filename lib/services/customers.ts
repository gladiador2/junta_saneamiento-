import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { hasWords, numberIn } from "@/lib/db/search"
import { categories, charges, connections, connectionServices, customers, fees, meterChanges, plans, readings, receivables, serviceEvents, users, zones } from "@/lib/db/schema"
import { CASH_STEP } from "@/lib/domain/billing"
import { localDate } from "@/lib/domain/dates"
import { identify, RUC, type Identified } from "@/lib/domain/identity"
import { accountCode, connectionLabels, identityLabels, type ConnectionStatus, type CustomerKind, type ServiceEventKind } from "@/lib/domain/labels"
import { formatM3, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { kindProblem, kindWarning, readProcurement } from "@/lib/domain/procurement"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { difference, record } from "./audit"
import { nextNumber, reachNumber } from "./counters"
import { currentPeriod } from "./periods"
import { debtOf, favorsOf, isOverdue, isOwed, owed } from "./receivables"
import { getSettings } from "./settings"

export type CustomerInput = { name: string; kind: CustomerKind; documentType: number; documentNumber: string; /** Solo del Estado, y con su fecha. Vacío si todavía no lo tiene */ procurement: string; procurementOn: string; phone: string; email: string }

/** El documento sin puntos ni espacios, o qué revisar */
export function identified(type: number, number: string): Identified {
  const found = identify(type, number)
  if (!found) throw new AppError(type === RUC ? "El RUC no es válido: revisá el número y el dígito verificador" : `${identityLabels[type] ?? "Documento"}: revisá el número`)
  return found
}

async function requireFreeDocument(tx: Tx, { ruc, identityType, identity }: Identified, id = 0) {
  if (!ruc && !identity) return
  const [taken] = await tx.select({ name: customers.name }).from(customers).where(and(ne(customers.id, id), ruc ? eq(customers.ruc, ruc) : and(eq(customers.identityType, identityType!), eq(customers.identity, identity!))))
  if (taken) throw new AppError(`Ese documento ya es de ${taken.name}: buscalo en el padrón y agregale la conexión`)
}

/** El código de la contratación, que va siempre con su fecha */
function contracted(text: string, on: string) {
  if (!text.trim()) return { procurement: "", procurementOn: null }
  const found = readProcurement(text)
  if (!found) throw new AppError("El código de contratación se escribe como LP-23019-17-152345: modalidad, entidad, año y número")
  if (!on) throw new AppError("Falta la fecha del código de contratación")
  if (on > localDate(new Date())) throw new AppError("La fecha del código de contratación es futura")
  return { procurement: found.code, procurementOn: on }
}

/** Los datos de un socio, revisados, y lo que conviene mirar dos veces */
function checked({ name, kind, documentType, documentNumber, procurement, procurementOn, phone, email }: CustomerInput) {
  const document = identified(documentType, documentNumber), problem = kindProblem(kind, document)
  if (problem) throw new AppError(problem)
  return { values: { name, kind, phone, email, ...document, ...contracted(kind === "estado" ? procurement : "", procurementOn) }, warning: kindWarning(kind, document, name) }
}

/** Quien ya está en el padrón, o uno nuevo */
export type Holder = { customerId: number; customer?: undefined } | { customerId?: undefined; customer: CustomerInput }
async function holder(tx: Tx, { customerId, customer }: Holder) {
  if (customer) {
    const { values, warning } = checked(customer)
    await requireFreeDocument(tx, values)
    return { owner: (await tx.insert(customers).values(values).returning())[0], warning }
  }
  const [owner] = await tx.select().from(customers).where(eq(customers.id, customerId!))
  if (!owner) throw new AppError("El socio no existe")
  return { owner, warning: null }
}

/** Toma la conexión para que nadie más la cambie mientras tanto. Toda operación que mueva su plata o su medidor pasa por acá. */
export async function lockConnection(tx: Tx, connectionId: number) {
  const [row] = await tx.select().from(connections).where(eq(connections.id, connectionId)).for("update")
  if (!row) throw new AppError("La conexión no existe")
  return row
}
export async function planOf(tx: Tx, planId: number) {
  const [plan] = await tx.select().from(plans).where(eq(plans.id, planId))
  if (!plan) throw new AppError("Elegí el plan")
  return plan
}

export const addEvent = async (tx: Tx, user: { id: number }, connectionId: number, kind: ServiceEventKind, note = "", happenedOn = localDate(new Date())) => { await tx.insert(serviceEvents).values({ connectionId, kind, note, happenedOn, userId: user.id }) }

export async function requireFreeMeter(tx: Tx, meterNumber: string, connectionId = 0) {
  const [taken] = await tx.select({ number: connections.number }).from(connections).where(and(eq(connections.meterNumber, meterNumber), ne(connections.id, connectionId), ne(connections.status, "baja")))
  if (taken) throw new AppError(`El medidor ${meterNumber} ya está en la cuenta ${accountCode((await getSettings(tx)).accountPrefix, taken.number)}`)
}

/** Lo de los meses ya cerrados no se factura más */
export async function requireBillable(tx: Tx, billedFrom: string) {
  const open = await currentPeriod(tx)
  if (open && billedFrom < open.period) throw new AppError(`Ya se está trabajando en ${periodName(open.period)}: se factura desde ${periodName(open.period)} o después`)
}

/** Con qué empieza a recibir agua una conexión */
export type Activation = { on: string; billedFrom: string; meterNumber: string; initialReading: number }
async function activated(tx: Tx, metered: boolean, { on, billedFrom, meterNumber, initialReading }: Activation, connectionId?: number) {
  await requireBillable(tx, billedFrom)
  if (metered && !meterNumber) throw new AppError("Cargá el número del medidor")
  if (metered) await requireFreeMeter(tx, meterNumber, connectionId)
  return { status: "activa" as const, billedFrom, ...(metered && { meterNumber, lastReading: initialReading, lastReadOn: on }) }
}

export type NewConnection = Holder & { number?: number; zoneId: number; planId: number; address: string; reference: string; /** Vacío si todavía hay que instalarla */ active: Activation | null }

export const createConnection = (user: CurrentUser, input: NewConnection, confirmed = false) => getDb().transaction(async (tx) => {
  const { owner, warning } = await holder(tx, input), plan = await planOf(tx, input.planId)
  if (!plan.active) throw new AppError(`El plan ${plan.name} ya no se usa`)
  if (input.number) {
    const [taken] = await tx.select({ id: connections.id }).from(connections).where(eq(connections.number, input.number))
    if (taken) throw new AppError(`La cuenta ${accountCode((await getSettings(tx)).accountPrefix, input.number)} ya existe`)
    await reachNumber(tx, "conexion", input.number)
  }
  const { zoneId, planId, address, reference, active } = input
  const values = active ? await activated(tx, plan.metered, active) : { status: "solicitada" as const }
  const [created] = await tx.insert(connections).values({ number: input.number ?? await nextNumber(tx, "conexion"), customerId: owner.id, zoneId, planId, address, reference, ...values }).returning()
  await addEvent(tx, user, created.id, active ? "alta" : "solicitud", "", active?.on)
  confirmAll([warning], confirmed)
  await record(tx, user, "conexion.alta", { connectionId: created.id, status: created.status, plan: plan.name })
  return created.id
})

export const activateConnection = (user: CurrentUser, { connectionId, ...input }: Activation & { connectionId: number }) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  if (connection.status !== "solicitada") throw new AppError("Solo se activa una conexión solicitada")
  const { metered } = await planOf(tx, connection.planId)
  await tx.update(connections).set(await activated(tx, metered, input, connectionId)).where(eq(connections.id, connectionId))
  await addEvent(tx, user, connectionId, "alta", "", input.on)
  await record(tx, user, "conexion.estado", { connectionId, before: connection.status, after: "activa" })
})

export const updateCustomer = (user: CurrentUser, { connectionId, customerId, ...input }: CustomerInput & { connectionId: number; customerId: number }, confirmed = false) => getDb().transaction(async (tx) => {
  const [before] = await tx.select().from(customers).where(eq(customers.id, customerId)).for("update")
  if (!before) throw new AppError("El socio no existe")
  const { values, warning } = checked(input)
  await requireFreeDocument(tx, values, customerId)
  const changes = difference(before, values)
  if (!changes) return
  // Lo que ya se aceptó una vez no se vuelve a preguntar por cambiar un teléfono
  confirmAll([["name", "kind", "ruc"].some((key) => key in changes.after) ? warning : null], confirmed)
  await tx.update(customers).set(values).where(eq(customers.id, customerId))
  await record(tx, user, "socio.cambio", { connectionId, customerId, ...changes })
})

/** Si la última lectura ya se tomó para facturar, y no es la que se cargó al conectar o al cambiar el medidor */
export const wasTaken = ({ lastReading, lastReadOn }: { lastReading: number; lastReadOn: string | null }, taken: { current: number | null; readOn: string }[]) => taken.some((row) => row.current === lastReading && row.readOn === lastReadOn)

type Place = { connectionId: number; zoneId: number; address: string; reference: string; /** Los dos que siguen, solo para corregir lo que se cargó mal: un medidor nuevo va por `changeMeter` */ meterNumber?: string; lastReading?: number }
export const updateConnection = (user: CurrentUser, { connectionId, zoneId, address, reference, meterNumber, lastReading }: Place) => getDb().transaction(async (tx) => {
  const before = await lockConnection(tx, connectionId)
  const zoneName = async (id: number) => (await tx.select({ name: zones.name }).from(zones).where(eq(zones.id, id)))[0]?.name
  const zone = await zoneName(zoneId)
  if (!zone) throw new AppError("Elegí la zona")
  const changes = difference({ zone: await zoneName(before.zoneId), address: before.address, reference: before.reference, meterNumber: before.meterNumber, lastReading: before.lastReading }, { zone, address, reference, meterNumber, lastReading })
  if (!changes) return
  if ("meterNumber" in changes.after || "lastReading" in changes.after) {
    const fixed: string[] = []
    if (!(await planOf(tx, before.planId)).metered || before.status === "solicitada") throw new AppError("Esta conexión no tiene un medidor en uso")
    if ("meterNumber" in changes.after) {
      await requireFreeMeter(tx, meterNumber!, connectionId)
      fixed.push(`medidor ${meterNumber} en lugar de ${before.meterNumber ?? "ninguno"}`)
      // La factura que falta emitir lleva el número corregido; las que ya salieron quedan como se imprimieron
      await tx.update(readings).set({ meterNumber }).where(and(eq(readings.connectionId, connectionId), isNull(readings.documentId), sql`${readings.meterNumber} is not distinct from ${before.meterNumber}`))
    }
    if ("lastReading" in changes.after) {
      if (wasTaken(before, await tx.select({ current: readings.current, readOn: readings.readOn }).from(readings).where(eq(readings.connectionId, connectionId)))) throw new AppError("Después de esa lectura ya se tomó otra. Si todavía no se facturó, borrala en Lecturas, corregí acá y volvé a cargarla")
      fixed.push(`última lectura ${formatM3(lastReading!)} en lugar de ${formatM3(before.lastReading)}`)
    }
    await addEvent(tx, user, connectionId, "medidor", `Corrección: ${fixed.join("; ")}`)
  }
  await tx.update(connections).set({ zoneId, address, reference, meterNumber, lastReading }).where(eq(connections.id, connectionId))
  await record(tx, user, "conexion.cambio", { connectionId, ...changes })
})

export const changeHolder = (user: CurrentUser, { connectionId, ...input }: Holder & { connectionId: number }, confirmed = false) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  const [before] = await tx.select().from(customers).where(eq(customers.id, connection.customerId))
  const { owner: after, warning } = await holder(tx, input)
  if (after.id === before.id) throw new AppError("Ya es el titular")
  const { owed } = await debtOf(connectionId, tx)
  confirmAll([warning, owed ? `La cuenta debe ${gs(owed)}: esa deuda queda en la cuenta, ahora a nombre de ${after.name}.` : null], confirmed)
  // El contrato era con el titular anterior (Reglamento del Usuario, art. 5)
  await tx.update(connections).set({ customerId: after.id, contractOn: null }).where(eq(connections.id, connectionId))
  await addEvent(tx, user, connectionId, "titular", `Antes, ${before.name}`)
  await record(tx, user, "conexion.titular", { connectionId, before: before.name, after: after.name })
})

export async function setStatus(tx: Tx, user: CurrentUser, connection: { id: number; status: ConnectionStatus }, status: ConnectionStatus, kind: ServiceEventKind, note: string, values: { billedFrom?: string } = {}, on?: string) {
  await tx.update(connections).set({ status, ...values }).where(eq(connections.id, connection.id))
  await addEvent(tx, user, connection.id, kind, note, on)
}
type Change = { connectionId: number; reason: string }

/** La pide el socio: no se le factura hasta que vuelva. */
export const suspendConnection = (user: CurrentUser, { connectionId, reason }: Change) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  if (connection.status !== "activa") throw new AppError("Solo se suspende una conexión activa")
  const { owed } = await debtOf(connectionId, tx)
  // Menos que eso no se puede pagar en efectivo: queda para la próxima factura
  if (owed >= CASH_STEP) throw new AppError(`Para suspender el servicio hay que estar al día: debe ${gs(owed)}`)
  await setStatus(tx, user, connection, "suspendida", "suspension", reason)
  await record(tx, user, "conexion.estado", { connectionId, before: connection.status, after: "suspendida", reason })
})

export const reactivateConnection = (user: CurrentUser, { connectionId, reason }: Change) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  if (connection.status !== "suspendida") throw new AppError("La conexión no está suspendida")
  // Los meses que estuvo suspendida no quedan como pendientes de facturar
  await setStatus(tx, user, connection, "activa", "reactivacion", reason, { billedFrom: (await currentPeriod(tx))?.period })
  await record(tx, user, "conexion.estado", { connectionId, before: connection.status, after: "activa", reason })
})

export const terminateConnection = (user: CurrentUser, { connectionId, reason }: Change, confirmed = false) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId)
  if (connection.status === "baja") throw new AppError("La conexión ya está de baja")
  const { owed } = await debtOf(connectionId, tx)
  confirmAll([owed ? `La cuenta queda debiendo ${gs(owed)}.` : null], confirmed)
  await setStatus(tx, user, connection, "baja", "baja", reason)
  await record(tx, user, "conexion.estado", { connectionId, before: connection.status, after: "baja", reason })
})

async function monthlyFee(tx: Tx, feeId: number) {
  const [fee] = await tx.select().from(fees).where(and(eq(fees.id, feeId), eq(fees.active, true)))
  if (!fee) throw new AppError("Elegí el arancel")
  if (fee.fine) throw new AppError("Una multa se factura aparte, no con el agua (Reglamento de Calidad, art. 77)")
  return fee
}

/** Algo para cobrar en la próxima factura mensual. Sin importe, lleva el del arancel. */
export const addCharge = (user: CurrentUser, { unitPrice: written, ...input }: { connectionId: number; feeId: number; quantity: number; unitPrice: number | null; note: string }) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, input.connectionId), fee = await monthlyFee(tx, input.feeId), unitPrice = written ?? fee.amount
  if (connection.status === "baja" || connection.status === "suspendida") throw new AppError(`La conexión está ${connectionLabels[connection.status].toLowerCase()}: no va a tener una próxima factura. Cobralo aparte`)
  if (!unitPrice) throw new AppError("Escribí el importe")
  const [created] = await tx.insert(charges).values({ ...input, unitPrice, userId: user.id }).returning({ id: charges.id })
  await record(tx, user, "conexion.cargo", { connectionId: input.connectionId, fee: fee.name, amount: input.quantity * unitPrice })
  return created.id
})

export const voidCharge = (user: CurrentUser, chargeId: number) => getDb().transaction(async (tx) => {
  const [charge] = await tx.update(charges).set({ voidedAt: new Date() }).where(and(eq(charges.id, chargeId), isNull(charges.documentId), isNull(charges.voidedAt))).returning()
  if (!charge) throw new AppError("Ese cargo ya no está pendiente")
  const [fee] = await tx.select().from(fees).where(eq(fees.id, charge.feeId))
  await record(tx, user, "conexion.cargo_anulado", { connectionId: charge.connectionId, fee: fee.name, amount: charge.quantity * charge.unitPrice })
})

/** Algo que se cobra todos los meses, con el precio que tenga el arancel en cada uno */
export const addService = (user: CurrentUser, input: { connectionId: number; feeId: number; fromPeriod: string; untilPeriod: string | null }) => getDb().transaction(async (tx) => {
  await lockConnection(tx, input.connectionId)
  const fee = await monthlyFee(tx, input.feeId)
  if (input.untilPeriod && input.untilPeriod < input.fromPeriod) throw new AppError("El último mes no puede ser anterior al primero")
  const [created] = await tx.insert(connectionServices).values(input).returning({ id: connectionServices.id })
  await record(tx, user, "conexion.servicio", { ...input, fee: fee.name })
  return created.id
})

/** El último mes que se cobra. Si es anterior al primero, el servicio se quita. */
export const endService = (user: CurrentUser, { serviceId, untilPeriod }: { serviceId: number; untilPeriod: string }) => getDb().transaction(async (tx) => {
  const [service] = await tx.select({ row: connectionServices, fee: fees.name }).from(connectionServices).innerJoin(fees, eq(fees.id, connectionServices.feeId)).where(eq(connectionServices.id, serviceId)).for("update", { of: connectionServices })
  if (!service) throw new AppError("Ese servicio ya no está")
  if (untilPeriod < service.row.fromPeriod) await tx.delete(connectionServices).where(eq(connectionServices.id, serviceId))
  else await tx.update(connectionServices).set({ untilPeriod }).where(eq(connectionServices.id, serviceId))
  await record(tx, user, "conexion.servicio_fin", { connectionId: service.row.connectionId, fee: service.fee })
})

export type ConnectionFilter = { text?: string; status?: ConnectionStatus | null; zoneId?: number | null; planId?: number | null; debt?: "con deuda" | "vencida" | null; page?: number }

/** Por nombre, documento, número de cuenta, medidor o dirección */
function matches(text: string) {
  const digits = text.replace(/\D/g, ""), number = numberIn(text)
  return or(
    hasWords(customers.name, text), hasWords(connections.address, text), sql`lower(${connections.meterNumber}) = lower(${text.trim()})`,
    number ? eq(connections.number, number) : undefined, digits.length >= 4 ? sql`(${customers.ruc} like ${`${digits}%`} or ${customers.identity} like ${`${digits}%`})` : undefined,
  )
}

const debts = () => {
  const today = localDate(new Date())
  return getDb().select({
    connectionId: receivables.connectionId, owed: sql<number>`sum(${owed})`.mapWith(Number).as("owed"), overdue: sql<number>`count(*) filter (where ${isOverdue(today)})`.mapWith(Number).as("overdue"),
    /** Desde cuándo debe, y qué parte es tasa ERSSAN */
    since: sql<string>`min(${receivables.dueOn})`.as("since"), fee: sql<number>`sum(${receivables.erssan} - least(${receivables.erssan}, ${receivables.paid}))`.mapWith(Number).as("fee"),
  })
    .from(receivables).where(isOwed).groupBy(receivables.connectionId).as("debts")
}

const chosen = ({ text, status, zoneId, planId, debt }: ConnectionFilter, debtors: ReturnType<typeof debts>) => and(
  text?.trim() ? matches(text) : undefined, status ? eq(connections.status, status) : undefined, zoneId ? eq(connections.zoneId, zoneId) : undefined, planId ? eq(connections.planId, planId) : undefined,
  debt === "con deuda" ? gt(debtors.owed, 0) : debt === "vencida" ? gt(debtors.overdue, 0) : undefined,
)

export async function listConnections({ page = 1, ...filter }: ConnectionFilter) {
  const debtors = debts()
  return paged(getDb().select({
    id: connections.id, number: connections.number, status: connections.status, address: connections.address, meterNumber: connections.meterNumber, customerId: customers.id, customer: customers.name, ruc: customers.ruc, dv: customers.dv,
    identityType: customers.identityType, identity: customers.identity, phone: customers.phone, zone: zones.name, plan: plans.name, metered: plans.metered, owed: sql<number>`coalesce(${debtors.owed}, 0)`.mapWith(Number), overdue: sql<number>`coalesce(${debtors.overdue}, 0)`.mapWith(Number),
  }).from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(debtors, eq(debtors.connectionId, connections.id))
    .where(chosen(filter, debtors)).orderBy(asc(connections.number)).$dynamic(), page)
}
export type ConnectionRow = Awaited<ReturnType<typeof listConnections>>["rows"][number]

/** Todo lo de cada conexión, de a tandas, para bajarlo en una planilla */
export async function* everyConnection(filter: ConnectionFilter) {
  const db = getDb(), debtors = debts()
  for (let page = 1, more = true; more; page++) {
    const { rows, hasMore } = await paged(db.select({ connection: connections, customer: customers, zone: zones.name, plan: plans.name, metered: plans.metered, owed: debtors.owed, fee: debtors.fee, since: debtors.since })
      .from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(debtors, eq(debtors.connectionId, connections.id))
      .where(chosen(filter, debtors)).orderBy(asc(connections.number)).$dynamic(), page, 500)
    const favors = await favorsOf(db, rows.map((row) => row.connection.id))
    if (rows.length) yield rows.map((row) => ({ ...row, favor: favors.get(row.connection.id) ?? 0 }))
    more = hasMore
  }
}

/** Cuántas conexiones hay de cada clase. En mora cuenta a cualquiera con algo vencido, esté como esté. */
export async function memberStats() {
  const debtors = debts(), inUse = inArray(connections.status, ["activa", "cortada"]), counting = (condition: SQL | undefined) => sql<number>`count(*) filter (where ${condition})`.mapWith(Number)
  const [row] = await getDb().select({
    active: counting(eq(connections.status, "activa")), metered: counting(and(inUse, eq(plans.metered, true))), overdue: counting(gt(debtors.overdue, 0)), cut: counting(eq(connections.status, "cortada")), requested: counting(eq(connections.status, "solicitada")),
  }).from(connections).innerJoin(plans, eq(plans.id, connections.planId)).leftJoin(debtors, eq(debtors.connectionId, connections.id))
  return row
}

/** Todo lo de una cuenta que no es plata; null si no existe */
export async function getAccount(connectionId: number) {
  const db = getDb()
  const [found] = await db.select({ connection: connections, customer: customers, zone: zones.name, plan: plans.name, metered: plans.metered, category: categories.name })
    .from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).innerJoin(categories, eq(categories.id, plans.categoryId)).where(eq(connections.id, connectionId))
  if (!found) return null
  const [events, pending, services, changes, others] = await Promise.all([
    db.select({ id: serviceEvents.id, kind: serviceEvents.kind, note: serviceEvents.note, happenedOn: serviceEvents.happenedOn, user: users.name }).from(serviceEvents).leftJoin(users, eq(users.id, serviceEvents.userId)).where(eq(serviceEvents.connectionId, connectionId)).orderBy(desc(serviceEvents.id)).limit(100),
    db.select({ id: charges.id, fee: fees.name, note: charges.note, quantity: charges.quantity, unitPrice: charges.unitPrice, createdAt: charges.createdAt }).from(charges).innerJoin(fees, eq(fees.id, charges.feeId)).where(and(eq(charges.connectionId, connectionId), isNull(charges.documentId), isNull(charges.voidedAt))).orderBy(asc(charges.id)),
    db.select({ id: connectionServices.id, feeId: fees.id, fee: fees.name, amount: fees.amount, fromPeriod: connectionServices.fromPeriod, untilPeriod: connectionServices.untilPeriod }).from(connectionServices).innerJoin(fees, eq(fees.id, connectionServices.feeId)).where(eq(connectionServices.connectionId, connectionId)).orderBy(asc(connectionServices.id)),
    db.select().from(meterChanges).where(eq(meterChanges.connectionId, connectionId)).orderBy(desc(meterChanges.id)),
    db.select({ id: connections.id, number: connections.number, address: connections.address, status: connections.status }).from(connections).where(and(eq(connections.customerId, found.customer.id), ne(connections.id, connectionId))).orderBy(asc(connections.number)),
  ])
  return { ...found, events, charges: pending, services, meterChanges: changes, others }
}
export type Account = NonNullable<Awaited<ReturnType<typeof getAccount>>>

/** Para elegir a alguien que ya está en el padrón */
export const findCustomers = (text: string) => {
  const digits = text.replace(/\D/g, "")
  return getDb().select({ id: customers.id, name: customers.name, ruc: customers.ruc, dv: customers.dv, identityType: customers.identityType, identity: customers.identity }).from(customers)
    .where(or(hasWords(customers.name, text), digits.length >= 4 ? sql`(${customers.ruc} like ${`${digits}%`} or ${customers.identity} like ${`${digits}%`})` : undefined)).orderBy(asc(customers.name)).limit(10)
}

