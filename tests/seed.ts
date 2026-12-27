import { sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { DEMO_PASSWORD, seedDemo } from "@/lib/db/seed"
import { localDate } from "@/lib/domain/dates"
import { allRoles, CREDIT_NOTE, DEBIT_NOTE, INVOICE, paymentMethods } from "@/lib/domain/labels"
import { periodsBetween, shiftPeriod } from "@/lib/domain/periods"
import { reports } from "@/lib/reports"
import { listUsers, login } from "@/lib/services/accounts"
import { previewBills } from "@/lib/services/billing"
import { listEntries } from "@/lib/services/bookkeeping"
import { listPlans } from "@/lib/services/catalog"
import { listCutoffs } from "@/lib/services/cutoffs"
import { erssanStatement, monthRange } from "@/lib/services/erssan"
import { listPeriods } from "@/lib/services/periods"
import { listReadings, readingProgress } from "@/lib/services/readings"
import { dashboard, salesBook } from "@/lib/services/reports"
import { checkBooks } from "./books"
import { at, checkAudit, clear, migrated } from "./helpers"
import { checkReports, sheetOf } from "./report-checks"

const values = async (query: ReturnType<typeof sql>) => (await getDb().execute(query)).rows.map((row) => Object.values(row)[0])
const number = async (query: ReturnType<typeof sql>) => Number((await values(query))[0])

/** Lo que se le pide a la junta de ejemplo, cargada un día cualquiera. Cada día va en su archivo para que corran a la vez. */
export const checkSeed = (day: string) => describe(`la junta de ejemplo cargada el ${day}`, () => {
  const month = day.slice(0, 7), closed = periodsBetween(shiftPeriod(month, -6), shiftPeriod(month, -1))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: at(day) })
    await migrated()
    await clear()
    expect(await seedDemo()).toBe(true)
  }, 90_000)
  afterAll(() => { vi.useRealTimers() })

  it("tiene seis meses facturados enteros y el mes en curso a medio leer", async () => {
    expect((await listPeriods()).map((row) => row.period)).toEqual([month, ...closed.toReversed()])
    for (const period of closed) expect((await previewBills({ period })).ready, period).toBe(0)
    const { total, read } = await readingProgress(month)
    expect(read).toBeGreaterThan(total * 0.6)
    expect(read).toBeLessThan(total)
    expect(await number(sql`select count(*) from documents where period = ${month}`)).toBe(0)
    expect((await dashboard(closed.at(-1)!)).months.map(({ period, billed }) => [period, (billed ?? 0) > 0])).toEqual(closed.map((period) => [period, true]))
  })

  it("cierra: los asientos, las deudas y la tasa coinciden, y el libro de ventas con las cuentas de ingresos", async () => {
    await checkBooks()
    for (const period of closed) {
      const { totals } = await salesBook(monthRange(period)), range = monthRange(period)
      const booked = await number(sql`select coalesce(sum(l.credit - l.debit), 0) from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id where e.kind in ('factura', 'nota', 'anulacion') and a.key in ('servicio', 'aranceles', 'mora', 'multas', 'iva', 'tasa', 'redondeo') and e.date between ${range.fromText} and ${range.toText}`)
      expect(booked, period).toBe(totals.total)
    }
  })

  it("depositó la tasa de cada mes que ya venció", async () => {
    for (const period of closed.slice(0, -1)) expect((await erssanStatement(period)).pending, period).toBe(0)
  })

  it("trae un ejemplo de cada cosa que se ve en las pantallas", async () => {
    expect(new Set(await values(sql`select status from connections`))).toEqual(new Set(["solicitada", "activa", "cortada", "suspendida", "baja"]))
    expect(new Set((await listCutoffs()).map((row) => row.stage))).toEqual(new Set(["avisar", "en plazo", "cortar", "cortada"]))
    expect(new Set(await values(sql`select kind from service_events`))).toEqual(new Set(["solicitud", "alta", "corte", "reconexion", "suspension", "baja", "plan", "medidor", "titular"]))
    expect(new Set(await values(sql`select distinct document_type from documents`))).toEqual(new Set([INVOICE, CREDIT_NOTE, DEBIT_NOTE]))
    // Las del último mes son las que se van a querer imprimir: hay de las tres clases
    expect(new Set(await values(sql`select distinct stage from documents where period = ${closed.at(-1)!}`))).toEqual(new Set(["normal", "ultimo_aviso", "desconexion"]))
    expect(new Set(await values(sql`select distinct method from payments`))).toEqual(new Set([...paymentMethods, "anterior"]))
    expect(new Set(await values(sql`select distinct kind from document_lines`))).toEqual(new Set(["minimo", "plan", "excedente", "ajuste", "mora", "arancel", "tasa"]))
    expect((await listEntries({ range: monthRange(closed[0]), kind: "manual", page: 1 })).rows.length).toBeGreaterThan(1)
    expect((await listReadings(month, { state: "revisar" })).rows.length).toBeGreaterThan(0)
    expect(await number(sql`select count(*) from readings where period = ${month} and estimate_reason is not null`)).toBeGreaterThan(0)
    expect(await number(sql`select count(*) from payments where voided_at is not null`)).toBeGreaterThan(0)
    expect(await number(sql`select count(*) from documents where status = 'cancelado'`)).toBeGreaterThan(0)
    // La DNIT rechazó una porque no encontró el RUC: es de alguien que tiene RUC
    expect(await values(sql`select customer_ruc is not null from documents where status = 'rechazado'`)).toEqual([true])
    // Un arqueo que dio justo y otro en que faltó algo
    expect(await values(sql`select distinct counted < expected from cash_counts order by 1`)).toEqual([false, true])
    // Los aranceles de siempre vienen todos con su precio, y el cambio de titular no se cobra
    expect(await values(sql`select name from fees where amount = 0 or name ilike '%titular%'`)).toEqual([])
    // Un medidor destruido que ya se facturó y otro que el socio puede objetar
    expect(await values(sql`select document_id is not null from meter_changes where charge is not null order by 1`)).toEqual([false, true])
    // La mayoría firmó su contrato; el del titular nuevo está sin firmar
    expect(await number(sql`select count(*) from connections where status = 'activa' and contract_on is not null`)).toBeGreaterThan(await number(sql`select count(*) from connections where status = 'activa' and contract_on is null`))
    expect(await values(sql`select n.contract_on from connections n join service_events e on e.connection_id = n.id and e.kind = 'titular'`)).toEqual([null])
    expect(await number(sql`select count(*) from charges where document_id is null and voided_at is null`)).toBeGreaterThan(0)
    expect((await listPlans(month)).some((plan) => plan.upcoming.length)).toBe(true)
  })

  it("los morosos son los que cuenta la historia, y nadie más; Cristóbal ya pagó, y falta devolverle el agua", async () => {
    const found = await listCutoffs()
    expect(found.map((row) => row.customer).sort()).toEqual(["Almacén La Esperanza", "Cristóbal Medina Leguizamón", "Estación de Servicio San Carlos", "Lucía Fernández Ortiz", "Pedro Luis Acosta"])
    expect(found.filter((row) => !row.overdue).map((row) => row.customer)).toEqual(["Cristóbal Medina Leguizamón"])
  })

  it("no deja nada fechado en el futuro, y la auditoría y la historia de cada conexión cuentan cada cosa en su día", async () => {
    const now = at(day).toISOString()
    for (const [table, column] of [["documents", "issued_at"], ["payments", "paid_at"], ["audit_log", "created_at"]]) {
      expect(await number(sql`select count(*) from ${sql.identifier(table)} where ${sql.identifier(column)} > ${now}`), table).toBe(0)
    }
    for (const [table, column] of [["journal_entries", "date"], ["service_events", "happened_on"], ["readings", "read_on"], ["erssan_deposits", "deposited_on"], ["cutoff_notices", "issued_on"]]) {
      expect(await number(sql`select count(*) from ${sql.identifier(table)} where ${sql.identifier(column)} > ${day}`), table).toBe(0)
    }
    expect(await values(sql`select to_char(happened_on, 'YYYY-MM') from service_events where kind = 'plan'`)).toEqual([closed[3]])
    const issued = await getDb().execute<{ period: string; created_at: string }>(sql`select detail ->> 'period' as period, created_at from audit_log where action = 'factura.emision' order by id`)
    expect(issued.rows.map((row) => [row.period, localDate(new Date(row.created_at)).slice(0, 7)])).toEqual(closed.map((period) => [period, period]))
    await checkAudit()
  })

  it("tiene con qué llenar los reportes: se pueden ver todos, y casi ninguno sale vacío", async () => {
    const given = { desde: `${closed[0]}-01`, hasta: day }, empty: string[] = []
    await checkReports(given)
    for (const report of reports) if (!(await sheetOf(report.key, given)).rows.length) empty.push(report.key)
    // Para eso harían falta más de seis meses de historia
    expect(empty).toEqual(["cortadas-hace-seis-meses"])
  })

  it("tiene un usuario de cada rol, todos con la contraseña de ejemplo", async () => {
    const people = await listUsers()
    expect(new Set(people.map((person) => person.role))).toEqual(new Set(allRoles))
    for (const { username, role } of people) expect((await login(username, DEMO_PASSWORD)).role).toBe(role)
  })

  it("una segunda vez no toca nada", async () => {
    const before = await number(sql`select count(*) from audit_log`)
    expect(await seedDemo()).toBe(false)
    expect(await number(sql`select count(*) from audit_log`)).toBe(before)
  })
})
