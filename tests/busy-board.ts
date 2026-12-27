import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { vi } from "vitest"
import { getDb } from "@/lib/db"
import { accounts, connections, serviceEvents } from "@/lib/db/schema"
import { RUC } from "@/lib/domain/identity"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills, issueSeparate, previewBills } from "@/lib/services/billing"
import { saveEntry } from "@/lib/services/bookkeeping"
import { countCash } from "@/lib/services/cash"
import { createPlan, saveFee, saveZone } from "@/lib/services/catalog"
import { changeHolder, suspendConnection, terminateConnection, updateConnection } from "@/lib/services/customers"
import { cutService, issueNotices, reconnect } from "@/lib/services/cutoffs"
import { erssanStatement, registerDeposit } from "@/lib/services/erssan"
import { changeMeter, changePlan } from "@/lib/services/meters"
import { signContract } from "@/lib/services/papers"
import { registerPayment, voidPayment } from "@/lib/services/payments"
import { estimateReading } from "@/lib/services/readings"
import { debtOf } from "@/lib/services/receivables"
import { creditOf, debitOf, lastOf, pay, separate, useFine } from "./bills"
import { admin, at, base, connect, open, operator, read, setSettings, startBoard } from "./helpers"

const on = (day: string) => { vi.setSystemTime(at(day)) }
const accountOf = async (code: string) => (await getDb().select().from(accounts).where(eq(accounts.code, code)))[0].id
/** Un gasto, o un traspaso: de qué cuenta sale y en cuál entra */
const spend = async (concept: string, date: string, amount: number, from: string, to: string) => saveEntry(admin, { requestId: randomUUID(), date, concept, lines: [{ accountId: await accountOf(to), debit: amount, credit: 0 }, { accountId: await accountOf(from), debit: 0, credit: amount }] })
const issue = async (period: string, dueOn: string) => { const { rows } = await previewBills({ period }); return issueBills(admin, { period, connectionIds: rows.filter((row) => !row.skip).map((row) => row.connectionId), dueOn }, true) }
const fee = (name: string, amount: number, values: Partial<Parameters<typeof saveFee>[1]> = {}) => saveFee(admin, { name, amount, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: null, active: true, ...values }, true)

/** Hasta dónde llega */
export const BUSY_DAY = "2027-03-20"
/** Tres meses facturados de una junta donde pasó de todo, y marzo a medio leer */
export async function busyBoard() {
  await startBoard("2026-12-01")
  await setSettings({ warnInvoices: 1, cutInvoices: 2, cutCharge: "nada" })
  await useFine()
  const north = await saveZone(admin, { name: "Barrio Norte" }), shop = await createPlan(admin, { name: "Comercial", categoryId: base.categoryId, metered: false, fromPeriod: "2026-12", amount: 60_000, includedM3: 0, excessPrice: 0, minimumUse: "general", minimumM3: 0, minimumAmount: 0 })
  const ana = await connect({ name: "Ana Benítez", document: [1, "1234567"], meter: "M-1" }), luis = await connect({ name: "Luis Duarte", planId: base.fixedId })
  const school = await connect({ name: "=Escuela Básica 214", kind: "estado", document: [RUC, "80069563-1"], procurement: ["LP-23019-26-152345", "2026-11-02"], meter: "M-3" })
  const marta = await connect({ name: "Marta Giménez", document: [1, "2345678"], meter: "M-4" }), juan = await connect({ name: "Juan Ortiz", planId: base.fixedId })
  const rosa = await connect({ name: "Rosa Vera", active: false }), pedro = await connect({ name: "Pedro Acosta", document: [1, "3456789"], meter: "M-7" }), kiosk = await connect({ name: "Mirta Sosa", planId: base.fixedId })
  for (const connectionId of [school, marta, juan]) await updateConnection(admin, { connectionId, zoneId: north, address: "Calle 2", reference: "Portón verde" })
  // Una que ya estaba cortada desde mucho antes de usar el sistema
  const sonia = await connect({ name: "Sonia Ríos", document: [1, "4567890"], meter: "M-9" })
  await getDb().update(connections).set({ status: "cortada" }).where(eq(connections.id, sonia))
  await getDb().update(serviceEvents).set({ happenedOn: "2026-08-01" }).where(eq(serviceEvents.connectionId, sonia))
  await getDb().insert(serviceEvents).values({ connectionId: sonia, kind: "corte", note: "Ya estaba así", happenedOn: "2026-08-10", userId: admin.id })

  await open("2026-12")
  on("2026-12-28")
  for (const [id, current] of [[ana, 10], [school, 40], [marta, 0], [pedro, 18]]) await read(id, current)
  on("2026-12-31")
  await issue("2026-12", "2027-01-15")

  on("2027-01-05")
  await open("2027-01")
  await pay(ana, 30_600, "2027-01-05")
  await pay(marta, 100_000, "2027-01-05", "transferencia")
  await pay(school, 50_000, "2027-01-05", "cheque")
  await registerPayment(operator, { requestId: randomUUID(), connectionId: kiosk, amount: 35_700, method: "qr", reference: "8812" })
  await voidPayment(admin, { paymentId: await pay(ana, 5_000, "2027-01-05"), reason: "Cargado dos veces" })
  on("2027-01-29")
  for (const [id, current] of [[ana, 10], [school, 75], [pedro, 60]]) await read(id, current)
  await estimateReading(admin, { connectionId: marta, reason: "sin acceso", m3: 5, confirmed: true })
  on("2027-01-31")
  await issue("2027-01", "2027-02-15")

  on("2027-02-01")
  await open("2027-02")
  on("2027-02-03")
  await spend("Factura de la ANDE", "2027-02-03", 40_000, "1.1.02", "5.1.01")
  await spend("Jornal de limpieza", "2027-02-03", 20_000, "1.1.01", "5.1.02")
  await spend("Depósito en el banco", "2027-02-03", 5_000, "1.1.01", "1.1.02")
  on("2027-02-05")
  await registerPayment(operator, { requestId: randomUUID(), connectionId: ana, amount: 30_600, method: "efectivo", reference: "" })
  await creditOf((await lastOf(school)).id, 10_000)
  await debitOf((await lastOf(ana)).id, 20_000)
  await separate(ana, { cash: { method: "efectivo", reference: "" } })
  await annulDocument(admin, { documentId: await separate(luis, { amount: 40_000 }), reason: "Era de otro socio" })
  await issueSeparate(admin, { requestId: randomUUID(), connectionId: pedro, lines: [{ feeId: await fee("Multa por conexión clandestina", 80_000, { fine: true }), quantity: 1, amount: 80_000 }], cash: null, dueOn: "2027-06-30" }, true)
  on("2027-02-08")
  await registerDeposit(admin, { requestId: randomUUID(), month: "2027-01", amount: (await erssanStatement("2027-01")).pending, depositedOn: "2027-02-08", reference: "Boleta 41", from: "banco" })
  on("2027-02-10")
  await changeHolder(admin, { connectionId: kiosk, customer: { name: "Nilda Sosa", kind: "fisica", documentType: 1, documentNumber: "5678901", procurement: "", procurementOn: "", phone: "0981222333", email: "" } }, true)
  await changePlan(admin, { connectionId: kiosk, planId: shop }, true)
  on("2027-02-12")
  await suspendConnection(admin, { connectionId: marta, reason: "Viaja por tres meses" })
  await terminateConnection(admin, { connectionId: juan, reason: "Se mudó" }, true)
  on("2027-02-14")
  await changeMeter(admin, { connectionId: ana, changedOn: "2027-02-14", finalReading: 14, newMeter: "M-11", initialReading: 0, cause: "averia", reason: "Marcaba de menos" })
  const destroyed = await fee("Medidor destruido", 150_000, { moment: "medidor" })
  await changeMeter(admin, { connectionId: school, changedOn: "2027-02-14", finalReading: 80, newMeter: "M-13", initialReading: 0, cause: "destruido", reason: "Lo pisó un camión", damage: { lines: [{ feeId: destroyed, amount: 150_000 }], dueOn: null } })
  on("2027-02-16")
  await issueNotices(admin, { connectionIds: [pedro] })
  on("2027-02-20")
  await countCash(operator, { requestId: randomUUID(), detail: { 50_000: 1, 20_000: 1, 10_000: 1, 5_000: 1 }, note: "Faltó un vuelto" }, true)
  on("2027-02-26")
  await read(ana, 8)
  await read(school, 30)
  await estimateReading(admin, { connectionId: pedro, reason: "medidor averiado", m3: 20, confirmed: true })
  on("2027-02-28")
  await issue("2027-02", "2027-03-15")

  on("2027-03-01")
  await open("2027-03")
  on("2027-03-04")
  await cutService(admin, { connectionId: pedro, day: "2027-03-04", fees: [] })
  on("2027-03-10")
  await pay(pedro, (await debtOf(pedro)).owed, "2027-03-10")
  on("2027-03-11")
  await reconnect(admin, { connectionId: pedro, day: "2027-03-11", reason: "Pagó todo", fees: [] })
  on("2027-03-12")
  await signContract(admin, { connectionId: ana, signedOn: "2027-03-12" })
  on("2027-03-19")
  await read(ana, 20)
  on(BUSY_DAY)
  return { ana, luis, school, marta, juan, rosa, pedro, kiosk, sonia, north }
}
