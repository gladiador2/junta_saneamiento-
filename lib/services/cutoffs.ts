import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { charges, connections, customers, cutoffNotices, fees, receivables, zones } from "@/lib/db/schema"
import { daysAfter, formatDay, localDate } from "@/lib/domain/dates"
import { connectionLabels, counted, overdueText, type FeeMoment } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { lockConnection, setStatus } from "./customers"
import { closeNotice, openNotice, pendingNotice } from "./notices"
import { currentPeriod } from "./periods"
import { debtOf, isOwed, lateOf, overdueCount, overdueSum, pendingDebts, serviceSum } from "./receivables"
import { getSettings, type Settings } from "./settings"

/** En qué paso está una cuenta morosa. `en plazo`: se le avisó y todavía no venció. */
export type CutStage = "avisar" | "en plazo" | "cortar" | "cortada"
const today = () => localDate(new Date())

/** Las que deben tantas facturas como para cortarles, y las que ya están cortadas */
export async function listCutoffs({ day = today(), zoneId }: { day?: string; zoneId?: number | null } = {}) {
  const db = getDb(), { cutInvoices } = await getSettings(db)
  const debts = db.select({ connectionId: receivables.connectionId, invoices: overdueCount(day).as("late_invoices"), overdue: overdueSum(day).as("late_sum"), service: serviceSum(day).as("late_service") }).from(receivables).where(isOwed).groupBy(receivables.connectionId).as("debts")
  const rows = await db.select({
    connectionId: connections.id, number: connections.number, status: connections.status, address: connections.address, reference: connections.reference, meterNumber: connections.meterNumber, customer: customers.name, phone: customers.phone, zone: zones.name,
    invoices: debts.invoices, overdue: debts.overdue, /** De lo vencido, lo que cuenta para el corte */ service: debts.service, noticeId: cutoffNotices.id, /** La factura con la que se le avisó */ noticeBill: cutoffNotices.documentId, issuedOn: cutoffNotices.issuedOn, cutOn: cutoffNotices.cutOn,
  }).from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId))
    .leftJoin(debts, eq(debts.connectionId, connections.id)).leftJoin(cutoffNotices, and(eq(cutoffNotices.connectionId, connections.id), isNull(cutoffNotices.closedOn)))
    .where(and(or(eq(connections.status, "cortada"), and(eq(connections.status, "activa"), isNotNull(debts.connectionId))), zoneId ? eq(connections.zoneId, zoneId) : undefined)).orderBy(asc(zones.name), asc(connections.number))
  return rows.map((row) => ({ ...row, invoices: row.invoices ?? 0, overdue: row.overdue ?? 0, service: row.service ?? 0 })).filter((row) => row.status === "cortada" || row.invoices >= cutInvoices)
    .map((row) => ({ ...row, stage: (row.status === "cortada" ? "cortada" : !row.cutOn ? "avisar" : row.cutOn > day ? "en plazo" : "cortar") satisfies CutStage as CutStage }))
}
export type CutoffRow = Awaited<ReturnType<typeof listCutoffs>>[number]

/** Lo que debe una cuenta, si alcanza para cortarle */
async function requireOverdue(tx: Tx, connectionId: number, { cutInvoices }: Settings, day: string) {
  const debt = await debtOf(connectionId, tx, day)
  if (debt.invoices < cutInvoices) throw new AppError(`Tiene ${counted(debt.invoices, "factura vencida", "facturas vencidas")} y para cortar hacen falta ${cutInvoices}`)
  return debt
}

/** Intima a pagar y avisa el corte en un papel aparte: el plazo corre desde `day`, cuando se entrega (Reglamento de Calidad, art. 81). La que no corresponde queda afuera con su motivo. */
export async function issueNotices(user: CurrentUser, { connectionIds, day = today() }: { connectionIds: number[]; day?: string }) {
  const result = { issued: 0, noticeIds: [] as number[], skipped: [] as { connectionId: number; reason: string }[] }
  for (const connectionId of new Set(connectionIds)) {
    try {
      result.noticeIds.push(await getDb().transaction(async (tx) => {
        const connection = await lockConnection(tx, connectionId), junta = await getSettings(tx), previous = await pendingNotice(tx, connectionId)
        if (connection.status !== "activa") throw new AppError(`La conexión está ${connectionLabels[connection.status].toLowerCase()}`)
        if (previous) throw new AppError(`Ya tiene un aviso, del ${formatDay(previous.issuedOn)}`)
        const { overdue, invoices, service } = await requireOverdue(tx, connectionId, junta, day), late = (await pendingDebts(connectionId, tx)).reduce((sum, row) => sum + lateOf(row, junta, day), 0)
        return openNotice(tx, user, { connectionId, issuedOn: day, cutOn: daysAfter(day, junta.cutNoticeDays), invoices, debt: service, late, others: overdue - service })
      }))
      result.issued++
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error)
      result.skipped.push({ connectionId, reason: error instanceof AppError ? error.message : "No se pudo avisar: intentá de nuevo" })
    }
  }
  return result
}

/** Lo que va en los avisos impresos */
export async function getNotices(noticeIds: number[]) {
  if (!noticeIds.length) return []
  return getDb().select({ notice: cutoffNotices, number: connections.number, address: connections.address, reference: connections.reference, meterNumber: connections.meterNumber, customer: customers.name, zone: zones.name })
    .from(cutoffNotices).innerJoin(connections, eq(connections.id, cutoffNotices.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId))
    .where(inArray(cutoffNotices.id, noticeIds)).orderBy(asc(zones.name), asc(connections.number))
}

export const cancelNotice = (user: CurrentUser, { connectionId, reason }: { connectionId: number; reason: string }) => getDb().transaction(async (tx) => {
  await lockConnection(tx, connectionId)
  const notice = await pendingNotice(tx, connectionId)
  if (!notice) throw new AppError("No tiene un aviso pendiente")
  await closeNotice(tx, notice.id, today())
  await record(tx, user, "corte.aviso_anulado", { connectionId, reason })
})

/** Los aranceles que se proponen al cortar o al reconectar */
export const proposedFees = (moment: FeeMoment) => getDb().select({ id: fees.id, name: fees.name, amount: fees.amount }).from(fees).where(and(eq(fees.moment, moment), eq(fees.active, true))).orderBy(asc(fees.name))

export type ChosenFee = { feeId: number; amount: number }
/** Van en la próxima factura */
async function chargeFees(tx: Tx, user: CurrentUser, connectionId: number, chosen: ChosenFee[]) {
  const billed = chosen.filter(({ amount }) => amount > 0)
  if (!billed.length) return
  const found = await tx.select({ id: fees.id }).from(fees).where(and(inArray(fees.id, billed.map(({ feeId }) => feeId)), eq(fees.fine, false)))
  if (found.length !== new Set(billed.map(({ feeId }) => feeId)).size) throw new AppError("Elegí los aranceles de nuevo: alguno cambió")
  await tx.insert(charges).values(billed.map(({ feeId, amount }) => ({ connectionId, feeId, unitPrice: amount, userId: user.id })))
}

export const cutService = (user: CurrentUser, { connectionId, day = today(), fees }: { connectionId: number; day?: string; fees: ChosenFee[] }) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId), junta = await getSettings(tx), notice = await pendingNotice(tx, connectionId)
  if (connection.status !== "activa") throw new AppError(`La conexión está ${connectionLabels[connection.status].toLowerCase()}`)
  if (!notice) throw new AppError(`Antes de cortar hay que entregar el aviso${junta.cutNoticeDays ? ` y esperar ${counted(junta.cutNoticeDays, "día", "días")}` : ""}`)
  if (notice.cutOn > day) throw new AppError(`Tiene plazo para pagar: se puede cortar desde el ${formatDay(notice.cutOn)}`)
  const { overdue, invoices, service } = await requireOverdue(tx, connectionId, junta, day)
  await setStatus(tx, user, connection, "cortada", "corte", `Debía ${gs(overdue)} en ${overdueText(invoices, overdue - service)}`, {}, day)
  await closeNotice(tx, notice.id, day)
  await chargeFees(tx, user, connectionId, fees)
  await record(tx, user, "corte.realizado", { connectionId, debt: overdue })
})

export const reconnect = (user: CurrentUser, { connectionId, day = today(), reason, fees }: { connectionId: number; day?: string; reason: string; fees: ChosenFee[] }) => getDb().transaction(async (tx) => {
  const connection = await lockConnection(tx, connectionId), junta = await getSettings(tx)
  if (connection.status !== "cortada") throw new AppError("La conexión no está cortada")
  const { overdue } = await debtOf(connectionId, tx, day)
  if (overdue && user.role !== "administrador") throw new AppError(`Todavía debe ${gs(overdue)}: con deuda, solo un administrador puede autorizar la reconexión`)
  if (overdue && !reason) throw new AppError("Escribí el motivo para reconectar con deuda")
  // Si durante el corte no se cobra nada, esos meses no quedan como pendientes de facturar
  const billedFrom = junta.cutCharge === "nada" ? (await currentPeriod(tx))?.period : undefined
  await setStatus(tx, user, connection, "activa", "reconexion", [overdue ? `Con una deuda de ${gs(overdue)}` : "", reason].filter(Boolean).join(". "), { billedFrom }, day)
  await chargeFees(tx, user, connectionId, fees)
  await record(tx, user, "corte.reconexion", { connectionId, debt: overdue, reason })
})
