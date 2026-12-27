import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { connections, documents } from "@/lib/db/schema"
import { firstSteps, listAlerts } from "@/lib/services/alerts"
import { registerDeposit } from "@/lib/services/erssan"
import { newRequestId } from "@/lib/request-id"
import { bill, pay } from "./bills"
import { admin, at, connect, open, read, setSettings, useBoard } from "./helpers"

const titles = async (role: Parameters<typeof listAlerts>[0] = "administrador") => (await listAlerts(role)).map((row) => row.title)

describe("primeros pasos", () => {
  useBoard()

  it("dicen qué falta hasta emitir las primeras facturas, y a quién le toca", async () => {
    vi.setSystemTime(at("2026-12-31"))
    await setSettings({ timbrado: "" })
    const steps = async (role: Parameters<typeof firstSteps>[0] = "administrador") => (await firstSteps(role)).map(({ title, done, href }) => [title, done, href])
    expect(await steps()).toEqual([
      ["Datos de la junta", false, "/ajustes"], ["Primer período", false, "/lecturas"], ["Planes y precios", true, "/aranceles"], ["Socios y conexiones", false, "/socios"], ["Envío a la DNIT", false, "/ajustes?seccion=sifen"], ["Primeras facturas", false, "/lecturas?paso=emitir"],
    ])
    expect((await firstSteps("administrador"))[0].detail).toBe("Falta completar: timbrado")
    // Con qué reglas van a salir, antes de emitirlas
    const rules = async () => (await firstSteps("administrador")).at(-1)!.detail
    await setSettings({ timbrado: "12345678", lateRate: 0 })
    expect(await rules()).toBe("Con las lecturas cargadas. Van exoneradas de IVA, con 2 % de tasa ERSSAN y sin mora: se cambia en Ajustes")
    await setSettings({ vatRegime: "gravada", erssanRate: 0, lateRate: 1_800 })
    expect(await rules()).toBe("Con las lecturas cargadas. Van con 10 % de IVA, sin tasa ERSSAN y con 18 % anual de mora: se cambia en Ajustes")
    await setSettings({ vatRegime: "exonerada", erssanRate: 200 })
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    expect((await steps("operador")).map(([, done, href]) => [done, href])).toEqual([[true, null], [true, "/lecturas"], [true, null], [true, "/socios"], [false, null], [false, "/lecturas?paso=emitir"]])
    await read(id, 10)
    await bill(id, "2026-12", "2026-12-31")
    expect(await steps()).toEqual([])
  })
})

describe("avisos de la campana", () => {
  useBoard()

  it("una junta recién creada dice por dónde empezar", async () => {
    await setSettings({ timbrado: "", timbradoStart: "" })
    const alerts = await listAlerts("administrador")
    expect(alerts).toEqual([
      { title: "Datos para facturar", detail: "falta completar: timbrado, inicio de vigencia del timbrado", href: "/ajustes" },
      { title: "Todavía no hay un período abierto", detail: "abrí el primer mes para cargar lecturas y facturar", href: "/lecturas" },
    ])
    expect(await titles("operador")).toEqual(["Todavía no hay un período abierto"])
  })
  it("terminado el período avisa las lecturas que faltan y después las facturas", async () => {
    vi.setSystemTime(at("2026-12-31"))
    await open("2026-12")
    const id = await connect({ name: "Ana" })
    await connect({ name: "Beto" })
    expect(await titles()).toEqual([])
    vi.setSystemTime(at("2027-01-01"))
    expect(await listAlerts("lecturista")).toEqual([{ title: "Lecturas de Diciembre 2026", detail: "faltan 2 lecturas y el período terminó el 31/12/2026", href: "/lecturas?ver=pendientes" }])
    await read(id, 10); await read(id + 1, 10)
    expect(await titles("lecturista")).toEqual([])
    expect(await listAlerts("operador")).toEqual([{ title: "Facturas de Diciembre 2026", detail: "falta emitir 2 facturas y el período terminó el 31/12/2026: hay 10 días desde la lectura, hasta el 11/01/2027", href: "/lecturas?paso=emitir" }])
    vi.setSystemTime(at("2027-01-12"))
    expect((await listAlerts("operador"))[0].detail).toMatch(/los 10 días desde la lectura terminaron el 11\/01\/2027$/)
    vi.setSystemTime(at("2027-01-01"))
    await bill(id, "2026-12", "2027-01-01"); await bill(id + 1, "2026-12", "2027-01-01")
    expect(await titles()).toEqual([])
  })
  it("una cortada a la que no se le cobra nada no deja el aviso prendido", async () => {
    vi.setSystemTime(at("2026-12-31"))
    await setSettings({ cutCharge: "nada" })
    await open("2026-12")
    const id = await connect({ name: "Ana" })
    await getDb().update(connections).set({ status: "cortada" }).where(eq(connections.id, id))
    vi.setSystemTime(at("2027-01-01"))
    expect(await titles()).toEqual([])
    await setSettings({ cutCharge: "plan" })
    // Sin lectura no hay desde cuándo contar los 10 días
    expect(await listAlerts("operador")).toMatchObject([{ title: "Facturas de Diciembre 2026", detail: "falta emitir 1 factura y el período terminó el 31/12/2026" }])
  })
  it("la tasa ERSSAN cobrada se avisa hasta depositarla, y dice si ya venció", async () => {
    vi.setSystemTime(at("2027-01-05"))
    await open("2026-12")
    const id = await connect({ name: "Ana" })
    await read(id, 10)
    await bill(id, "2026-12", "2027-01-05")
    await pay(id, 30_600, "2027-01-05")
    vi.setSystemTime(at("2027-02-02"))
    const erssan = async (role: "contador" | "operador" = "contador") => (await listAlerts(role)).filter((row) => row.title === "Tasa ERSSAN de Enero 2027")
    expect(await erssan()).toEqual([{ title: "Tasa ERSSAN de Enero 2027", detail: "falta depositar Gs. 600: vence el 09/02/2027", href: "/contabilidad?seccion=erssan&mes=2027-01" }])
    expect(await erssan("operador")).toEqual([])
    vi.setSystemTime(at("2027-02-10"))
    expect((await erssan())[0].detail).toBe("falta depositar Gs. 600: venció el 09/02/2027")
    await registerDeposit(admin, { requestId: newRequestId(), month: "2027-01", amount: 600, depositedOn: "2027-02-10", reference: "", from: "caja" })
    expect(await erssan()).toEqual([])
  })
  it("los comprobantes rechazados y los que esperan más de 72 horas", async () => {
    vi.setSystemTime(at("2027-01-05"))
    await open("2026-12")
    const id = await connect({ name: "Ana" })
    await read(id, 10)
    await bill(id, "2026-12", "2027-01-05")
    const sifen = async () => (await listAlerts("operador")).filter((row) => row.href.startsWith("/comprobantes") || row.href.includes("sifen"))
    expect(await sifen()).toEqual([])
    vi.setSystemTime(at("2027-01-09"))
    expect(await sifen()).toEqual([{ title: "Envío a la DNIT apagado", detail: "1 comprobante espera desde el 05/01/2027, 12:00: el plazo es de 72 horas", href: "/ajustes?seccion=sifen" }])
    await setSettings({ sifenSending: true })
    expect((await sifen())[0]).toMatchObject({ title: "Sin respuesta de la DNIT", href: "/comprobantes?estado=pendiente" })
    await getDb().update(documents).set({ status: "rechazado" })
    expect(await sifen()).toEqual([{ title: "Rechazados por la DNIT", detail: "1 comprobante para corregir y reenviar", href: "/comprobantes?estado=rechazado" }])
  })
})
