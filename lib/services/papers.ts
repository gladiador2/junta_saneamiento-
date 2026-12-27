import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { charges, connections, customers, documents, fees, receivables, settings } from "@/lib/db/schema"
import type { Cost } from "@/lib/domain/bill"
import { CASH_STEP } from "@/lib/domain/billing"
import { BLANK, CONTRACT, contractProblem, waterPlace, type ContractValues } from "@/lib/domain/contract"
import { dayInWords, localDate } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { identification } from "@/lib/domain/identity"
import { accountCode, counted, INVOICE, memberStatuses, voidStatuses, type CutCharge } from "@/lib/domain/labels"
import { costText, formatPercent, gs } from "@/lib/domain/money"
import { isOverdue } from "@/lib/domain/receivable"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { lockConnection, type Account } from "./customers"
import { damagesOf } from "./meters"
import { costsAt } from "./notices"
import { debtOf, isOwed, lateOf, openDebts, overdueSum, pendingDebts } from "./receivables"
import { getSettings } from "./settings"

const today = () => localDate(new Date())

/** El contrato que usa la junta: el que trae el sistema, o el suyo */
export async function getContract() {
  const [row] = await getDb().select({ contract: settings.contract }).from(settings)
  return { text: row?.contract ?? CONTRACT, own: Boolean(row?.contract) }
}

/** Cambia el texto del contrato. Vacío, o igual al original, vuelve al que trae el sistema. */
export async function saveContract(user: CurrentUser, written: string) {
  const text = written.split(/\r?\n/).map((line) => line.trimEnd()).join("\n").trim(), problem = contractProblem(text), contract = !text || text === CONTRACT ? null : text
  if (problem) throw new AppError(problem)
  await getDb().transaction(async (tx) => {
    const [before] = await tx.select({ contract: settings.contract }).from(settings).for("update")
    if (before.contract === contract) return
    await tx.update(settings).set({ contract })
    await record(tx, user, "junta.contrato", { own: contract !== null, words: contract?.split(/\s+/).length ?? 0 })
  })
}

/** Qué día firmó el contrato el titular; null si se anotó por error. */
export const signContract = (user: CurrentUser, { connectionId, signedOn }: { connectionId: number; signedOn: string | null }) => getDb().transaction(async (tx) => {
  if (signedOn && signedOn > today()) throw new AppError("La fecha de la firma es futura")
  const connection = await lockConnection(tx, connectionId)
  if (connection.contractOn === signedOn) return
  await tx.update(connections).set({ contractOn: signedOn }).where(eq(connections.id, connectionId))
  await record(tx, user, "conexion.contrato", { connectionId, signedOn })
})

const NOT_CHARGED = "hoy no se cobra", FREE = "sin costo"
const cutCharged: Record<CutCharge, string> = { minimo: "se factura el consumo mínimo", plan: "se factura solo el importe fijo del plan", nada: "no se factura nada" }
/** Un dato escrito a mano que va a quedar en medio de una frase */
const phrase = (text: string) => text.replace(/\s*\n\s*/g, ", ").replace(/[\s.,;]+$/, "") || undefined
/** Con un solo arancel alcanza con su importe */
const costs = (list: Cost[], none: string) => (list.length > 1 ? list.map(costText).join(" · ") : !list.length ? none : list[0].total ? gs(list[0].total) : "a determinar")

/** Con qué se llena el contrato de una cuenta, con lo que rige hoy; sin cuenta, uno para completar a mano. */
export async function contractValues(account: Account | null): Promise<ContractValues> {
  const junta = await getSettings(), { corte, reconexion, medidor, mora } = await costsAt(["corte", "reconexion", "medidor", "mora"]), document = account && (account.customer.ruc || account.customer.identity) ? identification(account.customer) : null
  return {
    junta: junta.legalName, ruc_junta: `${junta.ruc}-${junta.dv}`, direccion_junta: phrase([junta.address, junta.cityName].filter(Boolean).join(", ")), ciudad: junta.cityName || undefined,
    documento: document ?? `C.I. o RUC N.º ${BLANK}`,
    ...(account && {
      socio: account.customer.name, cuenta: accountCode(junta.accountPrefix, account.connection.number), direccion: phrase(account.connection.address), zona: account.zone, categoria: account.category, plan: account.plan,
      medidor: account.metered ? account.connection.meterNumber ?? undefined : "sin medidor, con cuota fija", fecha: dayInWords(account.connection.contractOn ?? today()),
    }),
    dias_pago: counted(junta.dueDays, "día", "días"), facturas_corte: counted(junta.cutInvoices, "factura vencida", "facturas vencidas"), dias_aviso: counted(junta.cutNoticeDays, "día", "días"), tasa_erssan: formatPercent(junta.erssanRate),
    mora: junta.lateRate ? `${formatPercent(junta.lateRate)} anual por los días de atraso${junta.lateGraceDays ? `, después de ${counted(junta.lateGraceDays, "día", "días")} de gracia` : ""}` : NOT_CHARGED,
    multa: costs(mora.filter((fee) => fee.total), NOT_CHARGED), costo_corte: costs(corte, FREE), costo_reconexion: costs(reconexion, FREE), medidor_destruido: costs(medidor.filter((fee) => fee.total), "lo que cueste reponerlo"), cargo_corte: cutCharged[junta.cutCharge],
    retiro_agua: phrase(waterPlace(junta)), lugar_pago: phrase(junta.paymentPlaces) ?? "la oficina de la Junta", reclamos: phrase(junta.claims || [junta.phone && `Tel. ${junta.phone}`, junta.email].filter(Boolean).join(" · ")), erssan: phrase(junta.erssanContact),
  }
}

/** Quiénes forman la asamblea: una fila por persona, tenga las conexiones que tenga. Vota quien no debe nada vencido en ninguna, ni en las que ya dio de baja (estatuto modelo, arts. 16 y 35). */
export async function rollOf(day = today()) {
  const db = getDb(), debts = db.select({ connectionId: receivables.connectionId, overdue: overdueSum(day).as("overdue") }).from(receivables).where(isOwed).groupBy(receivables.connectionId).as("debts"), served = inArray(connections.status, memberStatuses)
  const rows = await db.select({
    id: customers.id, name: customers.name, kind: customers.kind, ruc: customers.ruc, dv: customers.dv, identityType: customers.identityType, identity: customers.identity,
    accounts: sql<number[]>`array_agg(${connections.number} order by ${connections.number}) filter (where ${served})`, overdue: sql<number>`coalesce(sum(${debts.overdue}), 0)`.mapWith(Number),
  }).from(customers).innerJoin(connections, eq(connections.customerId, customers.id)).leftJoin(debts, eq(debts.connectionId, connections.id))
    .groupBy(customers.id).having(sql`bool_or(${served})`).orderBy(asc(customers.name), asc(customers.id))
  return rows.map(({ ruc, dv, identityType, identity, ...row }) => ({ ...row, document: identification({ ruc, dv, identityType, identity }), enabled: row.overdue === 0 }))
}
export type Voter = Awaited<ReturnType<typeof rollOf>>[number]

/** Cada deuda de una cuenta con el interés que lleva hasta un día */
export async function owedOn(connectionId: number, day = today()) {
  const junta = await getSettings()
  return (await openDebts(connectionId)).map((row) => { const owed = row.total - row.paid; return { id: row.id, kind: row.kind, reference: row.reference, issuedOn: row.issuedOn, dueOn: row.dueOn, total: row.total, owed, late: lateOf(row, junta, day), overdue: isOverdue({ dueOn: row.dueOn, owed }, day) } })
}

/** Si a una cuenta se le puede dar la constancia de no adeudar, y lo que ya se sabe que va a venir en otra factura */
export async function clearanceOf(connectionId: number, day = today()) {
  const db = getDb(), junta = await getSettings()
  const [{ owed }, pending, waiting, damages, [last]] = await Promise.all([
    debtOf(connectionId, db, day), pendingDebts(connectionId),
    db.select({ fee: fees.name, note: charges.note, quantity: charges.quantity, unitPrice: charges.unitPrice }).from(charges).innerJoin(fees, eq(fees.id, charges.feeId)).where(and(eq(charges.connectionId, connectionId), isNull(charges.documentId), isNull(charges.voidedAt))).orderBy(asc(charges.id)),
    damagesOf(connectionId),
    db.select().from(documents).where(and(eq(documents.connectionId, connectionId), eq(documents.documentType, INVOICE), isNotNull(documents.period), notInArray(documents.status, voidStatuses))).orderBy(desc(documents.id)).limit(1),
  ])
  const late = pending.reduce((sum, row) => sum + lateOf(row, junta, day), 0)
  return {
    cleared: owed < CASH_STEP, owed, last: last ? { number: numberOf(last), period: last.period!, issuedOn: localDate(last.issuedAt) } : null,
    unbilled: [...waiting.map(({ fee, note, quantity, unitPrice }) => ({ name: [fee, note].filter(Boolean).join(": "), amount: quantity * unitPrice })), ...damages.map(({ total }) => ({ name: "Medidor destruido", amount: total })), ...(late ? [{ name: "Interés por pago fuera de término", amount: late }] : [])],
  }
}
