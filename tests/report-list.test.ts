import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { parseRange } from "@/lib/domain/dates"
import { formatGs } from "@/lib/domain/money"
import { findReport } from "@/lib/reports"
import { countUnbilled, previewBills } from "@/lib/services/billing"
import { trialBalance } from "@/lib/services/bookkeeping"
import { erssanStatement } from "@/lib/services/erssan"
import { paymentTotals } from "@/lib/services/payments"
import { dashboard, salesBook } from "@/lib/services/reports"
import { balance, checkBooks } from "./books"
import { BUSY_DAY, busyBoard } from "./busy-board"
import { at, checkAudit, migrated } from "./helpers"
import { checkReports, column, foot, lines, sheetOf } from "./report-checks"

const february = { desde: "2027-02-01", hasta: "2027-02-28" }, everything = { desde: "2026-01-01", hasta: "2027-03-20" }

describe("los reportes de una junta con de todo", () => {
  let ids: Awaited<ReturnType<typeof busyBoard>>
  beforeAll(async () => {
    await migrated()
    ids = await busyBoard()
  }, 60_000)
  afterAll(async () => {
    await checkBooks()
    await checkAudit()
    vi.useRealTimers()
  })

  it("todos se pueden ver, imprimir y llevar a una planilla, con lo que se elija", async () => {
    await checkReports()
    await checkReports({ ...everything, periodo: "2027-01", mes: "2027-02", zona: String(ids.north) })
  })

  describe("socios", () => {
    it("el padrón trae a quienes no se dieron de baja, y se puede ver por zona", async () => {
      const sheet = await sheetOf("padron")
      expect(column(sheet, "Socio")).toEqual(["Ana Benítez", "Luis Duarte", "=Escuela Básica 214", "Marta Giménez", "Rosa Vera", "Pedro Acosta", "Nilda Sosa", "Sonia Ríos"])
      expect(sheet.rows[2]).toMatchObject({ href: `/socios/${ids.school}` })
      expect(lines(sheet)[0]).toEqual(["SC-0001", "Ana Benítez", "Cédula 1234567", "", "Centro", "Calle 1", "Básico", "M-11", "Activa"])
      expect(column(await sheetOf("padron", { zona: String(ids.north) }), "Cuenta")).toEqual(["SC-0003", "SC-0004"])
    })
    it("cuántos hay en cada zona y en cada plan, según cómo están", async () => {
      const zones = await sheetOf("socios-por-zona"), plans = await sheetOf("socios-por-plan")
      expect(zones.columns.map((shown) => shown.label)).toEqual(["Zona", "Activas", "Cortadas", "Suspendidas", "Solicitadas", "De baja", "Total"])
      expect(lines(zones)).toEqual([["Barrio Norte", "1", "0", "1", "0", "1", "3"], ["Centro", "4", "1", "0", "1", "0", "6"]])
      expect(lines(plans)).toEqual([["Básico", "3", "1", "1", "1", "0", "6"], ["Comercial", "1", "0", "0", "0", "0", "1"], ["Sin medidor", "1", "0", "0", "0", "1", "2"]])
      expect(zones.totals).toEqual(plans.totals)
    })
    it("quiénes son contribuyentes y quiénes no", async () => {
      expect(lines(await sheetOf("socios-por-tipo"))).toEqual([["Persona", "0", "5", "1", "6"], ["Entidad del Estado", "1", "0", "0", "1"]])
    })
    it("cómo fue cambiando el padrón, mes a mes", async () => {
      const sheet = await sheetOf("socios-mes-a-mes")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Mes", "Altas", "Bajas", "Cortes", "Reconexiones", "Suspensiones", "Activas al cierre", "Cortadas al cierre", "Suspendidas al cierre", "Socios al cierre"])
      expect(lines(sheet)).toEqual([
        ["Agosto 2026", "1", "0", "1", "0", "0", "0", "1", "0", "1"], ["Septiembre 2026", "0", "0", "0", "0", "0", "0", "1", "0", "1"], ["Octubre 2026", "0", "0", "0", "0", "0", "0", "1", "0", "1"], ["Noviembre 2026", "0", "0", "0", "0", "0", "0", "1", "0", "1"],
        ["Diciembre 2026", "7", "0", "0", "0", "0", "7", "1", "0", "8"], ["Enero 2027", "0", "0", "0", "0", "0", "7", "1", "0", "8"], ["Febrero 2027", "0", "1", "0", "0", "1", "5", "1", "1", "7"], ["Marzo 2027", "0", "0", "1", "1", "0", "5", "1", "1", "7"],
      ])
      expect([foot(sheet, "Altas"), foot(sheet, "Socios al cierre")]).toEqual([8, null])
    })
    it("lo que les pasó a las conexiones en unas fechas", async () => {
      expect(column(await sheetOf("altas", { desde: "2026-12-01", hasta: "2026-12-31" }), "Socio")).toEqual(["Ana Benítez", "Luis Duarte", "=Escuela Básica 214", "Marta Giménez", "Juan Ortiz", "Pedro Acosta", "Nilda Sosa"])
      expect(lines(await sheetOf("bajas-y-suspensiones", february))).toEqual([["SC-0004", "Marta Giménez", "Barrio Norte", "12/02/2027", "Suspensión pedida por el socio", "Viaja por tres meses", "admin"], ["SC-0005", "Juan Ortiz", "Barrio Norte", "12/02/2027", "Baja", "Se mudó", "admin"]])
      expect(lines(await sheetOf("cambios-de-titular", february))).toEqual([["SC-0008", "Nilda Sosa", "Centro", "10/02/2027", "Antes, Mirta Sosa", "admin"]])
      expect(lines(await sheetOf("cambios-de-plan", february))).toEqual([["SC-0008", "Nilda Sosa", "Centro", "10/02/2027", "De Sin medidor a Comercial", "admin"]])
      expect((await sheetOf("altas", february)).rows).toEqual([])
    })
    it("quiénes no tienen servicio, desde cuándo, por qué y cuánto deben", async () => {
      const sheet = await sheetOf("inactivos")
      expect(lines(sheet).map((row) => row.slice(0, -1))).toEqual([
        ["SC-0004", "Marta Giménez", "Barrio Norte", "Suspendida", "12/02/2027", "Viaja por tres meses"], ["SC-0005", "Juan Ortiz", "Barrio Norte", "De baja", "12/02/2027", "Se mudó"], ["SC-0009", "Sonia Ríos", "Centro", "Cortada", "10/08/2026", "Ya estaba así"],
      ])
      expect(column(sheet, "Debe")).toEqual(["", foot(sheet, "Debe"), ""].map((cell) => (typeof cell === "number" ? formatGs(cell) : cell)))
      expect(foot(sheet, "Debe")).toBeGreaterThan(70_000)
    })
    it("qué dato le falta a cada uno", async () => {
      expect(lines(await sheetOf("datos-incompletos")).map((row) => [row[1], row[3]])).toEqual([["Ana Benítez", "teléfono"], ["Luis Duarte", "documento, teléfono"], ["=Escuela Básica 214", "teléfono"], ["Marta Giménez", "teléfono"], ["Rosa Vera", "documento, teléfono"], ["Pedro Acosta", "teléfono"], ["Sonia Ríos", "teléfono"]])
    })
    it("quién firmó su contrato: se firma al pedir la conexión", async () => {
      const sheet = await sheetOf("contratos")
      expect(lines(sheet).slice(0, 2)).toEqual([["SC-0001", "Ana Benítez", "Centro", "Activa", "12/03/2027", "Firmado"], ["SC-0002", "Luis Duarte", "Centro", "Activa", "", "Sin firmar"]])
      expect([sheet.rows.length, foot(sheet, "Contrato")]).toEqual([8, "7 sin firmar"])
    })
  })

  describe("consumo de agua", () => {
    const january = { periodo: "2027-01" }
    it("las lecturas de un mes, con lo que había marcado el medidor anterior y lo que se estimó", async () => {
      const sheet = await sheetOf("lecturas")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "Medidor", "Anterior", "Actual", "Del medidor anterior", "Consumo m³", "Leída el", "Observación"])
      expect(lines(sheet)).toEqual([
        ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "M-13", "0", "30", "5", "35", "26/02/2027", ""],
        ["SC-0001", "Ana Benítez", "Centro", "M-11", "0", "8", "4", "12", "26/02/2027", ""], ["SC-0007", "Pedro Acosta", "Centro", "M-7", "60", "", "", "20", "26/02/2027", "Estimada: medidor averiado"],
      ])
      expect(foot(sheet, "Consumo m³")).toBe(67)
      expect(column(await sheetOf("lecturas", { zona: String(ids.north), periodo: "2026-12" }), "Consumo m³")).toEqual(["40", "0"])
    })
    it("cuánto se consumió en cada zona, con cada plan y por tramos: siempre suma lo mismo", async () => {
      expect(lines(await sheetOf("consumo-por-zona", january))).toEqual([["Barrio Norte", "2", "40", "20", "48,8 %"], ["Centro", "2", "42", "21", "51,2 %"]])
      expect(lines(await sheetOf("consumo-por-plan", january))).toEqual([["Básico", "4", "82", "21", "100 %"]])
      const steps = await sheetOf("consumo-por-rangos", january)
      expect(lines(steps)).toEqual([["Sin consumo", "1", "25 %", "0", "0 %"], ["1 a 5 m³", "1", "25 %", "5", "6,1 %"], ["6 a 10 m³", "0", "0 %", "0", "0 %"], ["11 a 15 m³", "0", "0 %", "0", "0 %"], ["16 a 20 m³", "0", "0 %", "0", "0 %"], ["21 a 30 m³", "0", "0 %", "0", "0 %"], ["31 a 50 m³", "2", "50 %", "77", "93,9 %"], ["Más de 50 m³", "0", "0 %", "0", "0 %"]])
      for (const period of ["2026-12", "2027-01", "2027-02", "2027-03"]) {
        const { m3 } = (await dashboard(period)).water
        for (const key of ["lecturas", "consumo-por-zona", "consumo-por-plan", "consumo-por-rangos"]) expect(foot(await sheetOf(key, { periodo: period }), "Consumo m³"), `${key} de ${period}`).toBe(m3)
      }
    })
    it("quiénes consumen más, quiénes nada y quiénes mucho más que lo de siempre", async () => {
      expect(lines(await sheetOf("mayores-consumos"))).toEqual([["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Básico", "35", "52,2 %"], ["SC-0007", "Pedro Acosta", "Centro", "Básico", "20", "29,9 %"], ["SC-0001", "Ana Benítez", "Centro", "Básico", "12", "17,9 %"]])
      expect(lines(await sheetOf("consumo-cero", january))).toEqual([["SC-0001", "Ana Benítez", "Centro", "M-1", "10", "29/01/2027", "1"]])
      expect((await sheetOf("consumo-cero")).rows).toEqual([])
      expect(lines(await sheetOf("consumo-fuera-de-lo-normal", january))).toEqual([["SC-0007", "Pedro Acosta", "Centro", "M-7", "42", "18", "133,3 %"]])
    })
    it("lo que se estimó, por qué y cuántos meses seguidos van", async () => {
      expect(lines(await sheetOf("lecturas-estimadas", january))).toEqual([["SC-0004", "Marta Giménez", "Barrio Norte", "M-4", "Sin acceso", "5", "1"]])
      expect(lines(await sheetOf("lecturas-estimadas"))).toEqual([["SC-0007", "Pedro Acosta", "Centro", "M-7", "Medidor averiado", "20", "1"]])
    })
    it("doce meses de la junta y de cada cuenta", async () => {
      expect(lines(await sheetOf("consumo-mes-por-mes"))).toEqual([["Diciembre 2026", "4", "0", "68", "17", ""], ["Enero 2027", "4", "1", "82", "21", "20,6 %"], ["Febrero 2027", "3", "1", "67", "22", "-18,3 %"], ["Marzo 2027", "1", "0", "12", "12", "-82,1 %"]])
      const sheet = await sheetOf("historial-por-cuenta")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "abr 26", "may 26", "jun 26", "jul 26", "ago 26", "sep 26", "oct 26", "nov 26", "dic 26", "ene 27", "feb 27", "mar 27", "Total m³", "Promedio"])
      expect(lines(sheet).find((row) => row[0] === "SC-0001")).toEqual(["SC-0001", "Ana Benítez", "Centro", "", "", "", "", "", "", "", "", "10", "0", "12", "12", "34", "9"])
      expect([foot(sheet, "Total m³"), foot(sheet, "ene 27"), foot(sheet, "Promedio")]).toEqual([229, 82, null])
    })
    it("la planilla para salir a leer trae lo que falta del mes abierto", async () => {
      const sheet = await sheetOf("planilla-de-lecturas")
      expect(lines(sheet)).toEqual([
        ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Calle 2", "Portón verde", "M-13", "30", "", ""], ["SC-0007", "Pedro Acosta", "Centro", "Calle 1", "", "M-7", "60", "", ""], ["SC-0009", "Sonia Ríos", "Centro", "Calle 1", "", "M-9", "0", "", "Cortada"],
      ])
    })
  })

  describe("facturación", () => {
    const parts = ["Agua", "Servicios", "Multas", "Mora", "Tasa ERSSAN", "Redondeo", "Total"], factura = (number: number) => `001-001-${String(number).padStart(7, "0")}`
    it("las facturas de un mes, con lo que lleva cada una y la multa detrás de la suya", async () => {
      const sheet = await sheetOf("facturas-del-periodo")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Factura", "Cuenta", "Socio", "Zona", "Clase", "Vence", "Consumo m³", ...parts])
      expect(lines(sheet).slice(0, 3)).toEqual([
        [factura(23), "SC-0003", "=Escuela Básica 214", "Barrio Norte", "Desconexión", "15/03/2027", "35", "80.000", "", "", "1.072", "1.621", "-43", "82.650"], [factura(22), "SC-0003", "=Escuela Básica 214", "Barrio Norte", "Multa", "15/03/2027", "", "", "", "5.000", "", "", "", "5.000"],
        [factura(24), "SC-0001", "Ana Benítez", "Centro", "Normal", "15/03/2027", "12", "30.000", "", "", "", "600", "", "30.600"],
      ])
      expect(sheet.rows.length).toBe(9)
      expect(parts.map((label) => foot(sheet, label))).toEqual([247_500, 0, 20_000, 3_191, 5_013, -154, 275_550])
      expect(foot(await sheetOf("facturas-del-periodo", { zona: String(ids.north) }), "Total")).toBe(87_650)
    })
    it("lo mismo por zona, por plan y por clase", async () => {
      expect(lines(await sheetOf("facturado-por-zona"))).toEqual([["Barrio Norte", "2", "80.000", "", "5.000", "1.072", "1.621", "-43", "87.650", "31,8 %"], ["Centro", "7", "167.500", "", "15.000", "2.119", "3.392", "-111", "187.900", "68,2 %"]])
      expect(lines(await sheetOf("facturado-por-plan"))).toEqual([
        ["Básico", "5", "152.500", "", "10.000", "2.239", "3.094", "-83", "167.750", "60,9 %"], ["Comercial", "2", "60.000", "", "5.000", "229", "1.205", "-34", "66.400", "24,1 %"], ["Sin medidor", "2", "35.000", "", "5.000", "723", "714", "-37", "41.400", "15 %"],
      ])
      expect(lines(await sheetOf("facturas-por-clase"))).toEqual([["Normal", "1", "30.600"], ["Último aviso", "1", "61.400"], ["Desconexión", "3", "163.550"], ["Multas por falta de pago", "4", "20.000"]])
      for (const [period, total] of [["2026-12", 300_900], ["2027-01", 370_500], ["2027-02", 275_550], ["2027-03", 0]] as const)
        for (const key of ["facturas-del-periodo", "facturado-por-zona", "facturado-por-plan", "facturas-por-clase"]) expect(foot(await sheetOf(key, { periodo: period }), "Total"), `${key} de ${period}`).toBe(total)
    })
    it("por concepto suma lo mismo que el libro de ventas", async () => {
      const sheet = await sheetOf("facturado-por-concepto", february)
      expect(lines(sheet)).toEqual([
        ["Agua", "Importe del plan", "6", "0", "175.000"], ["Agua", "Excedente", "2", "0", "62.500"], ["Agua", "Ajustes y diferencias de lectura", "1", "0", "20.000"], ["Servicios", "Visita técnica", "1", "0", "50.000"],
        ["Multas", "Multa por conexión clandestina", "1", "0", "80.000"], ["Multas", "Multa por falta de pago", "4", "0", "20.000"], ["Mora", "Interés por pago fuera de término", "4", "0", "3.191"], ["Tasa ERSSAN", "Para depositar en ERSSAN", "6", "0", "4.813"], ["Redondeo", "A favor del socio (SEDECO)", "4", "0", "-154"],
      ])
      for (const range of [february, everything]) expect(foot(await sheetOf("facturado-por-concepto", range), "Importe")).toBe((await salesBook(parseRange(range.desde, range.hasta))).totals.total)
    })
    it("a quién le falta la factura del mes abierto, y por qué", async () => {
      const sheet = await sheetOf("sin-emitir")
      expect(lines(sheet).map((row) => [row[0], row.at(-1)])).toEqual([["SC-0003", "Falta la lectura"], ["SC-0001", "Se puede emitir"], ["SC-0002", "Se puede emitir"], ["SC-0007", "Falta la lectura"], ["SC-0008", "Se puede emitir"]])
      expect([sheet.rows.length, foot(sheet, "Total")]).toEqual([await countUnbilled("2027-03"), (await previewBills({ period: "2027-03" })).total])
      expect((await sheetOf("sin-emitir", { periodo: "2027-02" })).rows).toEqual([])
    })
    it("notas y comprobantes anulados, con el motivo", async () => {
      const notes = await sheetOf("notas", february)
      expect(lines(notes)).toEqual([
        [factura(1), "SC-0003", "=Escuela Básica 214", "Barrio Norte", "05/02/2027", "Nota de crédito", factura(9), "Devolución y Ajuste de precios", "-10.200"], [factura(1), "SC-0001", "Ana Benítez", "Centro", "05/02/2027", "Nota de débito", factura(13), "Recupero de gasto", "20.000"],
      ])
      expect(foot(notes, "Importe")).toBe(9_800)
      expect(lines(await sheetOf("anulados", february))).toEqual([[factura(20), "SC-0002", "Luis Duarte", "Centro", "05/02/2027", "Factura", "05/02/2027", "Era de otro socio", "admin", "40.000"]])
    })
    it("lo que se le facturó al Estado, lo de aranceles y las multas", async () => {
      const state = await sheetOf("facturado-al-estado", everything)
      expect(lines(state)[0]).toEqual([factura(1), "SC-0003", "=Escuela Básica 214", "Barrio Norte", "31/12/2026", "Factura", "80069563-1", "LP-23019-26-152345", "94.350"])
      expect([state.rows.length, foot(state, "Importe")]).toEqual([6, 258_750])
      expect(lines(await sheetOf("aranceles-facturados", february))).toEqual([[factura(19), "SC-0001", "Ana Benítez", "Centro", "05/02/2027", "Visita técnica", "1", "50.000"]])
      const fines = await sheetOf("multas", february)
      expect(lines(fines).map((row) => [row[1], row[5], ...row.slice(-2)])).toEqual([["SC-0007", "Multa por conexión clandestina", "80.000", ""], ["SC-0003", "Multa por falta de pago", "5.000", "5.000"], ["SC-0002", "Multa por falta de pago", "5.000", "5.000"], ["SC-0007", "Multa por falta de pago", "5.000", ""], ["SC-0008", "Multa por falta de pago", "5.000", "5.000"]])
      expect([foot(fines, "Importe"), foot(fines, "Falta cobrar")]).toEqual([100_000, 15_000])
    })
    it("la planilla para repartir trae una fila por casa, sin las que ya no tienen servicio", async () => {
      expect(lines(await sheetOf("planilla-de-reparto"))[0]).toEqual(["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Calle 2", "Portón verde", "Desconexión", "2", "87.650", "", ""])
      const december = await sheetOf("planilla-de-reparto", { periodo: "2026-12" })
      expect(column(december, "Cuenta")).toEqual(["SC-0003", "SC-0001", "SC-0002", "SC-0007", "SC-0008"])
    })
    it("mes por mes: lo facturado contra lo cobrado, y lo de cada cuenta", async () => {
      expect(lines(await sheetOf("facturado-y-cobrado"))).toEqual([["Diciembre 2026", "300.900", "0", "300.900"], ["Enero 2027", "370.500", "216.300", "154.200"], ["Febrero 2027", "415.350", "80.600", "334.750"], ["Marzo 2027", "0", "272.500", "-272.500"]])
      const accounts = await sheetOf("facturado-por-cuenta"), ana = lines(accounts).find((row) => row[0] === "SC-0001")!
      expect(ana.slice(-5)).toEqual(["30.600", "30.600", "100.600", "", "161.800"])
      expect(foot(accounts, "Total")).toBe(foot(await sheetOf("facturado-y-cobrado"), "Facturado"))
    })
    it("el tarifario que rige en un mes, para exhibir en la oficina", async () => {
      const sheet = await sheetOf("tarifario")
      expect(lines(sheet)).toEqual([
        ["Agua", "", "", ""], ["Básico", "Residencial, con medidor: hasta 15 m³", "30.000", "2.500"], ["Sin medidor", "Residencial, importe fijo", "35.000", ""], ["Comercial", "Residencial, importe fijo", "60.000", ""],
        ["Otros servicios", "", "", ""], ["Medidor destruido", "Cuando el socio destruye el medidor", "150.000", ""], ["Visita técnica", "En una factura aparte", "50.000", ""],
        ["Multas", "", "", ""], ["Multa por conexión clandestina", "En una factura aparte", "80.000", ""], ["Multa por falta de pago", "Por cada factura vencida sin pagar", "5.000", ""],
      ])
      expect(sheet.note).toBe("Exonerado de IVA. Al agua se le suma la tasa ERSSAN, de 2 %.")
      expect(column(await sheetOf("tarifario", { periodo: "2026-12" }), "Concepto")).toContain("Comercial")
    })
    it("cómo está cada tipo de comprobante en la DNIT", async () => {
      const sheet = await sheetOf("comprobantes-dnit", everything)
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Comprobante", "Pendiente de envío", "En proceso en la DNIT", "Aprobado", "Rechazado", "Cancelado", "Número inutilizado", "Total"])
      expect(lines(sheet)).toEqual([["Factura electrónica", "29", "0", "0", "0", "1", "0", "30"], ["Nota de crédito electrónica", "1", "0", "0", "0", "0", "0", "1"], ["Nota de débito electrónica", "1", "0", "0", "0", "0", "0", "1"]])
    })
  })

  describe("deudas", () => {
    it("cuánto debe cada cuenta según hace cuánto venció, y por zona: es lo que dice el libro", async () => {
      const sheet = await sheetOf("deuda-por-antiguedad"), owed = await balance("cobrar")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "Sin vencer", "Hasta 30 días", "31 a 60", "61 a 90", "Más de 90", "Total"])
      // Al 20/03: lo de diciembre lleva 64 días vencido, lo de enero 33, lo de febrero 5, y la nota de débito vence en junio
      expect(lines(sheet)).toEqual([
        ["SC-0001", "Ana Benítez", "Centro", "20.000", "30.600", "", "", "", "50.600"], ["SC-0002", "Luis Duarte", "Centro", "", "41.400", "40.950", "35.700", "", "118.050"], ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "", "87.650", "76.750", "44.350", "", "208.750"],
        ["SC-0005", "Juan Ortiz", "Barrio Norte", "", "", "40.950", "35.700", "", "76.650"], ["SC-0008", "Nilda Sosa", "Centro", "", "66.400", "35.700", "", "", "102.100"],
      ])
      expect(foot(sheet, "Total")).toBe(owed)
      expect(lines(await sheetOf("deuda-por-zona"))).toEqual([["Barrio Norte", "2", "", "87.650", "117.700", "80.050", "", "285.400", "51,3 %"], ["Centro", "3", "20.000", "138.400", "76.650", "35.700", "", "270.750", "48,7 %"]])
      expect(foot(await sheetOf("deuda-por-antiguedad", { zona: String(ids.north) }), "Total")).toBe(285_400)
    })
    it("quiénes deben más, y cuántos deben una factura, dos o más", async () => {
      expect(lines(await sheetOf("mayores-deudores")).map((row) => [row[1], row[3], ...row.slice(-3)])).toEqual([
        ["=Escuela Básica 214", "Activa", "3", "208.750", "208.750"], ["Luis Duarte", "Activa", "3", "118.050", "118.050"], ["Nilda Sosa", "Activa", "2", "102.100", "102.100"], ["Juan Ortiz", "De baja", "2", "76.650", "76.650"], ["Ana Benítez", "Activa", "1", "30.600", "50.600"],
      ])
      expect(lines(await sheetOf("morosos-por-facturas"))).toEqual([["1 factura vencida", "1", "30.600"], ["2 facturas vencidas", "2", "178.750"], ["3 facturas vencidas", "2", "326.800"]])
    })
    it("factura por factura, con los días de atraso y el interés que lleva", async () => {
      const sheet = await sheetOf("facturas-pendientes")
      expect(sheet.rows.length).toBe(18)
      expect(lines(sheet)[0]).toEqual(["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Factura 001-001-0000001", "15/01/2027", "64", "94.350", "50.000", "44.350", "437"])
      expect(foot(sheet, "Falta pagar")).toBe(await balance("cobrar"))
    })
    it("quiénes tienen saldo a favor", async () => {
      const sheet = await sheetOf("saldos-a-favor")
      expect(lines(sheet)).toEqual([["SC-0004", "Marta Giménez", "Barrio Norte", "Suspendida", "38.800"]])
      expect(foot(sheet, "A favor")).toBe(-(await balance("favor")))
    })
  })

  describe("cobranza", () => {
    it("los cobros de unas fechas, sin contar los anulados, sumados de cuatro maneras", async () => {
      const january = { desde: "2027-01-01", hasta: "2027-01-31" }, sheet = await sheetOf("cobros", january)
      expect(lines(sheet)).toEqual([
        ["1", "05/01/2027, 12:00", "SC-0001", "Ana Benítez", "Centro", "Efectivo", "", "admin", "30.600"], ["2", "05/01/2027, 12:00", "SC-0004", "Marta Giménez", "Barrio Norte", "Transferencia bancaria", "", "admin", "100.000"],
        ["3", "05/01/2027, 12:00", "SC-0003", "=Escuela Básica 214", "Barrio Norte", "Cheque", "", "admin", "50.000"], ["4", "05/01/2027, 12:00", "SC-0008", "Mirta Sosa", "Centro", "QR", "8812", "operador", "35.700"],
      ])
      expect(lines(await sheetOf("cobros-por-dia", everything))).toEqual([["05/01/2027", "4", "30.600", "185.700", "216.300"], ["05/02/2027", "2", "80.600", "", "80.600"], ["10/03/2027", "1", "272.500", "", "272.500"]])
      expect(lines(await sheetOf("cobros-por-forma", january))).toEqual([["Transferencia bancaria", "1", "100.000", "46,2 %"], ["Cheque", "1", "50.000", "23,1 %"], ["QR", "1", "35.700", "16,5 %"], ["Efectivo", "1", "30.600", "14,1 %"]])
      expect(lines(await sheetOf("cobros-por-cobrador", everything))).toEqual([["admin", "5", "353.100", "150.000", "503.100"], ["operador", "2", "30.600", "35.700", "66.300"]])
      expect(lines(await sheetOf("cobros-por-zona", everything))).toEqual([["Barrio Norte", "2", "150.000", "26,3 %"], ["Centro", "5", "419.400", "73,7 %"]])
      const taken = (await paymentTotals(parseRange(everything.desde, everything.hasta))).reduce((sum, row) => sum + row.amount, 0)
      for (const key of ["cobros", "cobros-por-dia", "cobros-por-forma", "cobros-por-cobrador", "cobros-por-zona"]) expect(foot(await sheetOf(key, everything), "Importe"), key).toBe(taken)
    })
    it("los anulados, con el motivo y quién lo hizo", async () => {
      expect(lines(await sheetOf("cobros-anulados", everything))).toEqual([["5", "SC-0001", "Ana Benítez", "Centro", "05/01/2027, 12:00", "Efectivo", "05/01/2027, 12:00", "Cargado dos veces", "admin", "5.000"]])
    })
    it("de lo que se facturó cada mes, cuánto ya se cobró", async () => {
      expect(lines(await sheetOf("efectividad"))).toEqual([["Diciembre 2026", "300.900", "185.150", "115.750", "", "61,5 %"], ["Enero 2027", "360.300", "165.950", "194.350", "", "46,1 %"], ["Febrero 2027", "275.550", "49.500", "226.050", "", "18 %"]])
    })
  })

  describe("avisos y cortes", () => {
    it("en qué paso está cada cuenta morosa", async () => {
      const sheet = await sheetOf("situacion-de-cortes")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "Situación", "Teléfono", "Facturas vencidas", "Vencido", "Avisada el", "Se puede cortar desde"])
      expect(lines(sheet)).toEqual([
        ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Para cortar", "", "3", "208.750", "28/02/2027", "20/03/2027"], ["SC-0002", "Luis Duarte", "Centro", "Para cortar", "", "3", "118.050", "28/02/2027", "20/03/2027"],
        ["SC-0008", "Nilda Sosa", "Centro", "Para avisar", "0981222333", "2", "102.100", "", ""], ["SC-0009", "Sonia Ríos", "Centro", "Cortada", "", "", "", "", ""],
      ])
      expect([foot(sheet, "Vencido"), foot(sheet, "Facturas vencidas")]).toEqual([428_900, null])
      expect(column(await sheetOf("situacion-de-cortes", { zona: String(ids.north) }), "Cuenta")).toEqual(["SC-0003"])
    })
    it("la lista para salir a cortar lleva solo las que ya se puede, y la de reconectar, las que no deben nada vencido", async () => {
      expect(lines(await sheetOf("orden-de-corte"))).toEqual([["SC-0003", "=Escuela Básica 214", "Barrio Norte", "Calle 2", "Portón verde", "M-13", "208.750", "", "", ""], ["SC-0002", "Luis Duarte", "Centro", "Calle 1", "", "", "118.050", "", "", ""]])
      expect(lines(await sheetOf("para-reconectar"))).toEqual([["SC-0009", "Sonia Ríos", "Centro", "Calle 1", "", "M-9", "", "10/08/2026"]])
    })
    it("los cortes y las reconexiones de unas fechas", async () => {
      expect(lines(await sheetOf("cortes-y-reconexiones", { desde: "2027-03-01", hasta: "2027-03-20" }))).toEqual([
        ["SC-0007", "Pedro Acosta", "Centro", "04/03/2027", "Corte por mora", "Debía Gs. 143.000 en 2 facturas vencidas y otras deudas", "admin"], ["SC-0007", "Pedro Acosta", "Centro", "11/03/2027", "Reconexión", "Pagó todo", "admin"],
      ])
      expect((await sheetOf("cortes-y-reconexiones", february)).rows).toEqual([])
    })
    it("las que llevan más de seis meses cortadas, que son las que pueden quedarse sin el medidor", async () => {
      expect(lines(await sheetOf("cortadas-hace-seis-meses"))).toEqual([["SC-0009", "Sonia Ríos", "Centro", "Calle 1", "M-9", "10/08/2026", "7", ""]])
      vi.setSystemTime(at("2027-02-10"))
      expect((await sheetOf("cortadas-hace-seis-meses")).rows).toEqual([])
      vi.setSystemTime(at("2027-02-11"))
      expect(column(await sheetOf("cortadas-hace-seis-meses"), "Meses")).toEqual(["6"])
      vi.setSystemTime(at(BUSY_DAY))
    })
    it("a quiénes les avisó la factura del mes, y con qué", async () => {
      const sheet = await sheetOf("avisos-en-la-factura")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Factura", "Cuenta", "Socio", "Zona", "Aviso", "Facturas vencidas", "Vencido", "Interés", "Se puede cortar desde"])
      expect(lines(sheet).map((row) => [row[1], ...row.slice(4)])).toEqual([
        ["SC-0003", "Desconexión", "2", "116.100", "1.072", "20/03/2027"], ["SC-0002", "Desconexión", "2", "71.650", "723", "20/03/2027"], ["SC-0007", "Desconexión", "2", "138.000", "1.167", "03/03/2027"], ["SC-0008", "Último aviso", "1", "35.700", "229", ""],
      ])
      expect(column(await sheetOf("avisos-en-la-factura", { periodo: "2027-01" }), "Aviso")).toEqual(["Último aviso", "Último aviso", "Último aviso", "Último aviso"])
    })
  })

  describe("medidores", () => {
    it("los que están puestos, desde cuándo, y cuáles ya cumplieron sus siete años", async () => {
      const sheet = await sheetOf("medidores-instalados")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "Medidor", "Instalado el", "Años", "Vida útil", "Última lectura", "Leído el", "Estado"])
      expect(lines(sheet)).toEqual([
        ["SC-0001", "Ana Benítez", "Centro", "M-11", "14/02/2027", "0", "", "20", "19/03/2027", "Activa"], ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "M-13", "14/02/2027", "0", "", "30", "26/02/2027", "Activa"],
        ["SC-0004", "Marta Giménez", "Barrio Norte", "M-4", "01/12/2026", "0", "", "0", "28/12/2026", "Suspendida"], ["SC-0007", "Pedro Acosta", "Centro", "M-7", "01/12/2026", "0", "", "60", "29/01/2027", "Activa"], ["SC-0009", "Sonia Ríos", "Centro", "M-9", "01/08/2026", "0", "", "0", "01/12/2026", "Cortada"],
      ])
      vi.setSystemTime(at("2033-12-01"))
      expect(lines(await sheetOf("medidores-instalados")).map((row) => [row[3], row[5], row[6]])).toEqual([["M-11", "6", ""], ["M-13", "6", ""], ["M-4", "7", "Cumplida"], ["M-7", "7", "Cumplida"], ["M-9", "7", "Cumplida"]])
      vi.setSystemTime(at(BUSY_DAY))
    })
    it("los que hay que cambiar: averiados, y los que cumplieron su vida útil", async () => {
      expect(lines(await sheetOf("medidores-para-cambiar"))).toEqual([["SC-0007", "Pedro Acosta", "Centro", "Calle 1", "", "M-7", "Averiado", "26/02/2027", "22"]])
      vi.setSystemTime(at("2033-12-11"))
      expect(lines(await sheetOf("medidores-para-cambiar")).map((row) => row.slice(5))).toEqual([["M-4", "Cumplió 7 años", "01/12/2033", "10"], ["M-7", "Averiado", "26/02/2027", "2.480"], ["M-9", "Cumplió 7 años", "01/08/2033", "132"]])
      vi.setSystemTime(at(BUSY_DAY))
    })
    it("los que se cambiaron, y los que destruyó el socio con lo que falta cobrar", async () => {
      expect(lines(await sheetOf("cambios-de-medidor", february))).toEqual([
        ["SC-0001", "Ana Benítez", "Centro", "14/02/2027", "M-1", "14", "M-11", "0", "Se averió o marca mal", "Marcaba de menos", "admin"], ["SC-0003", "=Escuela Básica 214", "Barrio Norte", "14/02/2027", "M-3", "80", "M-13", "0", "Destruido o perdido por el socio", "Lo pisó un camión", "admin"],
      ])
      const destroyed = await sheetOf("medidores-destruidos", february)
      expect(destroyed.columns.map((shown) => shown.label)).toEqual(["Cuenta", "Socio", "Zona", "Fecha", "Medidor", "Motivo", "Cobro", "Importe", "Falta cobrar"])
      expect(lines(destroyed)).toEqual([["SC-0003", "=Escuela Básica 214", "Barrio Norte", "14/02/2027", "M-3", "Lo pisó un camión", "Falta facturarlo", "150.000", "150.000"]])
    })
    it("quiénes no tienen medidor", async () => {
      expect(lines(await sheetOf("sin-medidor"))).toEqual([["SC-0002", "Luis Duarte", "Centro", "Calle 1", "", "Sin medidor", "Activa"], ["SC-0008", "Nilda Sosa", "Centro", "Calle 1", "", "Comercial", "Activa"]])
    })
  })

  describe("caja y contabilidad", () => {
    it("lo que entró y salió de la caja y del banco, con el saldo que fue quedando", async () => {
      const cash = await sheetOf("movimientos-de-caja", february)
      expect(cash.columns.map((shown) => shown.label)).toEqual(["Fecha", "Concepto", "Entró", "Salió", "Saldo"])
      expect(lines(cash)).toEqual([
        ["", "Lo que había antes", "", "", "30.600"], ["03/02/2027", "Jornal de limpieza", "", "20.000", "10.600"], ["03/02/2027", "Depósito en el banco", "", "5.000", "5.600"],
        ["05/02/2027", "Recibo 6, SC-0001 Ana Benítez", "30.600", "", "36.200"], ["05/02/2027", "Recibo 7, SC-0001 Ana Benítez", "50.000", "", "86.200"], ["20/02/2027", "Faltante en el arqueo de caja del 20/02/2027", "", "1.200", "85.000"],
      ])
      expect([foot(cash, "Entró"), foot(cash, "Salió"), foot(cash, "Saldo")]).toEqual([80_600, 26_200, 85_000])
      expect(lines(await sheetOf("movimientos-de-banco", february)).at(-1)).toEqual(["08/02/2027", "Tasa ERSSAN de Enero 2027, Boleta 41", "", "4.350", "146.350"])
      expect([foot(await sheetOf("movimientos-de-caja", everything), "Saldo"), foot(await sheetOf("movimientos-de-banco", everything), "Saldo")]).toEqual([await balance("caja"), await balance("banco")])
    })
    it("los arqueos, con lo que faltó o sobró", async () => {
      const sheet = await sheetOf("arqueos", february)
      expect(lines(sheet)).toEqual([["20/02/2027, 12:00", "operador", "86.200", "85.000", "-1.200", "Faltó un vuelto"]])
      expect(sheet.rows[0].href).toMatch(/^\/cobros\/arqueo\/\d+$/)
      expect((await sheetOf("arqueos", { desde: "2027-02-21", hasta: "2027-03-20" })).rows).toEqual([])
    })
    it("en qué se gastó: uno por uno, por cuenta y mes a mes, y es lo que dicen los libros", async () => {
      expect(lines(await sheetOf("gastos", everything))).toEqual([
        ["03/02/2027", "Factura de la ANDE", "Energía eléctrica", "40.000"], ["03/02/2027", "Jornal de limpieza", "Sueldos y jornales", "20.000"], ["20/02/2027", "Faltante en el arqueo de caja del 20/02/2027", "Faltantes y sobrantes de caja", "1.200"], ["", "Redondeos de las facturas de esas fechas", "Redondeos a favor del socio", "245"],
      ])
      expect(lines(await sheetOf("gastos-por-cuenta", everything))).toEqual([["5.1.01", "Energía eléctrica", "40.000", "65,1 %"], ["5.1.02", "Sueldos y jornales", "20.000", "32,5 %"], ["5.1.07", "Faltantes y sobrantes de caja", "1.200", "2 %"], ["5.1.06", "Redondeos a favor del socio", "245", "0,4 %"]])
      const months = await sheetOf("gastos-mes-por-mes")
      expect(lines(months).map((row) => [row[0], ...row.slice(-4)])).toEqual([["5.1.01", "", "40.000", "", "40.000"], ["5.1.02", "", "20.000", "", "20.000"], ["5.1.06", "91", "154", "", "245"], ["5.1.07", "", "1.200", "", "1.200"]])
      const { result } = await trialBalance(parseRange(everything.desde, everything.hasta))
      expect(result.expense).toBe(61_445)
      expect([foot(await sheetOf("gastos", everything), "Importe"), foot(await sheetOf("gastos-por-cuenta", everything), "Importe"), foot(months, "Total")]).toEqual([result.expense, result.expense, result.expense])
    })
    it("cuánto ganó o perdió la junta en unas fechas, y mes a mes", async () => {
      expect(lines(await sheetOf("estado-de-resultados", everything))).toEqual([
        ["", "Ingresos", ""], ["4.1.01", "Servicio de agua", "895.000"], ["4.1.02", "Conexiones y otros servicios", "50.000"], ["4.1.03", "Recargos por mora", "4.407"], ["4.1.04", "Multas", "120.000"], ["", "Total de ingresos", "1.069.407"],
        ["", "Gastos", ""], ["5.1.01", "Energía eléctrica", "40.000"], ["5.1.02", "Sueldos y jornales", "20.000"], ["5.1.06", "Redondeos a favor del socio", "245"], ["5.1.07", "Faltantes y sobrantes de caja", "1.200"], ["", "Total de gastos", "61.445"], ["", "Resultado: ingresos menos gastos", "1.007.962"],
      ])
      const months = await sheetOf("resultados-por-mes")
      expect(lines(months)).toEqual([["Diciembre 2026", "295.000", "", "295.000", "295.000"], ["Enero 2027", "363.716", "91", "363.625", "658.625"], ["Febrero 2027", "410.691", "61.354", "349.337", "1.007.962"], ["Marzo 2027", "", "", "", "1.007.962"]])
      expect([foot(months, "Resultado"), foot(months, "Acumulado")]).toEqual([1_007_962, null])
    })
    it("el balance general cierra a cualquier fecha", async () => {
      expect(lines(await sheetOf("balance-general"))).toEqual([
        ["", "Activo", ""], ["1.1.01", "Caja", "357.500"], ["1.1.02", "Banco", "146.350"], ["1.1.03", "Cuentas por cobrar a socios", "556.150"], ["", "Total del activo", "1.060.000"],
        ["", "Pasivo", ""], ["2.1.01", "Tasa ERSSAN a depositar", "13.238"], ["2.1.03", "Saldos a favor de socios", "38.800"], ["", "Total del pasivo", "52.038"],
        ["", "Patrimonio", ""], ["", "Resultado de los años anteriores, sin pasar al patrimonio", "295.000"], ["", "Resultado de 2027 hasta ese día", "712.962"], ["", "Total del patrimonio", "1.007.962"], ["", "Total del pasivo y el patrimonio", "1.060.000"],
      ])
      for (const hasta of ["2026-12-30", "2026-12-31", "2027-01-31", "2027-02-20", "2027-03-10"]) {
        const sheet = await sheetOf("balance-general", { hasta }), totals = lines(sheet).filter((row) => /^Total del (activo|pasivo y el patrimonio)$/.test(row[1])).map((row) => row[2])
        expect(totals.length, hasta).toBe(2)
        expect(totals[0], hasta).toBe(totals[1])
      }
    })
    it("la rendición de cuentas: lo que había, lo que entró, lo que salió y lo que queda", async () => {
      const report = findReport("rendicion-de-cuentas")!, sheet = await sheetOf("rendicion-de-cuentas", everything)
      expect(report.signatures).toEqual(["Presidente/a", "Tesorero/a", "Síndico/a"])
      expect(lines(sheet)).toEqual([
        ["Lo que había al empezar", ""], ["Caja", "0"], ["Banco", "0"], ["Total al empezar", "0"], ["Lo que entró", ""], ["Cobros a los socios", "569.400"], ["Total de lo que entró", "569.400"],
        ["Lo que salió", ""], ["Energía eléctrica", "40.000"], ["Sueldos y jornales", "20.000"], ["Tasa depositada en la ERSSAN", "4.350"], ["Faltantes y sobrantes de caja", "1.200"], ["Total de lo que salió", "65.550"],
        ["Lo que queda", ""], ["Caja", "357.500"], ["Banco", "146.350"], ["Total al terminar", "503.850"],
        ["Además", ""], ["Lo que deben los socios", "556.150"], ["Lo que los socios tienen a favor", "38.800"], ["Tasa ERSSAN facturada y sin depositar", "13.238"],
      ])
      const month = lines(await sheetOf("rendicion-de-cuentas", february)), said = (name: string) => month.find((row) => row[0] === name)![1]
      expect([said("Total al empezar"), said("Total de lo que entró"), said("Total de lo que salió"), said("Total al terminar")]).toEqual(["216.300", "80.600", "65.550", "231.350"])
    })
    it("las ventas y el IVA de cada mes son los del libro de ventas", async () => {
      const sheet = await sheetOf("ventas-e-iva-por-mes")
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Mes", "Comprobantes", "Gravado, sin IVA", "IVA 10 %", "Exonerado", "Exento", "Redondeo", "Total"])
      expect(lines(sheet).map((row) => [row[0], row[1], row[7]])).toEqual([["Diciembre 2026", "7", "300.900"], ["Enero 2027", "11", "370.500"], ["Febrero 2027", "13", "415.350"]])
      const { totals } = await salesBook(parseRange(everything.desde, everything.hasta))
      expect(["Gravado, sin IVA", "IVA 10 %", "Exonerado", "Exento", "Redondeo", "Total"].map((label) => foot(sheet, label))).toEqual([totals.base, totals.vat, totals.exonerated, totals.exempt, -totals.rounding, totals.total])
    })
  })

  describe("ERSSAN", () => {
    it("la tasa de cada mes: lo cobrado, lo depositado y lo que falta", async () => {
      const sheet = await sheetOf("tasa-erssan")
      expect(lines(sheet)).toEqual([["Enero 2027", "177.500", "4.350", "4.350", ""], ["Febrero 2027", "80.600", "600", "", "600"], ["Marzo 2027", "272.500", "3.579", "", "3.579"]])
      expect(foot(sheet, "Falta depositar")).toBe((await erssanStatement("2027-03")).pending + (await erssanStatement("2027-03")).previous)
      expect(lines(await sheetOf("depositos-erssan", february))).toEqual([["Enero 2027", "08/02/2027", "Boleta 41", "admin", "4.350"]])
    })
    it("el informe mensual, con lo que el sistema sabe de los anexos XVI y XVII", async () => {
      const sheet = await sheetOf("informe-mensual-erssan"), known = lines(sheet).filter((row) => row[3])
      expect(sheet.columns.map((shown) => shown.label)).toEqual(["Ítem", "Designación", "Unidad", "Cantidad"])
      expect(known).toEqual([
        ["1", "Conexiones con micromedición", "N.º", "2"], ["2", "Conexiones directas, sin micromedición", "N.º", "2"], ["3", "Conexiones con el medidor trancado", "N.º", "1"], ["4", "Conexiones con el medidor enterrado", "N.º", "0"], ["5", "Conexiones cortadas", "N.º", "2"], ["6", "Total de conexiones", "N.º", "7"],
        ["7", "Volumen total facturado", "m³", "67"], ["8", "Volumen total micromedido", "m³", "47"],
        ["4", "Total de gastos de operaciones", "Gs.", "61.354"], ["14", "Total de ingresos de operaciones", "Gs.", "410.691"], ["15", "Ventas de agua potable", "Gs.", "257.500"], ["17", "Otros ingresos de explotación", "Gs.", "153.191"], ["18", "Valor de cuentas facturadas", "Gs.", "257.500"], ["19", "Valor de cuentas cobradas", "Gs.", "30.000"], ["20", "Valor de cuentas por cobrar (acumuladas)", "Gs.", "816.012"],
        ["", "Energía eléctrica", "Gs.", "40.000"], ["", "Sueldos y jornales", "Gs.", "20.000"], ["", "Redondeos a favor del socio", "Gs.", "154"], ["", "Faltantes y sobrantes de caja", "Gs.", "1.200"],
      ])
      const numbers = lines(sheet).filter((row) => row[0]).map((row) => Number(row[0]))
      expect(numbers).toEqual([...Array.from({ length: 26 }, (_, index) => index + 1), ...Array.from({ length: 22 }, (_, index) => index + 1)])
      expect(sheet.note).toContain("hasta el 10 de marzo")
    })
    it("cuenta cada conexión como estaba al terminar ese mes", async () => {
      const connectionsIn = async (mes: string) => { const sheet = await sheetOf("informe-mensual-erssan", { mes }); return { counts: lines(sheet).slice(1, 9).map((row) => row[3]), note: sheet.note } }
      expect((await connectionsIn("2027-01")).counts).toEqual(["2", "3", "1", "1", "1", "8", "82", "77"])
      const march = await connectionsIn("2027-03")
      expect(march.counts).toEqual(["3", "2", "0", "0", "2", "7", "12", "12"])
      expect(march.note).toContain("Faltan 2 lecturas")
    })
  })

  describe("asamblea y actividad", () => {
    it("quiénes pueden votar hoy", async () => {
      const sheet = await sheetOf("habilitados-para-votar")
      expect(lines(sheet).map((row) => [row[0], row[2], row[3], row[4]])).toEqual([
        ["Ana Benítez", "SC-0001", "30.600", "No"], ["=Escuela Básica 214", "SC-0003", "208.750", "No"], ["Luis Duarte", "SC-0002", "118.050", "No"], ["Marta Giménez", "SC-0004", "", "Sí"], ["Nilda Sosa", "SC-0008", "102.100", "No"], ["Pedro Acosta", "SC-0007", "", "Sí"], ["Sonia Ríos", "SC-0009", "", "Sí"],
      ].sort((a, b) => a[0].localeCompare(b[0], "es")))
      expect([foot(sheet, "¿Puede votar?"), sheet.note]).toEqual(["3 de 7", expect.stringContaining("tienen que estar 2")])
    })
    it("qué hizo cada usuario, y cuántas veces se hizo cada cosa", async () => {
      const people = await sheetOf("actividad-por-usuario", everything)
      expect(people.columns.map((shown) => shown.label)).toEqual(["Usuario", "Lecturas", "Cobros", "Socios y conexiones", "Períodos y correcciones", "Facturación", "Cortes y anulaciones", "Contabilidad", "Aranceles", "Usuarios y ajustes"])
      expect(lines(people)).toEqual([["admin", "12", "5", "19", "4", "9", "6", "4", "7", ""], ["operador", "", "2", "", "", "", "", "1", "", ""]])
      const kinds = await sheetOf("operaciones-por-tipo", everything)
      expect(lines(kinds)[0]).toEqual(["Socios y conexiones", "Conexión nueva", "9", "01/12/2026, 12:00"])
      expect(foot(kinds, "Veces")).toBe(50)
    })
  })
})
