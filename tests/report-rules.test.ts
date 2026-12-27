import { describe, expect, it } from "vitest"
import { toCsv } from "@/lib/domain/csv"
import { parseRange } from "@/lib/domain/dates"
import { formatGs } from "@/lib/domain/money"
import { cellText, choiceText, queryOf, reportsOf, sheetRows, yearTo, type Column, type ReportFilter, type ReportParams } from "@/lib/domain/report"
import { shortPeriod } from "@/lib/domain/periods"

const params: ReportParams = { today: "2027-03-01", period: "2027-02", month: "2027-02", range: parseRange("2027-02-01", "2027-02-28"), zoneId: null, prefix: "SC" }
const about = { key: "prueba", title: "Prueba", detail: "Para probar" }
const report = reportsOf("socios")

type Row = { id: number; number: number; name: string; meter: string; on: string | null; at: Date | null; owed: number; part?: string }
const ana: Row = { id: 7, number: 12, name: "Ana", meter: "007", on: "2027-02-03", at: new Date("2027-02-03T15:30:00-03:00"), owed: 41_250, part: "82,5 %" }
const luis: Row = { id: 8, number: 13, name: "=Luis", meter: "", on: null, at: null, owed: 8_750 }
const columns: Column<Row>[] = [
  ["Cuenta", "account", (row) => row.number], ["Socio", "text", (row) => row.name], ["Medidor", "code", (row) => row.meter], ["Desde", "day", (row) => row.on], ["Cobrado", "time", (row) => row.at],
  ["Debe", "number", (row) => row.owed], ["Parte", "percent", (row) => row.part], ["Firma", "blank"],
]
const both = report({ ...about, rows: async () => [ana, luis], columns, href: (row) => `/socios/${row.id}`, style: (row) => (row.on ? undefined : "muted") })

describe("cómo se arma un reporte", () => {
  it("cada columna se escribe como en las pantallas; lo que falta queda vacío", async () => {
    const { rows } = await both.run(params)
    expect(rows.map((row) => row.cells.map(cellText))).toEqual([
      ["SC-0012", "Ana", "007", "03/02/2027", "03/02/2027, 15:30", formatGs(41_250), "82,5 %", ""],
      ["SC-0013", "=Luis", "", "", "", formatGs(8_750), "", ""],
    ])
    expect(rows.map(({ href, style }) => [href, style])).toEqual([["/socios/7", undefined], ["/socios/8", "muted"]])
  })
  it("al pie van las sumas, salvo que una columna diga otra cosa", async () => {
    expect((await both.run(params)).totals!.map(cellText)).toEqual(["Totales", "", "", "", "", formatGs(50_000), "", ""])
    const chosen = report({ ...about, rows: async () => [ana, luis], columns: [["Socio", "text", (row) => row.name], ["Lectura", "number", (row) => row.number, false], ["Con fecha", "number", (row) => row.owed, (rows) => rows.filter((row) => row.on).length], ["Parte", "percent", (row) => row.part, () => "100 %"]] })
    expect((await chosen.run(params)).totals).toEqual(["Totales", null, 1, "100 %"])
  })
  it("sin filas no hay totales; tampoco si no hay nada que sumar, o si el reporte ya trae los suyos", async () => {
    expect(await report({ ...about, rows: async () => [] as Row[], columns }).run(params)).toMatchObject({ rows: [], totals: null })
    expect((await report({ ...about, rows: async () => [ana], columns: columns.slice(0, 4) }).run(params)).totals).toBeNull()
    expect((await report({ ...about, rows: async () => [ana], columns, footer: false }).run(params)).totals).toBeNull()
  })
  it("las columnas y la nota pueden depender de lo que se eligió", async () => {
    const months = report({ ...about, rows: async ({ month }) => [{ month }], columns: ({ month }) => yearTo(month).map((at): Column<{ month: string }> => [shortPeriod(at), "number", (row) => (row.month === at ? 1 : 0)]), note: (rows, { zoneId }) => (zoneId ? null : `${rows.length} mes`) })
    const sheet = await months.run(params)
    expect(sheet.columns.map((column) => column.label)).toEqual(["mar 26", "abr 26", "may 26", "jun 26", "jul 26", "ago 26", "sep 26", "oct 26", "nov 26", "dic 26", "ene 27", "feb 27"])
    expect([sheet.rows[0].cells.at(-1), sheet.note]).toEqual([1, "1 mes"])
  })
  it("la planilla lleva los títulos, las filas y los totales, y ningún nombre se ejecuta como fórmula", async () => {
    const sheet = await both.run(params), lines = toCsv(sheetRows(sheet)).slice(1).split("\r\n")
    expect(lines).toEqual(["Cuenta;Socio;Medidor;Desde;Cobrado;Debe;Parte;Firma", '"=""SC-0012""";Ana;"=""007""";03/02/2027;03/02/2027, 15:30;41250;82,5 %;', "\"=\"\"SC-0013\"\"\";'=Luis;;;;8750;;", "Totales;;;;;50000;;"])
  })
  it("un porcentaje que baja llega a la planilla como un número, y lo demás que empieza con un signo, como texto", () => {
    expect(toCsv([["-18,3 %", "-1.250 %", "-5", "-2+3", "-5 % x", "-A1"]]).slice(1)).toBe("-18,3 %;-1.250 %;-5;'-2+3;'-5 % x;'-A1")
  })
  it("quién lo ve y con qué se filtra lo dice cada uno; si no, quienes consultan, y sin filtros", () => {
    expect(both).toMatchObject({ key: "prueba", group: "socios", roles: ["administrador", "operador", "contador"], filters: [] })
    expect(reportsOf("caja", ["contador"])({ ...about, filters: ["rango"], rows: async () => [ana], columns })).toMatchObject({ group: "caja", roles: ["contador"], filters: ["rango"] })
    expect(reportsOf("caja", ["contador"])({ ...about, roles: ["administrador"], rows: async () => [ana], columns }).roles).toEqual(["administrador"])
  })
})

describe("lo que se eligió para un reporte", () => {
  const zones = [{ id: 1, name: "Centro" }, { id: 2, name: "Ruta 1" }], of = (...filters: ReportFilter[]) => ({ filters })
  const text = (filters: ReportFilter[], chosen: Partial<ReportParams> = {}) => choiceText(of(...filters), { ...params, ...chosen }, zones), between = (from: string, to: string) => text(["rango"], { range: parseRange(from, to) })

  it("va en la dirección, y solo lo que el reporte usa", () => {
    expect(queryOf(of(), params)).toEqual({})
    expect(queryOf(of("periodo", "zona"), { ...params, zoneId: 2 })).toEqual({ periodo: "2027-02", zona: 2 })
    expect(queryOf(of("mes"), params)).toEqual({ mes: "2027-02" })
    expect(queryOf(of("doce", "zona"), params)).toEqual({ mes: "2027-02", zona: null })
    expect(queryOf(of("rango"), params)).toEqual({ desde: "2027-02-01", hasta: "2027-02-28" })
    expect(queryOf(of("dia"), params)).toEqual({ hasta: "2027-02-28" })
  })
  it("se lee en el papel", () => {
    expect(text([])).toBe("")
    expect(text(["periodo", "zona"])).toBe("Febrero 2027 · Todas las zonas")
    expect(text(["periodo", "zona"], { zoneId: 2 })).toBe("Febrero 2027 · Ruta 1")
    expect(text(["mes"])).toBe("Febrero 2027")
    expect(text(["doce"])).toBe("De marzo 2026 a febrero 2027")
    expect(text(["dia"])).toBe("Al 28/02/2027")
  })
  it("un mes o un año enteros van con su nombre", () => {
    expect(between("2027-02-01", "2027-02-28")).toBe("Febrero 2027")
    expect(between("2027-01-01", "2027-12-31")).toBe("Año 2027")
    expect(between("2027-02-01", "2027-02-27")).toBe("Del 01/02/2027 al 27/02/2027")
    expect(between("2027-01-01", "2027-02-28")).toBe("Del 01/01/2027 al 28/02/2027")
    expect(between("2026-01-01", "2027-12-31")).toBe("Del 01/01/2026 al 31/12/2027")
    expect(between("2027-02-05", "2027-02-05")).toBe("El 05/02/2027")
  })
})
