import { and, asc, count, desc, eq, gt, gte, lte, ne, sql } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import { getDb, type Db, type Tx } from "@/lib/db"
import { categories, connections, documents, fees, minimumRates, planRates, plans, zones } from "@/lib/db/schema"
import type { Minimum, Rate } from "@/lib/domain/bill"
import { localDate } from "@/lib/domain/dates"
import type { MinimumMode } from "@/lib/domain/labels"
import { formatM3, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { plainText } from "@/lib/domain/words"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { difference, record } from "./audit"
import { skipFines } from "./receivables"

type Database = Db | Tx
type PlanRate = typeof planRates.$inferSelect
type General = typeof minimumRates.$inferSelect | null

/** El consumo mínimo general que rige en un período */
export async function generalMinimum(period: string, db: Database = getDb()): Promise<General> {
  const [row] = await db.select().from(minimumRates).where(lte(minimumRates.fromPeriod, period)).orderBy(desc(minimumRates.fromPeriod)).limit(1)
  return row ?? null
}

/** El que le toca a un plan: el general, el suyo o ninguno. El modo es siempre el general. */
export function minimumOf(rate: Pick<PlanRate, "minimumUse" | "minimumM3" | "minimumAmount">, general: General): Minimum | null {
  if (!general?.enabled || rate.minimumUse === "ninguno") return null
  return rate.minimumUse === "propio" ? { mode: general.mode, m3: rate.minimumM3, amount: rate.minimumAmount } : { mode: general.mode, m3: general.m3, amount: general.amount }
}

export type CurrentRate = { rate: Rate; minimum: Minimum | null }
const priceOf = ({ amount, includedM3, excessPrice }: PlanRate): Rate => ({ amount, includedM3, excessPrice })

/** El precio de cada plan en un período. Un plan sin precio todavía no está. */
export async function ratesFor(period: string, db: Database = getDb()): Promise<Map<number, CurrentRate>> {
  const rows = await db.selectDistinctOn([planRates.planId]).from(planRates).where(lte(planRates.fromPeriod, period)).orderBy(planRates.planId, desc(planRates.fromPeriod)), general = await generalMinimum(period, db)
  return new Map(rows.map((row) => [row.planId, { rate: priceOf(row), minimum: minimumOf(row, general) }]))
}
export const rateFor = async (planId: number, period: string, db: Database = getDb()) => (await ratesFor(period, db)).get(planId) ?? null

export async function listPlans(period: string) {
  const db = getDb()
  const [rows, rates, current, used] = await Promise.all([
    db.select({ id: plans.id, name: plans.name, categoryId: plans.categoryId, category: categories.name, metered: plans.metered, active: plans.active }).from(plans).innerJoin(categories, eq(categories.id, plans.categoryId)).orderBy(desc(plans.metered), asc(plans.id)),
    db.select().from(planRates).orderBy(asc(planRates.fromPeriod)),
    ratesFor(period),
    db.select({ planId: connections.planId, count: count() }).from(connections).where(ne(connections.status, "baja")).groupBy(connections.planId),
  ])
  return rows.map((plan) => {
    const own = rates.filter((rate) => rate.planId === plan.id)
    return { ...plan, connections: used.find((row) => row.planId === plan.id)?.count ?? 0, rate: current.get(plan.id)?.rate ?? null, minimum: current.get(plan.id)?.minimum ?? null, stored: own.findLast((rate) => rate.fromPeriod <= period) ?? null, upcoming: own.filter((rate) => rate.fromPeriod > period) }
  })
}
export type PlanRow = Awaited<ReturnType<typeof listPlans>>[number]

/** Los nombres se comparan sin mayúsculas: «Centro» y «CENTRO» son la misma zona para quien los lee. */
async function requireFreeName(tx: Tx, table: PgTable & { id: PgColumn; name: PgColumn }, name: string, id = 0) {
  const [taken] = await tx.select({ id: table.id }).from(table).where(and(sql`lower(${table.name}) = lower(${name})`, ne(table.id, id))).limit(1)
  if (taken) throw new AppError(`«${name}» ya existe`)
}

export type PlanInput = { id?: number; name: string; categoryId: number; metered: boolean; active: boolean }
async function putPlan(tx: Tx, user: CurrentUser, { id, ...input }: PlanInput) {
  await requireFreeName(tx, plans, input.name, id)
  const [category] = await tx.select().from(categories).where(eq(categories.id, input.categoryId))
  if (!category) throw new AppError("Elegí la categoría")
  if (!id) {
    const [created] = await tx.insert(plans).values(input).returning({ id: plans.id })
    await record(tx, user, "plan.alta", { planId: created.id, name: input.name, metered: input.metered, category: category.name })
    return created.id
  }
  const [before] = await tx.select({ name: plans.name, category: categories.name, metered: plans.metered, active: plans.active }).from(plans).innerJoin(categories, eq(categories.id, plans.categoryId)).where(eq(plans.id, id)).for("update", { of: plans })
  if (!before) throw new AppError("El plan no existe")
  if (before.metered !== input.metered && await tx.$count(planRates, eq(planRates.planId, id))) throw new AppError("Un plan con precios no cambia entre con y sin medidor: creá otro y pasá las conexiones")
  const changes = difference(before, { name: input.name, category: category.name, active: input.active })
  await tx.update(plans).set(input).where(eq(plans.id, id))
  if (changes) await record(tx, user, "plan.cambio", { planId: id, plan: before.name, ...changes })
  return id
}
export const savePlan = (user: CurrentUser, input: PlanInput) => getDb().transaction((tx) => putPlan(tx, user, input))

/** Como piso, el mínimo es una rebaja para quien gasta poco: si costara más que el plan, quien gasta menos pagaría más. */
function checkFloor(plan: string, rate: Rate, minimum: Minimum | null) {
  if (minimum?.mode !== "piso") return
  if (minimum.amount > rate.amount) throw new AppError(`El consumo mínimo (${gs(minimum.amount)}) no puede costar más que el plan ${plan} (${gs(rate.amount)}): quien gasta menos agua pagaría más`)
  if (minimum.m3 > rate.includedM3) throw new AppError(`El consumo mínimo (${formatM3(minimum.m3)}) no puede cubrir más que el plan ${plan} (${formatM3(rate.includedM3)}): quien gasta menos agua pagaría más`)
}

/** Avisa si ya se facturó algo del período: queda con un precio y lo que falte, con otro. */
async function issuedWarning(tx: Tx, fromPeriod: string, planId?: number) {
  const [row] = await tx.select({ period: sql<string | null>`max(${documents.period})` }).from(documents).innerJoin(connections, eq(connections.id, documents.connectionId))
    .where(and(gte(documents.period, fromPeriod), sql`${documents.status} not in ('cancelado', 'inutilizado')`, planId ? eq(connections.planId, planId) : undefined))
  return row.period ? `Ya hay facturas emitidas de ${periodName(row.period)}: esas no cambian, y las que falten van a salir con el precio nuevo.` : null
}

export type RateInput = Omit<PlanRate, "id">
async function putRate(tx: Tx, user: CurrentUser, input: RateInput, confirmed: boolean) {
  const [plan] = await tx.select().from(plans).where(eq(plans.id, input.planId)).for("update")
  if (!plan) throw new AppError("El plan no existe")
  // Sin medidor no hay m³ que contar
  const values = plan.metered ? input : { ...input, includedM3: 0, excessPrice: 0 }
  if (plan.metered) checkFloor(plan.name, values, minimumOf(values, await generalMinimum(values.fromPeriod, tx)))
  confirmAll([await issuedWarning(tx, values.fromPeriod, plan.id)], confirmed)
  await tx.insert(planRates).values(values).onConflictDoUpdate({ target: [planRates.planId, planRates.fromPeriod], set: values })
  await record(tx, user, "plan.precio", { ...values, name: plan.name, metered: plan.metered })
}
export const savePlanRate = (user: CurrentUser, input: RateInput, confirmed = false) => getDb().transaction((tx) => putRate(tx, user, input, confirmed))

/** Un plan nuevo nace con su precio: sin uno, a quien lo tenga no se le puede facturar. */
export const createPlan = (user: CurrentUser, { name, categoryId, metered, ...rate }: Omit<PlanInput, "id" | "active"> & Omit<RateInput, "planId">) => getDb().transaction(async (tx) => {
  const planId = await putPlan(tx, user, { name, categoryId, metered, active: true })
  await putRate(tx, user, { planId, ...rate }, false)
  return planId
})

/** Quita un precio que todavía no se usó. */
export const removePlanRate = (user: CurrentUser, rateId: number) => getDb().transaction(async (tx) => {
  const [row] = await tx.select({ rate: planRates, plan: plans.name }).from(planRates).innerJoin(plans, eq(plans.id, planRates.planId)).where(eq(planRates.id, rateId)).for("update")
  if (!row) throw new AppError("Ese precio ya no está")
  if (await tx.$count(planRates, eq(planRates.planId, row.rate.planId)) === 1) throw new AppError("Es el único precio del plan: corregilo en vez de quitarlo")
  if (await issuedWarning(tx, row.rate.fromPeriod, row.rate.planId)) throw new AppError("Ya hay facturas emitidas con ese precio")
  await tx.delete(planRates).where(eq(planRates.id, rateId))
  await record(tx, user, "plan.precio_quitado", { planId: row.rate.planId, name: row.plan, fromPeriod: row.rate.fromPeriod })
})

export const saveMinimum = (user: CurrentUser, input: { fromPeriod: string; enabled: boolean; mode: MinimumMode; m3: number; amount: number }, confirmed = false) => getDb().transaction(async (tx) => {
  const candidate = { id: 0, ...input }
  if (input.enabled) {
    const metered = await tx.select({ name: plans.name, rate: planRates }).from(planRates).innerJoin(plans, eq(plans.id, planRates.planId)).where(and(eq(plans.metered, true), eq(plans.active, true))).orderBy(asc(planRates.planId), desc(planRates.fromPeriod))
    // De cada plan, el precio que rige al empezar y los que ya están cargados para después
    const applied = metered.filter(({ rate }, at) => rate.fromPeriod > input.fromPeriod || metered.findIndex((other) => other.rate.planId === rate.planId && other.rate.fromPeriod <= input.fromPeriod) === at)
    for (const { name, rate } of applied) checkFloor(name, priceOf(rate), minimumOf(rate, candidate))
  }
  confirmAll([await issuedWarning(tx, input.fromPeriod)], confirmed)
  await tx.insert(minimumRates).values(input).onConflictDoUpdate({ target: minimumRates.fromPeriod, set: input })
  await record(tx, user, "minimo.cambio", input)
})
export const listMinimums = () => getDb().select().from(minimumRates).orderBy(desc(minimumRates.fromPeriod))

export type FeeInput = Omit<typeof fees.$inferSelect, "id">
export const listFees = () => getDb().select().from(fees).orderBy(asc(fees.name))
export type FeeRow = Awaited<ReturnType<typeof listFees>>[number]

/** Lo que se cobra solo por cada factura vencida sin pagar */
export const unpaidFines = (db: Db | Tx) => db.select().from(fees).where(and(eq(fees.moment, "mora"), eq(fees.active, true), gt(fees.amount, 0))).orderBy(asc(fees.name))
const isCharged = ({ moment, active, amount }: Pick<FeeInput, "moment" | "active" | "amount">) => moment === "mora" && active && amount > 0
const FINE_WARNING = "Se cobra sola, una vez por cada factura del mes que siga impaga al emitir la siguiente; lo que ya está vencido hoy no la lleva. La Ley 1614/2000 (art. 84) deja las multas a los usuarios en manos de ERSSAN: antes de usarla, que la apruebe la asamblea, y consultala con ERSSAN."

/** Un arancel por cambiar el nombre de la cuenta: el Reglamento del Usuario no deja cobrarlo */
const chargesHolder = ({ name, active, amount }: Pick<FeeInput, "name" | "active" | "amount">) => active && amount > 0 && /\btitular/.test(plainText(name))

export const saveFee = (user: CurrentUser, { id, ...input }: FeeInput & { id?: number }, confirmed = false) => getDb().transaction(async (tx) => {
  // Una multa y el medidor que destruyó el socio nunca van con la factura del mes
  const values: FeeInput = input.fine || input.moment === "mora" ? { ...input, fine: true, billing: "aparte", erssan: false } : input.moment === "medidor" ? { ...input, billing: "aparte", erssan: false } : input
  if (values.fine && (values.moment === "corte" || values.moment === "reconexion")) throw new AppError("Lo que se propone al cortar o al reconectar va con la factura del mes, y ahí no puede ir una multa (Reglamento de Calidad, art. 77)")
  await requireFreeName(tx, fees, values.name, id)
  const [before] = id ? await tx.select().from(fees).where(eq(fees.id, id)).for("update") : []
  if (id && !before) throw new AppError("El arancel no existe")
  const starts = isCharged(values) && !(before && isCharged(before))
  confirmAll([
    values.erssan && !before?.erssan ? "La tasa ERSSAN se calcula solo sobre el servicio regulado: no entran la conexión, la desconexión, la reconexión, los medidores ni las multas." : null, starts ? FINE_WARNING : null,
    chargesHolder(values) && !(before && chargesHolder(before)) ? "Por el cambio de titular no se puede cobrar nada: el trámite es gratis (Reglamento del Usuario, art. 5). Lo que sí se puede pedir es que el inmueble no tenga deudas." : null,
  ], confirmed)
  // No es para atrás, salvo que ya se estuviera cobrando otra igual
  if (starts && !(await unpaidFines(tx)).length) await skipFines(tx, localDate(new Date()))
  if (!before) {
    const [created] = await tx.insert(fees).values(values).returning({ id: fees.id })
    await record(tx, user, "arancel.alta", { feeId: created.id, ...values })
    return created.id
  }
  const changes = difference(before, values)
  if (changes) {
    await tx.update(fees).set(values).where(eq(fees.id, before.id))
    await record(tx, user, "arancel.cambio", { feeId: before.id, fee: before.name, ...changes })
  }
  return before.id
})

const saveNamed = (table: typeof zones | typeof categories, action: "zona.cambio" | "categoria.cambio") => (user: CurrentUser, { id, name }: { id?: number; name: string }) => getDb().transaction(async (tx) => {
  await requireFreeName(tx, table, name, id)
  const [before] = id ? await tx.select().from(table).where(eq(table.id, id)) : []
  if (id && !before) throw new AppError("Ya no existe")
  if (before?.name === name) return before.id
  const [saved] = id ? await tx.update(table).set({ name }).where(eq(table.id, id)).returning() : await tx.insert(table).values({ name }).returning()
  await record(tx, user, action, { name, before: before?.name })
  return saved.id
})
export const saveZone = saveNamed(zones, "zona.cambio")
export const saveCategory = saveNamed(categories, "categoria.cambio")
export const listZones = () => getDb().select({ id: zones.id, name: zones.name, connections: count(connections.id) }).from(zones).leftJoin(connections, and(eq(connections.zoneId, zones.id), ne(connections.status, "baja"))).groupBy(zones.id).orderBy(asc(zones.name))
export const listCategories = () => getDb().select({ id: categories.id, name: categories.name, plans: count(plans.id) }).from(categories).leftJoin(plans, eq(plans.categoryId, categories.id)).groupBy(categories.id).orderBy(asc(categories.name))
