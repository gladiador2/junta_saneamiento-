import { asc, eq, sql } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { allocations, auditLog, connections, customers, journalEntries, journalLines, payments, plans, receivables, serviceEvents, zones } from "@/lib/db/schema"
import { toCsv, type Cell } from "@/lib/domain/csv"
import { ConfirmError } from "@/lib/errors"
import { getAccount } from "@/lib/services/customers"
import { importConnections, importReadings } from "@/lib/services/import"
import { listReadings } from "@/lib/services/readings"
import { debtOf, favorOf, openDebts } from "@/lib/services/receivables"
import { memberSheet, readingSheet } from "@/lib/services/sheets"
import { bill, detailOf } from "./bills"
import { balance } from "./books"
import { admin, at, base, connect, open, operator, read, setSettings, useBoard } from "./helpers"

const sheet = (...lines: string[]) => lines.join("\n")
const everyone = () => getDb().select({
  id: connections.id, number: connections.number, customerId: customers.id, customer: customers.name, kind: customers.kind, ruc: customers.ruc, identity: customers.identity, phone: customers.phone, email: customers.email, address: connections.address, zone: zones.name, planId: connections.planId,
  meterNumber: connections.meterNumber, status: connections.status, billedFrom: connections.billedFrom, lastReading: connections.lastReading, lastReadOn: connections.lastReadOn,
}).from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).orderBy(asc(connections.number))
const failed = async (work: Promise<unknown>): Promise<Error> => work.then(() => { throw new Error("No falló") }, (error) => error)

describe("importar el padrón", () => {
  useBoard()
  const titles = "Cuenta;Nombre;Documento;Teléfono;Dirección;Zona;Plan;Medidor;Lectura;Deuda;Tasa ERSSAN;Vencimiento;A favor;Estado"
  const load = (text: string, confirmed = true) => importConnections(admin, { text, billedFrom: "2027-03", readOn: "2027-02-28", confirmed })
  const two = sheet(titles, "12;Ana Benítez;1.234.567;0981555123;Calle 1;Centro;Básico;AQU-1;1.250;85.000;1.700;10/01/2027;;", "7;Luis Ríos;80012345-0;;;San Miguel;SIN MEDIDOR;;;;;;12.000;")

  it("carga de una vez los socios, sus medidores y lo que debían", async () => {
    expect(await load(two)).toEqual({ added: 2, skipped: 0 })
    const [luis, ana] = await everyone()
    expect(luis).toMatchObject({ number: 7, customer: "Luis Ríos", ruc: "80012345", address: "San Miguel", zone: "San Miguel", planId: base.fixedId, meterNumber: null, status: "activa", billedFrom: "2027-03" })
    expect(ana).toMatchObject({ number: 12, customer: "Ana Benítez", identity: "1234567", phone: "0981555123", address: "Calle 1", zone: "Centro", planId: base.meteredId, meterNumber: "AQU-1", lastReading: 1_250, lastReadOn: "2027-02-28" })
    expect([await debtOf(ana.id), await favorOf(luis.id)]).toEqual([{ owed: 85_000, overdue: 85_000, service: 85_000, invoices: 1 }, 12_000])
    expect((await openDebts(ana.id))[0]).toMatchObject({ kind: "anterior", erssan: 1_700, dueOn: "2027-01-10" })
    // Lo que debían contra lo que había al empezar: la tasa que incluye se le debe a ERSSAN recién al cobrarla
    expect([await balance("cobrar"), await balance("favor")]).toEqual([85_000, -12_000])
    // La que se registre después sigue desde la más alta
    expect((await getAccount(await connect({ name: "Eva Paz" })))!.connection.number).toBe(13)
  })
  it("antes de cargar dice qué va a hacer, y sin confirmar no hace nada", async () => {
    const error = await failed(load(two.replace("Teléfono", "Sexo"), false))
    expect(error).toBeInstanceOf(ConfirmError)
    expect(error.message.split("\n")).toEqual([
      "Se van a cargar 2 conexiones de 2 socios, que se facturan desde Marzo 2027.", "Se crea la zona San Miguel.", "Deudas anteriores: Gs. 85.000 en 1 cuenta. De eso, Gs. 1.700 es tasa ERSSAN.", "Saldos a favor: Gs. 12.000 en 1 cuenta.", "No se usa la columna Sexo.",
    ])
    expect([await getDb().$count(connections), await getDb().$count(customers), await getDb().$count(zones)]).toEqual([0, 0, 1])
  })
  it("una fila mala no carga ninguna, y se dice cuál y por qué", async () => {
    await connect({ name: "Rosa Paz", number: 90, meter: "AQU-9", document: [1, "7654321"] })
    await getDb().insert(zones).values({ name: "Ruta" })
    await getDb().insert(plans).values({ name: "Viejo", categoryId: base.categoryId, metered: false, active: false })
    const error = await failed(load(sheet("Cuenta;Nombre;Documento;Zona;Plan;Medidor;Lectura;Fecha de lectura",
      "1;Está bien;;Centro;Básico;M1;5;", "2;Plan raro;;Centro;Comercial;M2;5;", "3;Plan viejo;;Centro;Viejo;;;", "4;Sin medidor;;Centro;Básico;;5;", "5;Sin lectura;;Centro;Básico;M5;;", "6;De más;;Centro;Sin medidor;M6;5;", "7;Medidor usado;;Centro;Básico;aqu-9;5;",
      "90;Otra persona;;Centro;Básico;M8;5;", "8;Otro nombre;7654321;Centro;Básico;M9;5;", "9;Del futuro;;Centro;Básico;M10;5;02/03/2027", "10;Sin zona;;;Básico;M11;5;", `11;Zona larga;;${"a".repeat(61)};Básico;M12;5;`,
    )))
    expect(error.message.split("\n").slice(1)).toEqual([
      expect.stringMatching(/^Fila 3: .*«Comercial».*Básico y Sin medidor/), expect.stringMatching(/^Fila 4: .*Viejo ya no se usa/), expect.stringMatching(/^Fila 5: .*número del medidor/), expect.stringMatching(/^Fila 6: .*última lectura/), expect.stringMatching(/^Fila 7: .*M6.*sin medidor/),
      expect.stringMatching(/^Fila 8: .*aqu-9.*SC-0090/), expect.stringMatching(/^Fila 9: .*SC-0090.*Rosa Paz/), expect.stringMatching(/^Fila 10: .*7654321.*Rosa Paz/), expect.stringMatching(/^Fila 11: .*futura/), expect.stringMatching(/^Fila 12: .*zona/), expect.stringMatching(/^Fila 13: .*zona.*60/),
    ])
    expect(await getDb().$count(connections)).toBe(1)
  })
  it("los medidores no se pueden haber leído en una fecha que todavía no llegó", async () => {
    await expect(importConnections(admin, { text: two, billedFrom: "2027-03", readOn: "2027-03-02", confirmed: true })).rejects.toThrow("futura")
  })
  it("si hay muchos problemas, muestra los primeros y cuenta el resto", async () => {
    const { message } = await failed(load(sheet("Cuenta;Nombre;Plan", ...Array.from({ length: 20 }, (_, at) => `${at + 1};Ana;Otro`))))
    expect(message.split("\n")).toHaveLength(14)
    expect(message).toMatch(/Fila 13: .*\nY 8 más\.$/)
  })
  it("importar dos veces no duplica: lo que ya estaba no se toca", async () => {
    await load(two)
    expect(await load(two, false)).toEqual({ added: 0, skipped: 2 })
    const more = sheet(two, "13;Eva Paz;;;;Centro;Sin medidor;;;;;;;")
    expect((await failed(load(more, false))).message).toMatch(/^Se va a cargar 1 conexión de 1 socio, .*\n2 cuentas ya estaban y no se tocan\.$/)
    expect(await load(more)).toEqual({ added: 1, skipped: 2 })
    expect((await everyone()).map((row) => row.number)).toEqual([7, 12, 13])
    expect((await openDebts((await everyone())[1].id)).length).toBe(1)
  })
  it("un socio con varias conexiones es una sola persona, también si ya estaba en el padrón", async () => {
    const rosa = (await getAccount(await connect({ name: "Rosa Paz", document: [1, "7654321"] })))!.customer.id
    await load(sheet("Cuenta;Nombre;Documento;Celular;Plan", "20;ANA BENITEZ;1234567;;Sin medidor", "21;Ana Benítez;1.234.567;0981555123;Sin medidor", "22;Rosa Paz;7654321;;Sin medidor", "23;Sin papeles;;;Sin medidor", "24;Sin papeles;;;Sin medidor"))
    const [, first, second, third, ...unknown] = await everyone()
    expect([first.customerId === second.customerId, first.phone, third.customerId]).toEqual([true, "0981555123", rosa])
    expect(unknown[0].customerId).not.toBe(unknown[1].customerId)
  })
  it("el tipo de socio se lee de su columna y, si falta, de su RUC", async () => {
    await load(sheet("Cuenta;Nombre;Documento;Tipo;Plan", "1;Ana Benítez;1234567;;Sin medidor", "2;Despensa Itá;80012345-0;;Sin medidor", "3;Escuela 214;80069563-1;Entidad del Estado;Sin medidor", "4;Club Social;;Institución;Sin medidor", "5;Luis Ríos;7654321-8;física;Sin medidor"))
    expect((await everyone()).map((row) => row.kind)).toEqual(["fisica", "juridica", "estado", "juridica", "fisica"])
    const error = await failed(load(sheet("Cuenta;Nombre;Documento;Tipo;Plan", "6;Municipalidad;;Estado;Sin medidor", "7;Otra;80012345-0;Persona;Sin medidor", "8;Rara;;Cosa;Sin medidor")))
    expect(error.message.split("\n").slice(1)).toEqual([expect.stringMatching(/^Fila 2: .*Estado.*RUC/), expect.stringMatching(/^Fila 3: .*empresa o institución/), expect.stringMatching(/^Fila 4: .*«Cosa»/)])
  })
  it("antes de cargar nombra a los que parecen del Estado y no lo dicen", async () => {
    const error = await failed(load(sheet("Cuenta;Nombre;Documento;Tipo;Plan", "1;Escuela 214;80069563-1;;Sin medidor", "2;Municipalidad;80012345-0;Estado;Sin medidor", "3;Ana Benítez;;;Sin medidor"), false))
    expect(error).toBeInstanceOf(ConfirmError)
    expect(error.message).toMatch(/Parece del Estado Escuela 214:.*columna Tipo/)
  })
  it("las que estaban cortadas o suspendidas siguen así, con su historia", async () => {
    await load(sheet("Cuenta;Nombre;Plan;Estado", "1;Ana Benítez;Sin medidor;Cortada", "2;Luis Ríos;Sin medidor;suspendido", "3;Eva Paz;Sin medidor;"))
    const rows = await everyone()
    expect(rows.map((row) => row.status)).toEqual(["cortada", "suspendida", "activa"])
    expect((await getAccount(rows[0].id))!.events.map(({ kind, note }) => [kind, note])).toEqual([["corte", "Ya estaba así al cargar la planilla"], ["alta", "Cargada desde una planilla"]])
  })
  it("con un período abierto no se cargan para facturar desde uno anterior", async () => {
    await open("2027-04")
    await expect(load(two)).rejects.toThrow("se factura desde Abril 2027")
  })
  it("a la primera factura llega lo que debía, sin volver a cobrarle tasa ni IVA por eso", async () => {
    await load(two)
    const { id } = (await everyone())[1]
    await open("2027-03")
    vi.setSystemTime(at("2027-03-31"))
    await importReadings(admin, { text: "Cuenta\tLectura\n12\t1.260", readOn: "2027-03-31", confirmed: true })
    await setSettings({ lateRate: 0 })
    const { document } = await detailOf(await bill(id, "2027-03", "2027-03-31"))
    expect(document).toMatchObject({ total: 30_600, erssan: 600, vat: 0, previousBalance: 85_000 })
    expect(document.detail.debts).toEqual([{ reference: "Saldo anterior", dueOn: "2027-01-10", owed: 85_000 }])
  })
})

describe("importar lecturas", () => {
  useBoard()
  const load = (text: string, confirmed = false) => importReadings(operator, { text, readOn: "2026-12-31", confirmed })
  const consumed = async () => (await listReadings("2026-12")).rows.map((row) => row.m3)
  async function route() {
    const ids = [await connect({ name: "Ana", meter: "M-A", initialReading: 100 }), await connect({ name: "Luis", meter: "M-B" }), await connect({ name: "Eva", meter: "M-C" })]
    await open("2026-12")
    return ids
  }

  it("carga la planilla del recorrido, por cuenta o por medidor, y saltea a quien no se leyó", async () => {
    await route()
    expect(await load(sheet("Cuenta;Medidor;Lectura anterior;Lectura actual", "SC-0001;M-A;100;112", ";m-b;0;9", "3;M-C;0;"))).toEqual({ saved: 2, same: 0 })
    expect(await consumed()).toEqual([12, 9, null])
    expect((await listReadings("2026-12")).rows[0]).toMatchObject({ current: 112, readOn: "2026-12-31" })
  })
  it("una fila mala no carga ninguna, y se dice cuál y por qué", async () => {
    await route()
    await connect({ name: "Fijo", planId: base.fixedId, number: 9 })
    const error = await failed(load(sheet("Cuenta;Medidor;Lectura", "1;;90", "2;M-B;9", "3;M-A;5", "77;;5", ";M-Z;5", "9;;5", ";M-C;9,5")))
    expect(error.message.split("\n").slice(1)).toEqual([
      expect.stringMatching(/^Fila 2: .*SC-0001.*menor que la anterior \(100\)/), expect.stringMatching(/^Fila 4: .*SC-0003.*M-C.*M-A/), expect.stringMatching(/^Fila 5: .*cuenta 77 no existe/), expect.stringMatching(/^Fila 6: .*M-Z/), expect.stringMatching(/^Fila 7: .*SC-0009.*no tiene medidor/), expect.stringMatching(/^Fila 8: .*«9,5».*entero/),
    ])
    expect(await consumed()).toEqual([null, null, null])
  })
  it("importar dos veces no cambia nada, y con otro número la corrige", async () => {
    await route()
    await load("Cuenta;Lectura\n1;112\n2;9")
    expect(await load("Cuenta;Lectura\n1;112\n2;9")).toEqual({ saved: 0, same: 2 })
    expect(await load("Cuenta;Lectura\n1;113\n2;9")).toEqual({ saved: 1, same: 1 })
    expect(await consumed()).toEqual([13, 9, null])
  })
  it("los consumos raros se avisan juntos, y no se carga nada hasta confirmar", async () => {
    await route()
    await load("Cuenta;Lectura\n1;110\n2;10\n3;10")
    await open("2027-01")
    const text = "Cuenta;Lectura\n1;200\n2;300\n3;21", error = await failed(load(text))
    expect(error).toBeInstanceOf(ConfirmError)
    expect(error.message.split("\n")).toEqual(["Revisá estas lecturas antes de cargarlas:", expect.stringMatching(/^Fila 2, SC-0001: .*90 m³.*10 m³/), expect.stringMatching(/^Fila 3, SC-0002: .*290 m³/)])
    expect((await listReadings("2027-01")).rows.map((row) => row.m3)).toEqual([null, null, null])
    expect(await load(text, true)).toEqual({ saved: 3, same: 0 })
  })
  it("la que ya se facturó no se cambia, y repetirla no molesta", async () => {
    const [ana] = await route()
    await load("Cuenta;Lectura\n1;112")
    await bill(ana, "2026-12", "2026-12-31")
    expect(await load("Cuenta;Lectura\n1;112\n2;9")).toEqual({ saved: 1, same: 1 })
    await expect(load("Cuenta;Lectura\n1;115")).rejects.toThrow(/Fila 2: SC-0001.*ya se facturó/)
  })
})

describe("planillas que se bajan", () => {
  useBoard()
  const rowsOf = async (parts: AsyncIterable<Cell[][]>) => { const rows: Cell[][] = []; for await (const part of parts) rows.push(...part); return rows }

  it("el padrón sale con los títulos con que se carga, y pasa entero a otra instalación", async () => {
    const load = (text: string, confirmed: boolean) => importConnections(admin, { text, billedFrom: "2027-03", readOn: "2027-02-20", confirmed })
    await load(sheet("Cuenta;Nombre;Documento;Tipo;Teléfono;Correo;Dirección;Referencia;Zona;Plan;Medidor;Lectura;Fecha de lectura;Deuda;Tasa ERSSAN;Vencimiento;A favor;Estado",
      "12;Ana Benítez;1.234.567;;021555123;ana@ejemplo.com;Calle 1;Portón verde;San Miguel;Básico;000123;1.250;15/02/2027;85.000;1.700;10/01/2027;;Cortada", "13;=Luis Ríos;80012345-0;Estado;;;;;;Sin medidor;;;;;;;12.000;", "14;Ana Benítez;1234567;;;;;;;Sin medidor;;;;;;;;Suspendida",
    ).replaceAll(";;;Sin medidor", ";;Centro;Sin medidor"), true)
    const file = toCsv(await rowsOf(memberSheet({}))), people = async () => (await everyone()).map(({ id: _, customerId: __, ...row }) => row), before = await people()
    const money = async () => Promise.all((await everyone()).map(async ({ id }) => [await favorOf(id), (await openDebts(id)).map(({ total, erssan, dueOn }) => ({ total, erssan, dueOn }))])), owed = await money()
    expect(file.split("\r\n")[0]).toBe("\uFEFFCuenta;Nombre;Documento;Tipo;Teléfono;Correo;Dirección;Referencia;Zona;Plan;Medidor;Lectura;Fecha de lectura;Deuda;Tasa ERSSAN;Vencimiento;A favor;Estado")
    expect(await load(file, false)).toEqual({ added: 0, skipped: 3 })
    await getDb().transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      for (const table of [allocations, payments, journalLines, journalEntries, receivables, serviceEvents, connections, customers, auditLog]) await tx.delete(table)
    })
    expect(await load(file, true)).toEqual({ added: 3, skipped: 0 })
    expect([await people(), await money()]).toEqual([before, owed])
  })
  it("se bajan los que se están mirando, y sin socios queda el modelo vacío", async () => {
    expect(await rowsOf(memberSheet({}))).toHaveLength(1)
    await connect({ name: "Ana" })
    await connect({ name: "Luis", planId: base.fixedId })
    expect((await rowsOf(memberSheet({ planId: base.fixedId }))).slice(1).map((row) => row[1])).toEqual(["Luis"])
  })
  it("la hoja para salir a leer se completa y se vuelve a cargar", async () => {
    await connect({ name: "Ana", meter: "M-A", initialReading: 100 })
    const luis = await connect({ name: "Luis", meter: "M-B" })
    await connect({ name: "Fijo", planId: base.fixedId })
    await open("2026-12")
    await read(luis, 9)
    const rows = await rowsOf(readingSheet("2026-12", {}))
    expect(rows).toEqual([["Cuenta", "Socio", "Zona", "Dirección", "Referencia", "Medidor", "Lectura anterior", "Lectura actual"], ["SC-0001", "Ana", "Centro", "Calle 1", "", { exact: "M-A" }, 100, null], ["SC-0002", "Luis", "Centro", "Calle 1", "", { exact: "M-B" }, 0, 9]])
    rows[1][7] = 112
    expect(await importReadings(operator, { text: toCsv(rows), readOn: "2026-12-31", confirmed: false })).toEqual({ saved: 1, same: 1 })
    expect(await rowsOf(readingSheet("2026-12", { state: "pendientes" }))).toHaveLength(1)
  })
})
