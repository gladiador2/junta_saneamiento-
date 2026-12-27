import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, notExists, or, sql } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { categories, charges, connections, connectionServices, customers, documents, fees, periods, plans, readings, receivables, zones } from "@/lib/db/schema"
import { invoiceEntry } from "@/lib/domain/accounting"
import type { BillDetail, TaxRules, Terms } from "@/lib/domain/bill"
import { linesTotal, priceLines, roundedTotals, type Line } from "@/lib/domain/billing"
import { waterPlace } from "@/lib/domain/contract"
import { daysBetween, formatDay, localDate } from "@/lib/domain/dates"
import { ALREADY_BILLED, draftBill, feeDraft, fineTotal, NOTHING_DUE, type BillInput, type Estimate, type Fee, type FineBill } from "@/lib/domain/draft"
import { checkData, numberOf } from "@/lib/domain/fiscal"
import { accountCode, counted, INVOICE, voidStatuses, type PaymentMethod } from "@/lib/domain/labels"
import { NO_LATE } from "@/lib/domain/late"
import { monthsBetween, periodName, shiftPeriod } from "@/lib/domain/periods"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { addDebt, applyFavor, takeAccount, type Held } from "./balances"
import { ratesFor, unpaidFines } from "./catalog"
import { checkDue, issueDocument, requireStamp, type Document } from "./documents"
import { post } from "./ledger"
import { creditable, creditInvoice } from "./notes"
import { cutCosts, cutDay, openNotice, pendingNotice } from "./notices"
import { takePayment } from "./payments"
import { billable, monthlyDocument } from "./periods"
import { favorOf, favorsOf, isPending, oldestFirst } from "./receivables"
import { getSettings, rulesOf, type Settings } from "./settings"

type Database = Db | Tx
/** Cuánto dura la comparación con el plan anterior al poner un medidor (Reglamento de Calidad, art. 69) */
const COMPARED_PERIODS = 2
const HISTORY_PERIODS = 6
/** Cuántos días puede haber entre un vencimiento y el siguiente (Reglamento de Calidad, art. 78) */
const DUE_GAP = { least: 25, most: 35 }
/** «Ajuste de precio», en los códigos de SIFEN */
const PRICE_ADJUSTMENT = 8

const feeOf = ({ id, name, tax, erssan, fine }: typeof fees.$inferSelect): Fee => ({ id, name, tax, erssan, fine })
const kindTotal = (lines: Line[], kinds: Line["kind"][]) => linesTotal(lines.filter((line) => kinds.includes(line.kind)))
/** Las filas de cada conexión */
function byConnection<T extends { connectionId: number }>(rows: T[]) {
  const found = new Map<number, T[]>()
  for (const row of rows) found.set(row.connectionId, [...(found.get(row.connectionId) ?? []), row])
  return (connectionId: number) => found.get(connectionId) ?? []
}

/** Las conexiones que todavía no tienen su factura de un período, con el cálculo hecho. No escribe nada. */
async function loadBilling(db: Database, junta: Settings, { period, day, zoneId, connectionIds }: { period: string; day: string; zoneId?: number | null; connectionIds?: number[] }) {
  const [month] = await db.select().from(periods).where(eq(periods.period, period))
  if (!month) throw new AppError(`${periodName(period)} todavía no se abrió`)
  // Suspendida o de baja, solo se le factura lo que haya consumido antes
  const consumed = exists(db.select({ id: readings.id }).from(readings).where(and(eq(readings.connectionId, connections.id), eq(readings.period, period), isNull(readings.documentId), sql`${readings.m3} > 0`)))
  const found = await db.select({ connection: connections, customer: customers, zone: zones.name, plan: plans, category: categories.name })
    .from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).innerJoin(plans, eq(plans.id, connections.planId)).innerJoin(categories, eq(categories.id, plans.categoryId))
    .where(and(
      connectionIds ? inArray(connections.id, connectionIds) : undefined, zoneId ? eq(connections.zoneId, zoneId) : undefined,
      or(billable(period), and(inArray(connections.status, ["suspendida", "baja"]), consumed)), notExists(monthlyDocument(db, period)),
    )).orderBy(asc(zones.name), asc(connections.number))
  const ids = found.map(({ connection }) => connection.id)
  if (!ids.length) return []

  // De a una: dentro de una transacción hay una sola conexión
  const rates = await ratesFor(period, db), names = await db.select({ id: plans.id, name: plans.name }).from(plans)
  const read = await db.select().from(readings).where(and(eq(readings.period, period), inArray(readings.connectionId, ids)))
  // Lo que se facturó estimado y después se pudo leer
  const corrected = await db.select({ reading: readings, detail: documents.detail, receivable: { id: receivables.id, total: receivables.total, erssan: receivables.erssan } }).from(readings).innerJoin(documents, eq(documents.id, readings.documentId)).innerJoin(receivables, eq(receivables.documentId, documents.id))
    .where(and(inArray(readings.connectionId, ids), lt(readings.period, period), isNotNull(readings.estimateReason), isNotNull(readings.realM3), eq(readings.settled, false))).orderBy(asc(readings.period))
  const past = await db.select({ connectionId: readings.connectionId, period: readings.period, m3: sql<number>`coalesce(${readings.realM3}, ${readings.m3})`.mapWith(Number) }).from(readings)
    .where(and(inArray(readings.connectionId, ids), gte(readings.period, shiftPeriod(period, -HISTORY_PERIODS)), lt(readings.period, period))).orderBy(asc(readings.period))
  const services = await db.select({ connectionId: connectionServices.connectionId, fee: fees }).from(connectionServices).innerJoin(fees, eq(fees.id, connectionServices.feeId))
    .where(and(inArray(connectionServices.connectionId, ids), lte(connectionServices.fromPeriod, period), or(isNull(connectionServices.untilPeriod), gte(connectionServices.untilPeriod, period)))).orderBy(asc(connectionServices.id))
  const pending = await db.select({ connectionId: charges.connectionId, charge: charges, fee: fees }).from(charges).innerJoin(fees, eq(fees.id, charges.feeId)).where(and(inArray(charges.connectionId, ids), isNull(charges.documentId), isNull(charges.voidedAt))).orderBy(asc(charges.id))
  const fines = (await unpaidFines(db)).map((fee) => ({ ...feeOf(fee), amount: fee.amount }))
  const debts = await db.select().from(receivables).where(and(inArray(receivables.connectionId, ids), isPending)).orderBy(...oldestFirst), favors = await favorsOf(db, ids)
  const lines = await creditable(db, corrected.map(({ reading }) => reading.documentId!))
  const nameOf = new Map(names.map((plan) => [plan.id, plan.name]))
  const estimatesOf = byConnection(corrected.map(({ reading, detail, receivable }) => ({ connectionId: reading.connectionId, estimate: { readingId: reading.id, period: reading.period, documentId: reading.documentId!, m3: reading.realM3!, billedM3: reading.m3, detail, lines: lines.get(reading.documentId!) ?? [], receivable } satisfies Estimate })))
  const [readingOf, pastOf, servicesOf, chargesOf, debtsOf] = [byConnection(read), byConnection(past), byConnection(services), byConnection(pending), byConnection(debts)]

  return found.map(({ connection, customer, zone, plan, category }) => {
    const { id } = connection, reading = readingOf(id)[0] ?? null, current = rates.get(plan.id), before = connection.previousPlanId ? rates.get(connection.previousPlanId) : undefined
    const compared = before && connection.meteredSince && plan.metered && monthsBetween(connection.meteredSince, period) >= 0 && monthsBetween(connection.meteredSince, period) < COMPARED_PERIODS
    const terms: Terms | null = current ? { plan: plan.name, metered: plan.metered, ...current, ...(compared && { previous: { plan: nameOf.get(connection.previousPlanId!)!, ...before } }) } : null
    // Un estimado que se conoció antes de facturarlo sale con el consumo de verdad
    const m3 = reading && (reading.realM3 ?? reading.m3)
    const input: BillInput = {
      period, day, rules: rulesOf(junta), lateRate: junta.lateRate, lateGraceDays: junta.lateGraceDays, cutCharge: junta.cutCharge, cut: connection.status === "cortada", plan: plan.name, terms, reading: m3 === null ? null : { m3 },
      estimates: estimatesOf(id).map(({ estimate }) => estimate), services: servicesOf(id).map(({ fee }) => ({ ...feeOf(fee), amount: fee.amount })),
      charges: chargesOf(id).map(({ charge, fee }) => ({ id: charge.id, fee: feeOf(fee), quantity: charge.quantity, unitPrice: charge.unitPrice, note: charge.note })),
      fines, limits: connection.status === "activa" ? { warn: junta.warnInvoices, cut: junta.cutInvoices } : null, debts: debtsOf(id).map((debt) => ({ ...debt, owed: debt.total - debt.paid })), favor: favors.get(id) ?? 0,
    }
    const { bill, skip } = draftBill(input), estimated = Boolean(reading?.estimateReason), unpaidFine = fineTotal(input)
    const detail: BillDetail | null = bill && {
      account: accountCode(junta.accountPrefix, connection.number), address: connection.address, zone, category, rules: input.rules, terms: terms!, water: bill.water, cycle: { from: month.startsOn, to: month.endsOn },
      ...(plan.metered && { meter: reading ? reading.meterNumber : connection.meterNumber }),
      ...(reading && { reading: { previous: reading.previous, current: reading.current, carried: reading.carried, m3: m3!, readOn: reading.readOn, previousOn: reading.previousOn, estimated, ...(estimated && (reading.realM3 !== null ? { settled: "sabido" } : reading.settled && { settled: "definitivo" })) } }),
      ...(bill.byMeter && !estimated && { byMeter: bill.byMeter }),
      ...(bill.stage !== "normal" && { notice: { invoices: bill.overdue.invoices, overdue: bill.overdue.total, late: kindTotal(bill.lines, ["mora"]), limit: junta.cutInvoices } }),
      ...(unpaidFine && { unpaidFine }), debts: bill.debts, late: bill.late, history: pastOf(id).map(({ period, m3 }) => ({ period, m3 })),
    }
    return { connection, customer, zone, plan, reading, m3, input, bill, skip, detail }
  })
}

/** Lo que saldría si se emitiera ahora: cada conexión sin factura, con sus importes o el motivo por el que no sale. */
export async function previewBills({ period, zoneId, connectionIds, day = localDate(new Date()) }: { period: string; zoneId?: number | null; connectionIds?: number[]; day?: string }, db: Database = getDb()) {
  const junta = await getSettings(db)
  const rows = (await loadBilling(db, junta, { period, zoneId, connectionIds, day })).map(({ connection, customer, zone, plan, reading, m3, bill, skip, detail }) => {
    const fine = bill?.fine?.totals.total ?? 0, fines = fine + (bill?.debts.reduce((sum, debt) => sum + (debt.fine ? debt.owed : 0), 0) ?? 0)
    return {
    connectionId: connection.id, number: connection.number, status: connection.status, customer: customer.name, zone, plan: plan.name, metered: plan.metered,
    reading: reading && { previous: reading.previous, current: reading.current, carried: reading.carried, m3: m3!, estimated: reading.estimateReason !== null }, skip,
    water: bill ? kindTotal(bill.lines, ["minimo", "plan", "excedente"]) : 0, others: bill ? kindTotal(bill.lines, ["arancel", "ajuste"]) : 0, late: bill ? kindTotal(bill.lines, ["mora"]) : 0,
    erssan: bill?.totals.erssan ?? 0, vat: bill?.totals.vat ?? 0, rounding: bill?.totals.rounding ?? 0, total: bill?.totals.total ?? 0, credit: bill?.credit ?? 0, toPay: bill?.toPay ?? 0, byMeter: detail?.byMeter ?? 0,
    /** Qué factura le toca según lo que debe */
    stage: bill?.stage ?? "normal", overdueBills: bill?.overdue.invoices ?? 0,
    /** Lo que ya se debía, sin las multas; las multas impagas, contando la que sale ahora; y esa sola */
    previousBalance: (bill?.previousBalance ?? 0) - fines, fines, fine,
    /** Lo que se devuelve con una nota de crédito por haber estimado de más */
    refund: bill?.refunds.reduce((sum, refund) => sum + refund.total, 0) ?? 0, lines: bill?.lines ?? [],
    }
  })
  return { rows, ready: rows.filter((row) => !row.skip).length, total: rows.reduce((sum, row) => sum + row.total + row.fine, 0) }
}
export type PreviewRow = Awaited<ReturnType<typeof previewBills>>["rows"][number]

/** A cuántas les falta la factura de un período. Sin contar a las que no hay nada que cobrarles, como una cortada sin cargo. */
export const countUnbilled = async (period: string, db: Database = getDb()) => (await previewBills({ period }, db)).rows.filter((row) => row.skip !== NOTHING_DUE).length

/** Una factura atrasada sale con el plan que tenga la conexión al emitirla: antes de cambiárselo hay que emitirla. */
export async function requireBilled(tx: Tx, connectionId: number) {
  const billed = tx.select({ id: documents.id }).from(documents).where(and(eq(documents.connectionId, connectionId), eq(documents.period, periods.period), sql`${documents.status} not in ${voidStatuses}`))
  const closed = await tx.select({ period: periods.period }).from(periods).where(and(isNotNull(periods.closedAt), notExists(billed))).orderBy(desc(periods.period)).limit(3)
  for (const { period } of closed.reverse()) {
    const [row] = (await previewBills({ period, connectionIds: [connectionId] }, tx)).rows
    if (row && row.skip !== NOTHING_DUE) throw new AppError(`Primero emití la factura de ${periodName(period)}: después del cambio saldría con el plan nuevo`)
  }
}

/** Asienta una factura y la deuda que deja */
async function register(tx: Tx, held: Held, kind: "factura" | "aparte" | "multa", document: Document, lines: Line[], dueOn: string) {
  const reference = numberOf(document), fine = kind === "multa"
  await post(tx, { date: held.day, kind: "factura", concept: `Factura ${reference}, ${held.who}`, lines: invoiceEntry(lines, document.rounding), documentId: document.id, userId: held.user.id })
  return addDebt(tx, held, { kind, documentId: document.id, reference: fine ? `Multa ${reference}` : reference, dueOn, total: document.total, erssan: document.erssan, ...(fine && { lateFrom: NO_LATE }) })
}

/** La multa por lo que no se pagó, en su propia factura. Cada factura impaga la lleva una sola vez. */
async function issueFine(tx: Tx, held: Held, { lines, totals, receivableIds }: FineBill, period: string, dueOn: string) {
  const { account, connection, zone, junta, day } = held
  const document = await issueDocument(tx, held, { documentType: INVOICE, purpose: "aparte", withPeriod: period, dueOn, lines, rounding: totals.rounding, detail: { account, address: connection.address, zone, rules: rulesOf(junta) } })
  await register(tx, held, "multa", document, lines, dueOn)
  await tx.update(receivables).set({ finedOn: day, finedBy: document.id }).where(inArray(receivables.id, receivableIds))
  return document
}

async function issueOne(tx: Tx, user: CurrentUser, junta: Settings, { period, connectionId, dueOn, issuedAt }: { period: string; connectionId: number; dueOn: string; issuedAt: Date }) {
  const held = await takeAccount(tx, user, connectionId, issuedAt, junta), { day } = held
  const load = async () => (await loadBilling(tx, junta, { period, day, connectionIds: [connectionId] }))[0]
  let row = await load()
  if (!row) {
    const issued = await tx.$count(documents, and(eq(documents.connectionId, connectionId), eq(documents.period, period), sql`${documents.status} not in ${voidStatuses}`))
    throw new AppError(issued ? `${ALREADY_BILLED} de ${periodName(period)}` : `No le corresponde factura de ${periodName(period)}`)
  }
  const refunds = row.bill?.refunds ?? []
  for (const { documentId, readingId, lines } of refunds) {
    const note = await creditInvoice(tx, held, { documentId, reason: PRICE_ADJUSTMENT, chosen: lines })
    await tx.update(readings).set({ settled: true, adjustedBy: note.id }).where(eq(readings.id, readingId))
  }
  // Las notas bajaron la deuda o dejaron un saldo a favor: se vuelve a calcular con eso
  if (refunds.length) row = await load()
  const fine = row.bill?.fine ? await issueFine(tx, held, row.bill.fine, period, dueOn) : null
  // La multa ya se debe: entra en el total a pagar
  if (fine) row = await load()
  const { bill, detail, reading, input } = row
  if (!bill) throw new AppError(row.skip!)

  // La de desconexión es el aviso de corte. Si ya se le había avisado, el plazo sigue siendo aquel.
  const { notice } = detail!, noticed = bill.stage === "desconexion" ? await pendingNotice(tx, connectionId) : undefined
  const cut = bill.stage === "desconexion" ? { on: noticed?.cutOn ?? cutDay({ day, dueOn, noticeDays: junta.cutNoticeDays }), days: noticed ? null : junta.cutNoticeDays, ...await cutCosts(tx), waterAt: waterPlace(junta) } : null
  const document = await issueDocument(tx, held, {
    documentType: INVOICE, purpose: "mensual", period, stage: bill.stage, dueOn, previousBalance: bill.previousBalance, appliedCredit: bill.credit, lines: bill.lines, rounding: bill.totals.rounding,
    detail: { ...detail!, ...(cut && { notice: { ...notice!, cut } }) },
  })
  if (cut && !noticed) await openNotice(tx, user, { connectionId, documentId: document.id, issuedOn: day, cutOn: cut.on, invoices: notice!.invoices, debt: notice!.overdue, late: notice!.late })
  await register(tx, held, "factura", document, bill.lines, dueOn)
  if (reading) await tx.update(readings).set({ documentId: document.id, ...(reading.realM3 !== null && { m3: reading.realM3, settled: true }) }).where(eq(readings.id, reading.id))
  if (bill.adjusted.length) await tx.update(readings).set({ settled: true, adjustedBy: document.id }).where(inArray(readings.id, bill.adjusted))
  if (input.charges.length) await tx.update(charges).set({ documentId: document.id }).where(inArray(charges.id, input.charges.map((charge) => charge.id)))
  if (bill.late.length) await tx.update(receivables).set({ lateAccrued: 0, lateFrom: sql`greatest(${receivables.lateFrom}, ${day}::date)` }).where(inArray(receivables.id, bill.late.map((item) => item.receivableId)))
  await applyFavor(tx, held, document.id)
  return { document, notes: refunds.length, fine }
}

export type IssueInput = { period: string; connectionIds: number[]; dueOn: string; issuedAt?: Date }

/** Si el vencimiento queda demasiado cerca o demasiado lejos del que tuvieron esas conexiones el mes anterior */
async function dueGap({ period, connectionIds, dueOn }: IssueInput) {
  const found = await getDb().selectDistinct({ dueOn: documents.dueOn }).from(documents).where(and(eq(documents.period, shiftPeriod(period, -1)), inArray(documents.connectionId, connectionIds), isNotNull(documents.dueOn), sql`${documents.status} not in ${voidStatuses}`)).orderBy(desc(documents.dueOn))
  const odd = found.map((row) => ({ before: row.dueOn!, days: daysBetween(row.dueOn!, dueOn) })).find(({ days }) => days < DUE_GAP.least || days > DUE_GAP.most)
  return odd ? `Este vencimiento queda a ${counted(Math.abs(odd.days), "día", "días")} del anterior, que fue el ${formatDay(odd.before)}: tienen que ser entre ${DUE_GAP.least} y ${DUE_GAP.most} (Reglamento de Calidad, art. 78).` : null
}

/** Emite las facturas de un período, cada una en su transacción: la que no puede salir queda con su motivo y no frena a las demás. */
export async function issueBills(user: CurrentUser, input: IssueInput, confirmed = false) {
  const { period, connectionIds, dueOn, issuedAt = new Date() } = input, junta = await getSettings()
  requireStamp(junta)
  checkDue(localDate(issuedAt), dueOn, confirmed, await dueGap(input))
  const result = { issued: 0, notes: 0, total: 0, fines: 0, finesTotal: 0, documentIds: [] as number[], skipped: [] as { connectionId: number; reason: string }[] }
  for (const connectionId of new Set(connectionIds)) {
    try {
      const { document, notes, fine } = await getDb().transaction((tx) => issueOne(tx, user, junta, { period, connectionId, dueOn, issuedAt }))
      result.issued++
      result.notes += notes
      result.total += document.total
      if (fine) { result.fines++; result.finesTotal += fine.total }
      result.documentIds.push(document.id)
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error)
      result.skipped.push({ connectionId, reason: error instanceof AppError ? error.message : "No se pudo emitir: intentá de nuevo" })
    }
  }
  if (result.issued) await record(getDb(), user, "factura.emision", { period, count: result.issued, total: result.total, fines: result.fines, finesTotal: result.finesTotal })
  return result
}

export type SeparateInput = {
  requestId: string
  connectionId: number
  /** `amount`: el de cada unidad, si no es el del arancel */
  lines: { feeId: number; quantity: number; amount?: number | null; note?: string }[]
  /** Se cobra en el momento; si no, queda como deuda hasta `dueOn` */
  cash: { method: PaymentMethod; reference: string } | null
  dueOn: string | null
  issuedAt?: Date
}

/** Los aranceles elegidos, con sus impuestos */
export async function priceFees(db: Database, chosen: SeparateInput["lines"], rules: TaxRules) {
  const found = await db.select().from(fees).where(inArray(fees.id, chosen.map((line) => line.feeId)))
  return priceLines(chosen.map(({ feeId, quantity, amount, note }) => {
    const fee = found.find((item) => item.id === feeId)
    if (!fee) throw new AppError("El arancel no existe")
    const unitPrice = amount ?? fee.amount
    if (!unitPrice) throw new AppError(`Escribí el importe de ${fee.name}`)
    return feeDraft(feeOf(fee), quantity, unitPrice, note)
  }), rules)
}

/** Emite una factura que no es la del mes, dentro de la operación que la origina. `warnings`: lo que esa operación tenga para advertir. */
export async function separateInvoice(tx: Tx, held: Held, { requestId, lines, cash, dueOn }: Pick<SeparateInput, "requestId" | "lines" | "cash" | "dueOn">, confirmed: boolean, ...warnings: (string | null)[]) {
  const { junta, day, user, connection: { id: connectionId } } = held, rules = rulesOf(junta)
  const [previous] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.requestId, requestId))
  if (previous) return previous.id
  if (!lines.length) throw new AppError("Elegí qué facturar")
  if (!cash && !dueOn) throw new AppError("Elegí el vencimiento")
  if (!cash) checkDue(day, dueOn!, confirmed, ...warnings)
  if (cash?.method === "cheque" && !checkData(cash.reference)) throw new AppError("Escribí el número del cheque y el banco: van en la factura electrónica")
  const priced = await priceFees(tx, lines, rules)
  const favor = cash ? 0 : await favorOf(connectionId, tx), { total, rounding } = roundedTotals(priced, 0, favor)
  const document = await issueDocument(tx, held, { documentType: INVOICE, purpose: "aparte", dueOn: cash ? null : dueOn, cashMethod: cash?.method, appliedCredit: Math.min(favor, total), lines: priced, rounding, detail: { account: held.account, address: held.connection.address, zone: held.zone, rules }, requestId })
  const debt = await register(tx, held, "aparte", document, priced, cash ? day : dueOn!)
  // Al contado se cobra esta factura, aunque deba otras más viejas
  if (cash) await takePayment(tx, held, { amount: total, method: cash.method, reference: cash.reference, documentId: document.id }, [debt])
  else await applyFavor(tx, held, document.id)
  await record(tx, user, "factura.aparte", { documentId: document.id, number: numberOf(document), total, cash: Boolean(cash) })
  return document.id
}

/** Una factura que no es la del mes: una conexión nueva, una multa o lo que se elija. Devuelve su id. */
export const issueSeparate = (user: CurrentUser, { connectionId, issuedAt, ...input }: SeparateInput, confirmed = false) =>
  getDb().transaction(async (tx) => separateInvoice(tx, await takeAccount(tx, user, connectionId, issuedAt), input, confirmed))
