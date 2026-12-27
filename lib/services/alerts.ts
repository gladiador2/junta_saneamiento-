import { and, eq, isNull, min } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, readings } from "@/lib/db/schema"
import { daysAfter, formatDateTime, formatDay, localDate } from "@/lib/domain/dates"
import { adminOnly, bookkeepers, counted, readers, staff, viewers, type Role } from "@/lib/domain/labels"
import { formatPercent, gs } from "@/lib/domain/money"
import { periodName, shiftPeriod } from "@/lib/domain/periods"
import { countUnbilled } from "./billing"
import { cashBalance } from "./cash"
import { listPlans } from "./catalog"
import { erssanStatement } from "./erssan"
import { currentPeriod, listPeriods } from "./periods"
import { countUnread } from "./readings"
import { getSettings, missingData, type Settings } from "./settings"
import { pendingSummary } from "./transmission"

export type Alert = { title: string; detail: string; href: string }

/** Desde la lectura hasta emitir la factura (Reglamento de Calidad, art. 75) */
const BILLING_DAYS = 10
async function billingDeadline(period: string, today: string) {
  const [{ first }] = await getDb().select({ first: min(readings.readOn) }).from(readings).where(and(eq(readings.period, period), isNull(readings.documentId)))
  if (!first) return ""
  const limit = daysAfter(first, BILLING_DAYS)
  return today > limit ? `: los ${BILLING_DAYS} días desde la lectura terminaron el ${formatDay(limit)}` : `: hay ${BILLING_DAYS} días desde la lectura, hasta el ${formatDay(limit)}`
}

async function periodAlerts(role: Role, today: string): Promise<Alert[]> {
  const current = await currentPeriod()
  if (!current) return staff.includes(role) ? [{ title: "Todavía no hay un período abierto", detail: "abrí el primer mes para cargar lecturas y facturar", href: "/lecturas" }] : []
  if (today <= current.endsOn) return []
  const name = periodName(current.period), ended = `y el período terminó el ${formatDay(current.endsOn)}`, unread = await countUnread(current.period)
  if (unread) return [{ title: `Lecturas de ${name}`, detail: `${unread === 1 ? "falta" : "faltan"} ${counted(unread, "lectura", "lecturas")} ${ended}`, href: "/lecturas?ver=pendientes" }]
  const unbilled = staff.includes(role) ? await countUnbilled(current.period) : 0
  return unbilled ? [{ title: `Facturas de ${name}`, detail: `falta emitir ${counted(unbilled, "factura", "facturas")} ${ended}${await billingDeadline(current.period, today)}`, href: "/lecturas?paso=emitir" }] : []
}

async function sifenAlerts({ sifenSending }: Settings): Promise<Alert[]> {
  const { count, rejected, oldest, late } = await pendingSummary()
  const waiting = () => `${counted(count, "comprobante espera", "comprobantes esperan")} desde el ${formatDateTime(oldest!)}: el plazo es de 72 horas`
  return [
    ...(rejected ? [{ title: "Rechazados por la DNIT", detail: `${counted(rejected, "comprobante", "comprobantes")} para corregir y reenviar`, href: "/comprobantes?estado=rechazado" }] : []),
    ...(late ? [sifenSending ? { title: "Sin respuesta de la DNIT", detail: waiting(), href: "/comprobantes?estado=pendiente" } : { title: "Envío a la DNIT apagado", detail: waiting(), href: "/ajustes?seccion=sifen" }] : []),
  ]
}

async function erssanAlerts(today: string): Promise<Alert[]> {
  const month = shiftPeriod(today.slice(0, 7), -1), { pending, previous, dueOn } = await erssanStatement(month), left = pending + previous
  return left > 0 ? [{ title: `Tasa ERSSAN de ${periodName(month)}`, detail: `falta depositar ${gs(left)}: ${today > dueOn ? "venció" : "vence"} el ${formatDay(dueOn)}`, href: `/contabilidad?seccion=erssan&mes=${month}` }] : []
}

async function cashAlerts({ cashLimit }: Settings): Promise<Alert[]> {
  const cash = cashLimit ? await cashBalance() : 0
  return cash > cashLimit ? [{ title: "Mucho efectivo en la caja", detail: `hay ${gs(cash)} y el límite es ${gs(cashLimit)}: llevalo al banco`, href: "/cobros/arqueo" }] : []
}

/** Lo que cada uno tiene que mirar hoy, para no enterarse tarde. */
export async function listAlerts(role: Role): Promise<Alert[]> {
  const today = localDate(new Date()), junta = await getSettings(), missing = missingData(junta)
  const groups = await Promise.all([
    adminOnly.includes(role) && missing.length ? [{ title: "Datos para facturar", detail: `falta completar: ${missing.join(", ")}`, href: "/ajustes" }] : [],
    viewers.includes(role) ? sifenAlerts(junta) : [],
    viewers.includes(role) ? cashAlerts(junta) : [],
    readers.includes(role) ? periodAlerts(role, today) : [],
    bookkeepers.includes(role) ? erssanAlerts(today) : [],
  ])
  return groups.flat()
}

/** Con qué reglas salen las facturas: las que trae una junta nueva pueden no ser las suyas */
const billedWith = ({ vatRegime, erssanRate, lateRate }: Settings) =>
  `${vatRegime === "gravada" ? "con 10 % de IVA" : "exoneradas de IVA"}, ${erssanRate ? `con ${formatPercent(erssanRate)} de` : "sin"} tasa ERSSAN y ${lateRate ? `con ${formatPercent(lateRate)} anual de` : "sin"} mora`

/** `href`: null si le toca a otro */
export type Step = { title: string; detail: string; href: string | null; done: boolean }
/** Qué falta para emitir las primeras facturas. Nada, si ya se emitieron. */
export async function firstSteps(role: Role): Promise<Step[]> {
  const periods = await listPeriods()
  if (periods.some((row) => row.documents > 0)) return []
  const [junta, plans, members] = await Promise.all([getSettings(), listPlans(periods[0]?.period ?? localDate(new Date()).slice(0, 7)), getDb().$count(connections)])
  const missing = missingData(junta), priced = plans.some(({ active, rate }) => active && rate)
  const step = (roles: Role[], title: string, href: string, done: boolean, detail: string) => ({ title, detail, href: roles.includes(role) ? href : null, done })
  return [
    step(adminOnly, "Datos de la junta", "/ajustes", !missing.length, missing.length ? `Falta completar: ${missing.join(", ")}` : "Están los que pide la DNIT"),
    // Antes que los precios y los socios: así los dos valen desde ese mes
    step(staff, "Primer período", "/lecturas", periods.length > 0, periods.length ? `${periodName(periods[0].period)}, abierto` : "El mes que se va a leer y facturar"),
    step(adminOnly, "Planes y precios", "/aranceles", priced, "Con medidor, sin medidor, consumo mínimo y servicios"),
    step(staff, "Socios y conexiones", "/socios", members > 0, members ? counted(members, "conexión cargada", "conexiones cargadas") : "De a uno, o todos juntos desde una planilla"),
    step(adminOnly, "Envío a la DNIT", "/ajustes?seccion=sifen", junta.sifenSending, junta.sifenSending ? "Encendido" : "El certificado y el CSC. Puede ser después: hay 72 horas para enviar cada comprobante"),
    step(staff, "Primeras facturas", "/lecturas?paso=emitir", false, `Con las lecturas cargadas. Van ${billedWith(junta)}: se cambia en Ajustes`),
  ]
}
