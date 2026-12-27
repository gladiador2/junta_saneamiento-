import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { NextRequest } from "next/server"
import { describe, expect, it, vi } from "vitest"
import { GET } from "@/app/(app)/reportes/[clave]/csv/route"
import { getDb } from "@/lib/db"
import { connections } from "@/lib/db/schema"
import type { Role } from "@/lib/domain/labels"
import { reportGroups, type ReportGroup } from "@/lib/domain/report"
import { chosenFor, reportMenu, reports } from "@/lib/reports"
import { createUser, login } from "@/lib/services/accounts"
import { listAccounts, saveEntry, voidEntry } from "@/lib/services/bookkeeping"
import { saveFee } from "@/lib/services/catalog"
import { registerDeposit, voidDeposit } from "@/lib/services/erssan"
import { importConnections } from "@/lib/services/import"
import { changeMeter, waiveDamage, type Damage } from "@/lib/services/meters"
import { addOpening } from "@/lib/services/openings"
import { bill, detailOf, pay } from "./bills"
import { admin, at, connect, open, read, setSettings, TODAY, useBoard, useMinimum } from "./helpers"
import { checkReports, column, foot, lines, sheetOf } from "./report-checks"

/** Quién está usando el navegador, para las direcciones que miran la sesión */
const browser = vi.hoisted(() => ({ session: "" }))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (browser.session ? { value: browser.session } : undefined) }) }))

describe("la lista de reportes", () => {
  const every = Object.keys(reportGroups) as ReportGroup[], seenBy = (role: Role) => reports.filter((report) => report.roles.includes(role)), without = (...left: ReportGroup[]) => every.filter((group) => !left.includes(group))
  it("cada uno tiene su dirección, su nombre y de qué trata, y hay de todos los temas", () => {
    for (const name of ["key", "title"] as const) expect(new Set(reports.map((report) => report[name])).size, name).toBe(reports.length)
    // El nombre también va escrito dentro de los estilos de la hoja: sin comillas ni barras
    for (const { key, title, detail } of reports) { expect(key).toMatch(/^[a-z]+(-[a-z]+)*$/); expect(title, key).toMatch(/^[^"\\<]+$/); expect(detail, key).toBeTruthy() }
    expect(new Set(reports.map((report) => report.group))).toEqual(new Set(every))
  })
  it("cada rol ve lo suyo: el lecturista nada, la contabilidad solo quien la lleva, y la actividad de los usuarios solo el administrador", () => {
    expect(seenBy("lecturista")).toEqual([])
    expect(new Set(seenBy("operador").map((report) => report.group))).toEqual(new Set(without("erssan", "actividad")))
    expect(seenBy("operador").filter((report) => report.group === "caja").map((report) => report.key)).toEqual(["arqueos"])
    expect(new Set(seenBy("contador").map((report) => report.group))).toEqual(new Set(without("actividad")))
    expect(seenBy("administrador")).toEqual(reports)
  })

  const items = (...given: Parameters<typeof reportMenu>) => reportMenu(...given).flatMap((group) => group.items)
  it("la pantalla los muestra por tema, con los que tienen una pantalla propia", () => {
    expect(reportMenu("lecturista")).toEqual([])
    expect(reportMenu("administrador").map((group) => group.label)).toEqual(Object.values(reportGroups))
    for (const role of ["administrador", "contador", "operador"] as const) expect(items(role).map((item) => item.href), role).toEqual(expect.arrayContaining(seenBy(role).map((report) => `/reportes/${report.key}`)))
    expect(items("contador").map((item) => item.title)).toEqual(expect.arrayContaining(["Libro diario", "Libro mayor", "Sumas y saldos", "Libro de ventas"]))
    expect(items("operador").some((item) => item.href.startsWith("/contabilidad"))).toBe(false)
    expect(new Set(items("administrador").map((item) => item.href)).size).toBe(items("administrador").length)
  })
  it("se buscan por cualquier palabra de su nombre o de lo que dicen, con o sin acentos, y también por el tema", () => {
    expect(items("administrador", "padron").map((item) => item.title)).toContain("Padrón de socios")
    expect(items("administrador", "ANTIGUEDAD deuda").map((item) => item.href)).toEqual(["/reportes/deuda-por-antiguedad"])
    expect(items("administrador", "medidores")).toEqual(expect.arrayContaining(items("administrador").filter((item) => item.href === "/reportes/sin-medidor")))
    expect(reportMenu("administrador", "zanahoria")).toEqual([])
    expect(items("operador", "libro mayor")).toEqual([])
    expect(items("operador", "   ")).toEqual(items("operador"))
  })
})

describe("la planilla de un reporte", () => {
  useBoard()
  const download = (key: string, query = "") => GET(new NextRequest(`http://localhost/reportes/${key}/csv${query}`), { params: Promise.resolve({ clave: key }) })
  const enter = async (role: Role) => { await createUser(admin, { username: `uno-${role}`, name: role, role, password: "clave-de-prueba" }); browser.session = (await login(`uno-${role}`, "clave-de-prueba")).token }
  const status = async (...asked: Parameters<typeof download>) => (await download(...asked)).status

  it("la baja quien puede ver el reporte, y nadie más", async () => {
    browser.session = ""
    expect(await status("padron")).toBe(403)
    await enter("lecturista")
    expect(await status("padron")).toBe(403)
    await enter("operador")
    expect(await status("padron")).toBe(200)
    expect([await status("rendicion-de-cuentas"), await status("actividad-por-usuario")]).toEqual([403, 403])
    await enter("contador")
    expect([await status("rendicion-de-cuentas"), await status("actividad-por-usuario")]).toEqual([200, 403])
    expect([await status("no-existe"), await status("constructor")]).toEqual([404, 404])
  })
  it("trae lo que se eligió, con sus totales, y dice en su nombre de cuándo es", async () => {
    const ana = await connect({ name: "Ana Benítez" })
    await open("2026-12"); await read(ana, 10); await bill(ana, "2026-12", "2026-12-31"); await open("2027-01")
    await enter("operador")
    const response = await download("facturas-del-periodo", "?periodo=2026-12"), text = await response.text()
    expect(response.headers.get("content-disposition")).toContain('filename="facturas-del-periodo-2026-12.csv"')
    const [titles, ...rows] = text.slice(1).split("\r\n").map((line) => line.split(";"))
    expect(rows.map((row) => row[titles.indexOf("Socio")])).toEqual(["Ana Benítez", ""])
    expect(rows.map((row) => row[titles.indexOf("Total")])).toEqual([rows[0][titles.indexOf("Total")], rows[0][titles.indexOf("Total")]])
    expect(rows[1][0]).toBe("Totales")
    const inMarch = await download("cobros", "?desde=2027-03-01&hasta=2027-03-31")
    expect(inMarch.headers.get("content-disposition")).toContain('filename="cobros-2027-03-01-2027-03-31.csv"')
    expect((await inMarch.text()).split("\r\n")).toHaveLength(1)
  })
})

describe("los reportes en casos poco comunes", () => {
  useBoard()
  const said = async (key: string, given = {}) => new Map(lines(await sheetOf(key, given)).map((row) => [row[0], row[1]]))
  const accountOf = async (code: string) => (await listAccounts()).find((row) => row.code === code)!.id
  const entry = async (date: string, amount: number, from: string, to: string) => saveEntry(admin, { requestId: randomUUID(), date, concept: "Asiento de prueba", lines: [{ accountId: await accountOf(to), debit: amount, credit: 0 }, { accountId: await accountOf(from), debit: 0, credit: amount }] })

  it("una junta recién instalada los puede ver todos, aunque no tengan nada", async () => {
    await checkReports()
    await connect({ name: "Ana Benítez" })
    await checkReports()
  })
  it("si se elige algo que no existe, vuelve a lo de siempre; y lo elegido está siempre entre las opciones", async () => {
    await open("2027-01")
    const wrong = { periodo: "2020-01", mes: "nada", desde: "ayer", hasta: "2027-02-31", zona: "99999" }
    const { params } = await chosenFor({}, wrong)
    expect(params).toMatchObject({ today: TODAY, period: "2027-01", month: "2027-03", range: { fromText: TODAY, toText: TODAY }, zoneId: null, prefix: "SC" })
    for (const start of [undefined, "open", "previous"] as const) { const chosen = await chosenFor({ start }, wrong); expect(chosen.months, start).toContain(chosen.params.month); expect(chosen.periods, start).toContain(chosen.params.period) }
  })
  it("también antes de abrir el primer período", async () => {
    const chosen = await chosenFor({ start: "previous" }, {})
    expect(chosen.params).toMatchObject({ period: "2027-03", month: "2027-02" })
    expect(chosen.months).toEqual(["2027-03", "2027-02"])
  })

  it("en la rendición, los saldos con que se empieza a usar el sistema son lo que había, y no algo que entró", async () => {
    const start = await Promise.all((["1.1.01", "1.1.02", "1.2.01", "3.1.01"] as const).map(accountOf)), amounts = [650_000, 6_200_000, 85_000_000, -91_850_000]
    const id = await saveEntry(admin, { requestId: randomUUID(), date: "2027-02-01", concept: "Saldos al empezar", lines: start.map((accountId, at) => ({ accountId, debit: Math.max(0, amounts[at]), credit: Math.max(0, -amounts[at]) })) })
    await entry("2027-02-10", 50_000, "1.1.01", "5.1.03")
    const range = { desde: "2027-02-01", hasta: "2027-02-28" }, rows = lines(await sheetOf("rendicion-de-cuentas", range))
    expect(rows.slice(0, 11)).toEqual([
      ["Lo que había al empezar", ""], ["Caja", "650.000"], ["Banco", "6.200.000"], ["Total al empezar", "6.850.000"], ["Lo que entró", ""], ["Total de lo que entró", "0"],
      ["Lo que salió", ""], ["Cloro y productos químicos", "50.000"], ["Total de lo que salió", "50.000"], ["Lo que queda", ""], ["Caja", "600.000"],
    ])
    expect((await sheetOf("rendicion-de-cuentas", range)).note).toContain("los saldos con que se empezó a usar el sistema")
    // El mes siguiente ya viene en lo que había; y si se anula, no queda nada
    expect(lines(await sheetOf("rendicion-de-cuentas", { desde: "2027-03-01", hasta: TODAY })).slice(0, 6)).toEqual([["Lo que había al empezar", ""], ["Caja", "600.000"], ["Banco", "6.200.000"], ["Total al empezar", "6.800.000"], ["Lo que entró", ""], ["Total de lo que entró", "0"]])
    await voidEntry(admin, { entryId: id, reason: "Estaba mal cargado" })
    expect(lines(await sheetOf("rendicion-de-cuentas", { desde: "2027-02-01", hasta: TODAY })).slice(0, 6)).toEqual([["Lo que había al empezar", ""], ["Caja", "0"], ["Banco", "0"], ["Total al empezar", "0"], ["Lo que entró", ""], ["Total de lo que entró", "0"]])
  })
  it("de lo que vino en una planilla no se sabe de cuándo es el medidor; al cambiarlo, sí", async () => {
    await importConnections(admin, { text: "Cuenta;Nombre;Plan;Medidor;Lectura;Estado\n1;Ana Benítez;Básico;A-1;10;\n2;Luis Ríos;Básico;A-2;20;Cortada", billedFrom: "2027-03", readOn: "2027-02-28", confirmed: true })
    const placed = async () => lines(await sheetOf("medidores-instalados")).map((row) => [row[3], row[4], row[5]])
    expect(await placed()).toEqual([["A-1", "", ""], ["A-2", "", ""]])
    const [{ id: connectionId }] = await getDb().select().from(connections).where(eq(connections.number, 1))
    await changeMeter(admin, { connectionId, changedOn: "2027-02-28", finalReading: 12, newMeter: "A-3", initialReading: 0, cause: "vida_util", reason: "" })
    expect(await placed()).toEqual([["A-3", "28/02/2027", "0"], ["A-2", "", ""]])
    // El que dio la vuelta es el mismo de antes
    await changeMeter(admin, { connectionId, changedOn: "2027-03-01", finalReading: 99, newMeter: "A-3", initialReading: 0, cause: "vuelta", reason: "" })
    expect((await placed())[0]).toEqual(["A-3", "28/02/2027", "0"])
    vi.setSystemTime(at("2027-09-02"))
    expect(column(await sheetOf("cortadas-hace-seis-meses"), "Cortada desde")).toEqual([TODAY.split("-").reverse().join("/")])
  })

  it("un medidor destruido puede estar facturado, haber quedado sin efecto o no cobrarse", async () => {
    const feeId = await saveFee(admin, { name: "Medidor destruido", amount: 150_000, tax: "regimen", erssan: false, billing: "aparte", fine: false, moment: "medidor", active: true }, true)
    const destroy = async (name: string, damage: Damage | null) => { const connectionId = await connect({ name }); return { connectionId, changeId: await changeMeter(admin, { connectionId, changedOn: "2027-02-20", finalReading: null, newMeter: `N-${name}`, initialReading: 0, cause: "destruido", reason: "Se rompió", damage }, true) } }
    const lines = [{ feeId, amount: 150_000 }], ana = await destroy("Ana", { lines, dueOn: "2027-03-31" })
    await pay(ana.connectionId, 50_000, TODAY)
    await waiveDamage(admin, { changeId: (await destroy("Luis", { lines, dueOn: null })).changeId, reason: "Lo rompió el camión de la basura" })
    await destroy("Marta", null)
    const sheet = await sheetOf("medidores-destruidos", { desde: "2027-02-01" })
    expect([column(sheet, "Socio"), column(sheet, "Cobro")]).toEqual([["Ana", "Luis", "Marta"], ["Factura 001-001-0000001", "Sin efecto: Lo rompió el camión de la basura", "No se le cobra"]])
    expect([foot(sheet, "Importe"), foot(sheet, "Falta cobrar")]).toEqual([150_000, 100_000])
  })

  it("con IVA, el informe a la ERSSAN va sin el impuesto; y un saldo de antes del sistema era de agua", async () => {
    await setSettings({ vatRegime: "gravada", pricesIncludeVat: true })
    const id = await connect({ name: "Ana Benítez", billedFrom: "2027-01" })
    await open("2027-01")
    await read(id, 10)
    const { document } = await detailOf(await bill(id, "2027-01", "2027-01-31", "2027-02-15")), items = async (mes: string) => { const rows = lines(await sheetOf("informe-mensual-erssan", { mes })); return (item: number) => rows.filter((row) => row[0] === String(item)).at(-1)![3] }
    const january = await items("2027-01")
    expect(document.vat).toBeGreaterThan(2_700)
    expect([january(15), january(18), january(19)]).toEqual(["27.273", "27.273", "0"])
    expect(january(20)).toBe((27_273 - document.rounding).toLocaleString("es-PY"))
    await pay(id, document.total, "2027-02-05")
    const february = await items("2027-02")
    expect([february(15), february(19), february(20)]).toEqual(["0", "27.273", "0"])
    expect((await sheetOf("tarifario")).note).toMatch(/^Con el IVA incluido\. /)

    await addOpening(admin, { connectionId: id, kind: "deuda", amount: 40_000, erssan: 784, dueOn: "2027-01-10" })
    await pay(id, 40_000, TODAY)
    expect([(await items("2027-03"))(19), (await items("2027-03"))(20)]).toEqual(["39.216", "0"])
  })

  it("un gasto anulado no figura en lo que se gastó, y un depósito anulado tampoco", async () => {
    await voidEntry(admin, { entryId: await entry(TODAY, 10_000, "1.1.01", "5.1.01"), reason: "Cargado dos veces" })
    await entry(TODAY, 3_000, "1.1.01", "5.1.02")
    expect(lines(await sheetOf("gastos-por-cuenta"))).toEqual([["5.1.02", "Sueldos y jornales", "3.000", "100 %"]])
    expect([(await said("rendicion-de-cuentas")).get("Total de lo que salió"), (await said("rendicion-de-cuentas")).has("Energía eléctrica")]).toEqual(["3.000", false])
    expect(foot(await sheetOf("gastos"), "Importe")).toBe(3_000)
    await voidDeposit(admin, { depositId: await registerDeposit(admin, { requestId: randomUUID(), month: "2027-02", amount: 500, depositedOn: TODAY, reference: "Boleta 1", from: "caja" }, true), reason: "Otro mes" })
    expect((await sheetOf("depositos-erssan")).rows).toEqual([])
  })

  it("cuando el contador pasa el resultado del año al patrimonio, el balance deja de mostrarlo aparte", async () => {
    const id = await connect({ name: "Ana Benítez" })
    await open("2026-12")
    await read(id, 10)
    await bill(id, "2026-12", "2026-12-31", "2027-01-15")
    const shown = async () => new Map(lines(await sheetOf("balance-general")).map((row) => [row[1], row[2]])), before = "Resultado de los años anteriores, sin pasar al patrimonio"
    expect([(await shown()).get(before), (await shown()).get("Total del patrimonio")]).toEqual(["30.000", "30.000"])
    await entry("2026-12-31", 30_000, "3.1.01", "4.1.01")
    const after = await shown()
    expect([after.has(before), after.get("Total del patrimonio"), after.get("Total del activo"), after.get("Total del pasivo y el patrimonio")]).toEqual([false, "30.000", "30.600", "30.600"])
  })

  it("el tarifario dice cuánto es el consumo mínimo, si se usa", async () => {
    expect(column(await sheetOf("tarifario"), "Concepto")).not.toContain("Consumo mínimo")
    await useMinimum("piso")
    expect(lines(await sheetOf("tarifario")).find((row) => row[0] === "Consumo mínimo")).toEqual(["Consumo mínimo", "Hasta 5 m³, en lugar del plan", "18.000", ""])
  })
})
