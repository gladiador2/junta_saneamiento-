import { randomUUID } from "node:crypto"
import { and, eq, gt, lt, sql } from "drizzle-orm"
import { inCash } from "@/lib/domain/billing"
import { denominations } from "@/lib/domain/cash"
import { addDays, daysAfter, localDate } from "@/lib/domain/dates"
import { mod11 } from "@/lib/domain/fiscal"
import { NO_IDENTITY, RUC } from "@/lib/domain/identity"
import { DAMAGE_DAYS, type CustomerKind, type EstimateReason, type PaymentMethod, type Role } from "@/lib/domain/labels"
import { monthDays, shiftPeriod } from "@/lib/domain/periods"
import { createUser, listUsers, type CurrentUser } from "@/lib/services/accounts"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills, issueSeparate, previewBills } from "@/lib/services/billing"
import { listAccounts, saveEntry } from "@/lib/services/bookkeeping"
import { cashBalance, countCash } from "@/lib/services/cash"
import { listCategories, listFees, listZones, saveCategory, saveFee, saveMinimum, savePlan, savePlanRate, saveZone } from "@/lib/services/catalog"
import { openPeriod } from "@/lib/services/closing"
import { activateConnection, addCharge, addService, changeHolder, createConnection, suspendConnection, terminateConnection } from "@/lib/services/customers"
import { cancelNotice, cutService, issueNotices, listCutoffs, reconnect } from "@/lib/services/cutoffs"
import { getDocument, listDocuments } from "@/lib/services/document-queries"
import { erssanStatement, registerDeposit } from "@/lib/services/erssan"
import { changeMeter, changePlan, installMeter } from "@/lib/services/meters"
import { createCreditNote, createDebitNote } from "@/lib/services/notes"
import { addOpening } from "@/lib/services/openings"
import { signContract } from "@/lib/services/papers"
import { registerPayment, voidPayment } from "@/lib/services/payments"
import { estimateReading, saveReading } from "@/lib/services/readings"
import { debtOf } from "@/lib/services/receivables"
import { findSettings } from "@/lib/services/settings"
import { createBoard } from "@/lib/services/setup"
import { searchCities } from "@/lib/sifen/cities"
import { getDb } from "."
import { auditLog, documents, serviceEvents } from "./schema"

export const DEMO_PASSWORD = "demo-junta-2026"
const MONTHS = 6

const people: { username: string; name: string; role: Role }[] = [
  { username: "operador", name: "Carlos Ayala", role: "operador" }, { username: "lecturista", name: "Hugo Servín", role: "lecturista" }, { username: "contador", name: "Liliana Franco", role: "contador" },
]
const zoneNames = ["San Carlos Centro", "Barrio Santa Ana", "Barrio San Miguel", "Ruta PY02"]
const streets = ["Av. San Carlos", "Calle Santa Ana", "Calle San Miguel", "Ruta PY02 km 142, casa"]
const references = ["Portón verde", "Frente a la plaza", "", "Al lado de la despensa", "Casa de dos pisos", ""]

/** `minimum`: el consumo mínimo propio; sin él, el general. Los meses se cuentan desde el primero. */
type Price = { from: number; amount: number; m3?: number; excess?: number; minimum?: { m3: number; amount: number } | "ninguno" }
const plans: Record<string, { category: string; metered: boolean; rates: Price[] }> = {
  "Residencial básico": { category: "Residencial", metered: true, rates: [{ from: 0, amount: 28_000, m3: 15, excess: 2_300 }, { from: 3, amount: 30_000, m3: 15, excess: 2_500 }, { from: MONTHS + 1, amount: 32_000, m3: 15, excess: 2_600 }] },
  "Tarifa social": { category: "Social", metered: true, rates: [{ from: 0, amount: 18_000, m3: 12, excess: 1_500, minimum: "ninguno" }] },
  Comercial: { category: "Comercial", metered: true, rates: [{ from: 0, amount: 55_000, m3: 25, excess: 3_000, minimum: { m3: 10, amount: 40_000 } }] },
  "Residencial sin medidor": { category: "Residencial", metered: false, rates: [{ from: 0, amount: 38_000 }] },
  "Comercial sin medidor": { category: "Comercial", metered: false, rates: [{ from: 0, amount: 70_000 }] },
  "Institucional sin medidor": { category: "Institucional", metered: false, rates: [{ from: 0, amount: 45_000 }] },
}
const HOME = "Residencial básico", FIXED = "Residencial sin medidor"
const prices: Record<string, number> = { "Conexión nueva": 350_000, Medidor: 250_000, Desconexión: 25_000, Reconexión: 35_000, "Cambio de medidor": 180_000, "Medidor destruido por el socio": 280_000, "Multa por falta de pago": 5_000, "Multa por conexión clandestina": 500_000 }

/** Cuándo paga: `tarde`, después del vencimiento; `bimestral`, dos facturas juntas; `a cuenta`, una parte; `redondea`, de más. */
type Habit = "puntual" | "tarde" | "bimestral" | "a cuenta" | "redondea"
/** `m3`: lo que suele gastar por mes. `until`: el último mes que paga antes de dejar de hacerlo. */
type Member = { name: string; business?: boolean; /** Una entidad del Estado, con su código de contratación */ state?: boolean; anonymous?: boolean; zone?: number; plan?: string; m3?: number; habit?: Habit; until?: number; cheque?: boolean }
const members = {
  maria: { name: "María Elena Benítez", m3: 14 }, almacen: { name: "Almacén La Esperanza", business: true, zone: 1, plan: "Comercial", m3: 31, until: 2 }, juan: { name: "Juan Carlos Rivarola", plan: "Tarifa social", m3: 10 },
  comite: { name: "Comité Vecinal San Miguel", business: true, zone: 2, plan: "Institucional sin medidor" }, rosa: { name: "Rosa María González", zone: 1, m3: 4 }, estacion: { name: "Estación de Servicio San Carlos", business: true, zone: 3, plan: "Comercial sin medidor", until: 0 },
  escuela: { name: "Escuela Básica N.º 214", business: true, state: true, plan: "Institucional sin medidor", habit: "redondea", cheque: true }, pedro: { name: "Pedro Luis Acosta", zone: 2, m3: 19, until: 1 }, lucia: { name: "Lucía Fernández Ortiz", zone: 1, m3: 17, until: 2 },
  ramon: { name: "Ramón Duarte Villalba", zone: 2, m3: 15, until: 0 }, panaderia: { name: "Panadería Doña Rosa", business: true, plan: "Comercial", m3: 34 }, gustavo: { name: "Gustavo Giménez Cabrera", zone: 3, m3: 16 }, sonia: { name: "Sonia Aquino Leiva", zone: 1, m3: 24 },
  blanca: { name: "Blanca Ovelar Sosa", m3: 13 }, derlis: { name: "Derlis Cantero Ayala", zone: 3, m3: 18 }, norma: { name: "Norma Insfrán Rojas", zone: 2, plan: FIXED, m3: 11 }, taller: { name: "Taller Acosta Hermanos", business: true, zone: 3, m3: 27 },
  isabel: { name: "Isabel Cristaldo Vega", zone: 1, m3: 12, until: 3 }, herminio: { name: "Herminio Arce Bogado", zone: 1, plan: FIXED }, quinta: { name: "Quinta Los Naranjos", anonymous: true, zone: 3, plan: FIXED }, teofilo: { name: "Teófilo Barrios", m3: 12 },
  cristobal: { name: "Cristóbal Medina Leguizamón", zone: 3, m3: 12, until: 0 },
} satisfies Record<string, Member>
const firstNames = ["Adela", "Benigno", "Catalina", "Diego", "Elvira", "Fabián", "Graciela", "Hilario", "Irma", "Julio", "Karina", "Leonardo", "Mirta", "Néstor", "Olga", "Porfirio", "Ramona", "Sixto", "Teresa", "Víctor", "Wilma", "Zulma"]
const lastNames = ["Alfonso", "Britos", "Cáceres", "Denis", "Escobar", "Figueredo", "Galeano", "Ibarra", "Lezcano", "Martínez", "Núñez", "Ocampos", "Páez", "Quiñónez", "Riveros", "Santacruz", "Torales", "Vera", "Zárate"]
const habits: Habit[] = ["puntual", "puntual", "tarde", "puntual", "redondea", "puntual", "bimestral", "puntual", "a cuenta", "puntual", "puntual"]
/** Los que no tienen nada de particular */
const neighbours: Member[] = firstNames.concat(firstNames).slice(0, 34).map((name, at) => ({
  name: `${name} ${lastNames[(at * 7) % lastNames.length]} ${lastNames[(at * 5 + 3) % lastNames.length]}`, zone: at % 4, plan: at % 9 === 4 ? FIXED : at % 11 === 6 ? "Tarifa social" : HOME, m3: 6 + ((at * 11) % 21), habit: habits[at % habits.length], anonymous: at % 13 === 12,
}))

/** Siempre los mismos números: así todos ven la misma junta. */
function dice(state: number) {
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}
const roundUp = (amount: number, to: number) => Math.ceil(amount / to) * to

/**
 * Una junta ficticia con seis meses facturados y el mes en curso a medio leer, para conocer el sistema y para desarrollo.
 * Todo pasa por las mismas operaciones que usan las pantallas. El RUC, el timbrado y los socios no son reales.
 */
export async function seedDemo() {
  if (await findSettings()) return false
  const db = getDb(), random = dice(2026), today = localDate(new Date()), first = shiftPeriod(today.slice(0, 7), -MONTHS)
  /** El día de un mes, contando desde el primero */
  const dayIn = (month: number, day: number) => `${shiftPeriod(first, month)}-${String(day).padStart(2, "0")}`

  // La historia se arma suelta y después se corre en orden de fecha
  const story: { day: string; hour: number; run: (at: Date) => Promise<unknown> }[] = []
  const on = (day: string, hour: number, run: (at: Date) => Promise<unknown>) => { if (day <= today) story.push({ day, hour, run }) }

  const [city] = await searchCities("Coronel Oviedo")
  await createBoard({
    name: "Junta San Carlos", legalName: "JUNTA DE SANEAMIENTO SAN CARLOS (DEMO)", ruc: "80012345", dv: mod11("80012345"), address: "Av. San Carlos 100", phone: "021 000 000", email: "junta@example.com", accountPrefix: "SC",
    departmentCode: city.departmentCode, districtCode: city.districtCode, cityCode: city.cityCode, cityName: city.cityName, activityCode: "36000", activityName: "Captación, tratamiento y distribución de agua", timbrado: "12345678", timbradoStart: `${first}-01`,
    lateRate: 1_800, lateGraceDays: 5, paymentPlaces: "Oficina de la junta, de lunes a viernes de 7:00 a 11:30", claims: "En la oficina de la junta o al 021 000 000", erssanContact: "ERSSAN: completar con sus teléfonos y su correo", waterPoint: "la canilla del tanque, en Av. San Carlos 100, de 6:00 a 18:00", invoiceMessage: "Cuidemos el agua: revise que no haya pérdidas en su casa.",
  }, { username: "admin", name: "María Rojas", password: DEMO_PASSWORD })
  const [admin] = await listUsers() as CurrentUser[]
  for (const person of people) await createUser(admin, { ...person, password: DEMO_PASSWORD })
  const team = await listUsers(), as = (role: Role) => team.find((person) => person.role === role)!
  const operator = as("operador"), reader = as("lecturista"), bookkeeper = as("contador")

  await saveCategory(admin, { name: "Social" })
  const [centre] = await listZones(), categories = await listCategories()
  const zoneIds = [await saveZone(admin, { id: centre.id, name: zoneNames[0] })]
  for (const name of zoneNames.slice(1)) zoneIds.push(await saveZone(admin, { name }))
  await saveMinimum(admin, { fromPeriod: first, enabled: true, mode: "piso", m3: 5, amount: 18_000 })
  const planIds: Record<string, number> = {}
  for (const [name, { category, metered, rates }] of Object.entries(plans)) {
    planIds[name] = await savePlan(admin, { name, metered, categoryId: categories.find((row) => row.name === category)!.id, active: true })
    for (const { from, amount, m3 = 0, excess = 0, minimum } of rates) {
      const own = typeof minimum === "object" ? minimum : { m3: 0, amount: 0 }
      await savePlanRate(admin, { planId: planIds[name], fromPeriod: shiftPeriod(first, from), amount, includedM3: m3, excessPrice: excess, minimumUse: minimum === "ninguno" ? minimum : minimum ? "propio" : "general", minimumM3: own.m3, minimumAmount: own.amount })
    }
  }
  for (const { id, ...fee } of await listFees()) await saveFee(admin, { ...fee, id, amount: prices[fee.name], active: true }, true)
  await saveFee(admin, { name: "Cuota por conexión nueva", amount: 100_000, tax: "regimen", erssan: false, billing: "mensual", fine: false, moment: null, active: true })
  await saveFee(admin, { name: "Visita técnica", amount: 40_000, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: null, active: true })
  const fees = await listFees(), feeId = (name: string) => fees.find((fee) => fee.name === name)!.id
  const accounts = await listAccounts(), account = (code: string) => accounts.find((row) => row.code === code)!.id

  const accountsOf: (Member & { id: number; last: number })[] = []
  let meters = 4_820, persons = 0
  const holder = ({ name, business, state, anonymous }: Member) => {
    const at = persons++, ruc = String(80_100_001 + at * 137)
    const kind: CustomerKind = state ? "estado" : business ? "juridica" : "fisica", contract = state ? { procurement: `CD-12007-${first.slice(2, 4)}-100214`, procurementOn: `${first}-05` } : { procurement: "", procurementOn: "" }
    return { name, kind, ...contract, documentType: anonymous ? NO_IDENTITY : business ? RUC : 1, documentNumber: anonymous ? "" : business ? `${ruc}-${mod11(ruc)}` : String(1_200_000 + at * 73_519), phone: `0981 000 ${String(100 + at)}`, email: business ? `cuenta${at}@example.com` : "" }
  }
  const place = (zone = 0) => ({ zoneId: zoneIds[zone], address: `${streets[zone]} ${120 + accountsOf.length * 15}`, reference: references[accountsOf.length % references.length] })
  /** Da de alta a un socio; `on`, vacío si todavía hay que instalarle el agua. */
  async function enrol(member: Member, start: { on: string; billedFrom: string } | null) {
    const plan = member.plan ?? HOME, last = start && plans[plan].metered ? 150 + Math.floor(random() * 1_500) : 0
    const id = await createConnection(operator, { customer: holder(member), planId: planIds[plan], ...place(member.zone), active: start && { ...start, meterNumber: plans[plan].metered ? `AQU-0${++meters}` : "", initialReading: last } })
    accountsOf.push({ ...member, plan, id, last })
    return accountsOf.at(-1)!
  }
  const start = { on: addDays(-10, new Date(`${first}-01T12:00:00-03:00`)), billedFrom: first }
  const known = {} as Record<keyof typeof members, (typeof accountsOf)[number]>
  for (const [key, member] of Object.entries(members)) known[key as keyof typeof members] = await enrol(member, start)
  for (const member of neighbours) await enrol(member, start)

  /** El contrato en papel; hay unos cuantos que todavía no pasaron a firmarlo */
  const sign = (connectionId: number, signedOn: string) => signContract(operator, { connectionId, signedOn })
  on(dayIn(0, 1), 8, async () => { for (const [at, { id }] of accountsOf.entries()) if (at % 7 !== 6) await sign(id, start.on) })

  /** Los que se conectan a mitad de la historia */
  const newcomers: { id: number }[] = []
  /** Lo cobrado en efectivo que todavía no se llevó al banco */
  let cash = 0
  async function pay(connectionId: number, amount: number, method: PaymentMethod, paidAt: Date) {
    if (method === "efectivo") cash += amount
    return registerPayment(operator, { requestId: randomUUID(), connectionId, amount, method, reference: method === "cheque" ? `N.º ${4_000 + connectionId}, Banco Ejemplo` : method === "transferencia" ? `Operación ${100_000 + Math.floor(random() * 900_000)}` : "", paidAt })
  }
  /** Paga lo que debe, o la parte que diga `amountOf` */
  async function settle(connectionId: number, method: PaymentMethod, paidAt: Date, amountOf = (owed: number) => owed) {
    const owed = inCash((await debtOf(connectionId)).owed)
    if (owed) await pay(connectionId, amountOf(owed), method, paidAt)
  }
  const entry = (date: string, concept: string, debit: string, credit: string, amount: number) => saveEntry(bookkeeper, { requestId: randomUUID(), date, concept, lines: [{ accountId: account(debit), debit: amount, credit: 0 }, { accountId: account(credit), debit: 0, credit: amount }] })
  const billOf = async (connectionId: number, period: string) => (await getDocument((await listDocuments({ connectionId, period })).rows[0].id))!

  on(dayIn(0, 1), 7, () => saveEntry(bookkeeper, {
    requestId: randomUUID(), date: dayIn(0, 1), concept: "Saldos al empezar a usar el sistema",
    lines: [["1.1.01", 650_000, 0], ["1.1.02", 6_200_000, 0], ["1.2.01", 85_000_000, 0], ["3.1.01", 0, 91_850_000]].map(([code, debit, credit]) => ({ accountId: account(String(code)), debit: Number(debit), credit: Number(credit) })),
  }))
  on(dayIn(0, 1), 8, (at) => addOpening(admin, { connectionId: known.blanca.id, kind: "deuda", amount: 94_000, erssan: 1_843, dueOn: dayIn(-1, 15), at }))
  on(dayIn(0, 1), 8, (at) => addOpening(admin, { connectionId: known.derlis.id, kind: "favor", amount: 60_000, at }))
  on(dayIn(0, 10), 9, (at) => pay(known.blanca.id, 94_000, "efectivo", at))

  /** Los que ese mes no se pudieron leer: con lo que marcó después se cobra o se devuelve la diferencia. El de Blanca se rompió, y todavía hay que cambiarlo. */
  const estimates: Record<number, [number, EstimateReason]> = { 2: [known.gustavo.id, "sin acceso"], 3: [known.sonia.id, "sin acceso"], 5: [known.blanca.id, "medidor averiado"] }
  /** Los que ese mes no gastaron lo de siempre: una pérdida en la panadería y otra en lo de María, la casa de Gustavo vacía. Lo de Gustavo y Sonia de antes arregla lo estimado: uno gastó más, y la otra menos. */
  const unusual: Record<number, Record<number, number>> = { 3: { [known.panaderia.id]: 2.6, [known.gustavo.id]: 2.9 }, 4: { [known.sonia.id]: 1.2 }, 5: { [known.maria.id]: 2.6, [known.gustavo.id]: 0 } }
  const usage = ({ m3 = 0 }: Member, month: number) => Math.max(1, Math.round(m3 * ([11, 0, 1].includes(Number(shiftPeriod(first, month).slice(5)) - 1) ? 1.15 : 1) * (0.85 + random() * 0.3)))
  async function readAll(month: number, day: string) {
    const period = shiftPeriod(first, month), pending = (await previewBills({ period, day })).rows.filter((row) => row.metered && row.status === "activa" && !row.reading)
    for (const { connectionId } of pending) {
      const member = accountsOf.find((row) => row.id === connectionId)!, [estimated, reason] = estimates[month] ?? []
      if (connectionId === estimated) { await estimateReading(reader, { connectionId, reason: reason!, readOn: day, confirmed: true }); continue }
      member.last += Math.round(usage(member, month) * (unusual[month]?.[connectionId] ?? 1))
      await saveReading(reader, { connectionId, current: member.last, readOn: day, confirmed: true })
    }
  }

  for (let month = 0; month <= MONTHS; month++) {
    const period = shiftPeriod(first, month), { from, to } = monthDays(period)
    on(from, 6, () => openPeriod(operator, { period, startsOn: from, endsOn: to }))
    if (month > 0) {
      for (const [at, member] of accountsOf.entries()) {
        const { habit = "puntual", until, cheque } = member
        // El último mes pagan antes los que después piden la baja o la suspensión: para eso hay que estar al día
        const early = month === MONTHS && ([known.herminio.id, known.quinta.id] as number[]).includes(member.id)
        if ((until !== undefined && month > until && !(member.id === known.ramon.id && month > 4)) || (habit === "bimestral" && month % 2)) continue
        const day = early ? 1 : habit === "tarde" ? 17 + (at % 9) : 2 + Math.floor(random() * 12)
        const method: PaymentMethod = cheque ? "cheque" : (["efectivo", "efectivo", "transferencia", "efectivo", "qr", "efectivo", "tarjeta"] as const)[Math.floor(random() * 7)]
        on(dayIn(month, day), 8 + (at % 4), (paidAt) => settle(member.id, method, paidAt, (owed) => (habit === "a cuenta" ? roundUp(owed * 0.6, 1_000) : habit === "redondea" ? roundUp(owed, 10_000) : owed)))
      }
      on(dayIn(month, 11), 10, async (paidAt) => { for (const { id } of newcomers) await settle(id, "efectivo", paidAt) })
      on(dayIn(month, 8), 12, async () => {
        const paid = shiftPeriod(period, -1), { pending, previous } = await erssanStatement(paid)
        if (pending + previous > 0) await registerDeposit(bookkeeper, { requestId: randomUUID(), month: paid, amount: pending + previous, depositedOn: dayIn(month, 8), reference: `Boleta ${7_100 + month}`, from: "banco" })
      })
    }
    on(dayIn(month, 10), 13, () => entry(dayIn(month, 10), "Cloro para la planta", "5.1.03", "1.1.01", 85_000 + month * 5_000))
    on(dayIn(month, 12), 13, () => entry(dayIn(month, 12), "Energía eléctrica de la bomba", "5.1.01", "1.1.02", 410_000 + Math.floor(random() * 12) * 5_000))
    on(dayIn(month, 21), 14, async () => { const amount = Math.floor((cash - 200_000) / 10_000) * 10_000; if (amount > 0) { cash -= amount; await entry(dayIn(month, 21), "Depósito de lo cobrado en caja", "1.1.02", "1.1.01", amount) } })
    on(dayIn(month, 28), 14, () => entry(dayIn(month, 28), "Jornal del operador de red", "5.1.02", "1.1.02", 650_000))
    if (month === MONTHS) break
    on(to, 15, () => readAll(month, to))
    on(to, 18, async (issuedAt) => {
      const connectionIds = (await previewBills({ period, day: to })).rows.filter((row) => !row.skip).map((row) => row.connectionId)
      const { skipped } = await issueBills(operator, { period, connectionIds, dueOn: dayIn(month + 1, 15), issuedAt })
      if (skipped.length) throw new Error(`Quedaron facturas sin emitir: ${skipped[0].reason}`)
    })
  }

  // Lo que le pasa a cada uno
  on(dayIn(2, 3), 9, async () => { known.norma.last = 0; await installMeter(operator, { connectionId: known.norma.id, planId: planIds[HOME], meterNumber: `AQU-0${++meters}`, initialReading: 0, installedOn: dayIn(2, 3) }) })
  on(dayIn(2, 9), 9, async (issuedAt) => {
    const billedFrom = shiftPeriod(first, 2), { id } = await enrol({ name: "Miguel Ángel Paredes", zone: 2, m3: 13 }, null)
    accountsOf.at(-1)!.last = 0
    await issueSeparate(operator, { requestId: randomUUID(), connectionId: id, lines: [{ feeId: feeId("Conexión nueva"), quantity: 1 }, { feeId: feeId("Medidor"), quantity: 1 }], cash: { method: "transferencia", reference: "Operación 481516" }, dueOn: null, issuedAt })
    await activateConnection(operator, { connectionId: id, on: dayIn(2, 9), billedFrom, meterNumber: `AQU-0${++meters}`, initialReading: 0 })
    await sign(id, dayIn(2, 9))
    newcomers.push({ id })
  })
  on(dayIn(2, 14), 9, async () => {
    const { id } = await enrol({ name: "Silvia Raquel Benegas", zone: 3, m3: 15 }, { on: dayIn(2, 14), billedFrom: shiftPeriod(first, 2) })
    await addService(operator, { connectionId: id, feeId: feeId("Cuota por conexión nueva"), fromPeriod: shiftPeriod(first, 2), untilPeriod: shiftPeriod(first, MONTHS + 2) })
    await sign(id, dayIn(2, 14))
    newcomers.push({ id })
  })
  on(dayIn(3, 3), 9, () => changePlan(admin, { connectionId: known.taller.id, planId: planIds.Comercial }))
  on(dayIn(3, 12), 9, async () => {
    const newMeter = `AQU-0${++meters}`, finalReading = known.maria.last + 6
    await changeMeter(operator, { connectionId: known.maria.id, changedOn: dayIn(3, 12), finalReading, newMeter, initialReading: 0, cause: "averia", reason: "El vidrio estaba empañado" })
    known.maria.last = 0
  })
  /** Lo destruyó el socio: se le factura con un mes para pagarlo, o se le presenta primero la liquidación */
  const destroy = (day: string, member: { id: number; last: number }, reason: string, billed: boolean) => on(day, 10, async (issuedAt) => {
    await changeMeter(operator, { connectionId: member.id, changedOn: day, finalReading: member.last + 2, newMeter: `AQU-0${++meters}`, initialReading: 0, cause: "destruido", reason, issuedAt, damage: { lines: [{ feeId: feeId("Medidor destruido por el socio"), amount: prices["Medidor destruido por el socio"] }], dueOn: billed ? daysAfter(day, DAMAGE_DAYS) : null } })
    member.last = 0
  })
  destroy(dayIn(5, 6), known.rosa, "Lo rompió al hacer la vereda", true)
  destroy(addDays(-3), known.derlis, "Un vehículo entró a la casa y lo aplastó", false)
  on(dayIn(4, 2), 7, async (issuedAt) => {
    const { document, creditable } = await billOf(known.panaderia.id, shiftPeriod(first, 3)), line = creditable.find((row) => row.kind === "excedente")!
    await createCreditNote(admin, { requestId: randomUUID(), documentId: document.id, reason: 3, lines: [{ lineId: line.id, amount: roundUp(line.left / 2, 1_000) }], issuedAt })
  })
  on(dayIn(5, 9), 14, async (issuedAt) => {
    const { document } = await billOf(known.taller.id, shiftPeriod(first, 4))
    await createDebitNote(admin, { requestId: randomUUID(), documentId: document.id, reason: 7, lines: [{ description: "Reposición del precinto del medidor", amount: 25_000, erssan: false }], dueOn: dayIn(5, 25), issuedAt })
  })
  /** Un aviso en papel, entregado en mano: reemplaza al que ya le había llevado su factura */
  const notify = (day: string, ...connectionIds: number[]) => on(day, 11, async () => {
    for (const { connectionId, noticeId } of await listCutoffs({ day })) if (noticeId && connectionIds.includes(connectionId)) await cancelNotice(operator, { connectionId, reason: "No recibió la factura: se le entrega el aviso en mano" })
    const { skipped } = await issueNotices(operator, { connectionIds, day })
    if (skipped.length) throw new Error(`No se pudo avisar el corte: ${skipped[0].reason}`)
  })
  on(dayIn(4, 22), 10, async (issuedAt) => {
    const visit = (connectionId: number) => issueSeparate(operator, { requestId: randomUUID(), connectionId, lines: [{ feeId: feeId("Visita técnica"), quantity: 1 }], cash: null, dueOn: dayIn(5, 15), issuedAt })
    await annulDocument(admin, { documentId: await visit(known.comite.id), reason: "La visita fue a otro socio" })
    await visit(known.gustavo.id)
  })
  /** Se cuenta la caja después de llevar lo cobrado al banco; `short`, lo que falta */
  const count = (day: string, short = 0) => on(day, 15, async (at) => {
    let left = await cashBalance() - short
    const detail = Object.fromEntries(denominations.map((value) => { const pieces = Math.floor(left / value); left -= pieces * value; return [value, pieces] }))
    await countCash(operator, { requestId: randomUUID(), detail, note: short ? "Un vuelto mal dado" : "", at }, true)
  })
  count(dayIn(4, 21)); count(dayIn(5, 21), 2_000)
  const fee = (name: string) => [{ feeId: feeId(name), amount: prices[name] }]
  // Los tres dejaron de pagar juntos: la estación sigue debiendo, Ramón se puso al día y volvió a tener agua, y Cristóbal pagó recién
  notify(dayIn(3, 17), known.estacion.id, known.ramon.id, known.cristobal.id)
  for (const { id } of [known.estacion, known.ramon, known.cristobal]) on(dayIn(4, 5), 15, () => cutService(operator, { connectionId: id, day: dayIn(4, 5), fees: fee("Desconexión") }))
  on(dayIn(4, 18), 9, (at) => settle(known.ramon.id, "efectivo", at))
  on(dayIn(4, 19), 9, () => reconnect(operator, { connectionId: known.ramon.id, day: dayIn(4, 19), reason: "", fees: fee("Reconexión") }))
  on(addDays(-2), 9, (at) => settle(known.cristobal.id, "efectivo", at))
  notify(addDays(-5), known.almacen.id)
  // A Pedro le avisó su factura. A Lucía también, pero hay que entregarle el aviso de nuevo. Isabel vino con el último aviso y pagó la mitad.
  on(today, 20, () => cancelNotice(operator, { connectionId: known.lucia.id, reason: "La casa estaba cerrada y la factura volvió a la oficina" }))
  on(dayIn(MONTHS, 1), 9, (at) => settle(known.isabel.id, "efectivo", at, (owed) => roundUp(owed / 2, 1_000)))

  // Hoy: el mes en curso va por la mitad
  on(today, 20, () => changeHolder(operator, { connectionId: known.teofilo.id, customer: holder({ name: "Adriana Barrios Núñez" }) }, true))
  on(today, 20, () => addCharge(operator, { connectionId: known.sonia.id, feeId: feeId("Visita técnica"), quantity: 1, unitPrice: 40_000, note: "Revisar la llave de paso" }))
  on(today, 19, (at) => pay(known.comite.id, 135_000, "transferencia", at))
  on(today, 20, () => suspendConnection(operator, { connectionId: known.quinta.id, reason: "Casa de veraneo: vuelve en unos meses" }))
  on(today, 20, () => terminateConnection(operator, { connectionId: known.herminio.id, reason: "Se mudó y demolió la casa" }))
  on(today, 20, () => enrol({ name: "Cirilo Ferreira Báez", zone: 1 }, null))
  on(today, 20, async () => {
    for (const [at, member] of accountsOf.filter(({ id, plan, last }) => id !== known.norma.id && plans[plan!].metered && last > 0).entries()) {
      if (at % 5 === 3) continue
      if (member.id === known.blanca.id) await estimateReading(reader, { connectionId: member.id, reason: "medidor averiado", confirmed: true })
      else if (at === 6) await estimateReading(reader, { connectionId: member.id, reason: "sin acceso", confirmed: true })
      else await saveReading(reader, { connectionId: member.id, current: (member.last += Math.round(usage(member, MONTHS) * (at === 12 ? 2.8 : 1))), confirmed: true })
    }
  })
  on(today, 21, async (paidAt) => voidPayment(admin, { paymentId: await registerPayment(operator, { requestId: randomUUID(), connectionId: known.juan.id, amount: 45_000, method: "efectivo", reference: "", paidAt }), reason: "Se cargó en la cuenta equivocada" }))

  const lastOf = async (table: typeof auditLog | typeof serviceEvents) => (await db.select({ id: sql<number>`coalesce(max(${table.id}), 0)`.mapWith(Number) }).from(table))[0].id
  let seen = 0, told = await lastOf(serviceEvents)
  for (const { day, hour, run } of story.sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour)) {
    const at = new Date(Math.min(Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00-03:00`), Date.now()))
    await run(at)
    // La auditoría y la historia de la conexión cuentan cada cosa en el día en que habría pasado
    const last = await lastOf(auditLog), event = await lastOf(serviceEvents)
    if (last > seen) await db.update(auditLog).set({ createdAt: at }).where(gt(auditLog.id, seen))
    if (event > told) await db.update(serviceEvents).set({ happenedOn: day }).where(and(gt(serviceEvents.id, told), eq(serviceEvents.happenedOn, today)))
    seen = last
    told = event
  }

  // Como si la DNIT hubiera aprobado todo menos lo del último mes, donde rechazó uno
  const recent = new Date(`${dayIn(MONTHS - 1, 28)}T00:00:00-03:00`)
  await db.update(documents).set({ status: "aprobado", sentAt: documents.issuedAt, approvedAt: sql`${documents.issuedAt} + interval '1 minute'`, sifenMessage: "Aprobado (dato de ejemplo)" }).where(and(lt(documents.issuedAt, recent), eq(documents.status, "pendiente")))
  const { document } = await billOf(known.panaderia.id, shiftPeriod(first, MONTHS - 1))
  await db.update(documents).set({ status: "rechazado", sentAt: document.issuedAt, sifenMessage: "1306 - RUC del receptor inexistente (dato de ejemplo)" }).where(eq(documents.id, document.id))
  return true
}
