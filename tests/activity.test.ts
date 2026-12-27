import { describe, expect, it, vi } from "vitest"
import { recentActivity } from "@/lib/services/activity"
import { saveAccount } from "@/lib/services/bookkeeping"
import { voidPayment } from "@/lib/services/payments"
import { updateSettings } from "@/lib/services/settings"
import { bill, pay } from "./bills"
import { admin, at, base, connect, open, useBoard } from "./helpers"

describe("actividad reciente", () => {
  useBoard()

  it("junta las operaciones y los cobros, de lo último a lo primero", async () => {
    vi.setSystemTime(at("2027-01-02"))
    const ana = await connect({ name: "Ana", planId: base.fixedId })
    vi.setSystemTime(at("2027-01-03"))
    await open("2026-12")
    vi.setSystemTime(at("2027-01-04"))
    await bill(ana, "2026-12", "2027-01-04")
    vi.setSystemTime(at("2027-01-05"))
    const paid = await pay(ana, 5_000, "2027-01-05")
    vi.setSystemTime(at("2027-01-06"))
    const last = await pay(ana, 7_000, "2027-01-06")
    const shown = async (role: "operador" | "administrador", size?: number) => (await recentActivity(role, size)).map(({ group, title }) => [group, title])
    expect(await shown("operador")).toEqual([
      ["cobros", "Cobro de Gs. 7.000"], ["cobros", "Cobro de Gs. 5.000"], ["facturacion", "Facturas emitidas · Diciembre 2026"], ["lecturas", "Período abierto · Diciembre 2026"], ["socios", "Conexión nueva · Cuenta 0001 · Ana"],
    ])
    expect((await recentActivity("operador"))[0]).toMatchObject({ detail: "Ana · recibo 2", href: `/cobros/${last}` })
    // Un cobro anulado se cuenta una sola vez, y lo de usuarios y ajustes es solo para quien administra
    vi.setSystemTime(at("2027-01-07"))
    await voidPayment(admin, { paymentId: paid, reason: "Duplicado" })
    await updateSettings(admin, { phone: "021 555 000" })
    expect(await shown("operador", 3)).toEqual([["cobros", "Cobro anulado · Cuenta 0001 · Ana"], ["cobros", "Cobro de Gs. 7.000"], ["facturacion", "Facturas emitidas · Diciembre 2026"]])
    expect((await shown("administrador", 2))[0]).toEqual(["acceso", "Datos y reglas de la junta · Junta"])
  })

  it("lo de Contabilidad lo ven solo quienes entran ahí, y por más que sea mucho no tapa lo demás", async () => {
    vi.setSystemTime(at("2027-01-02"))
    await connect({ name: "Ana", planId: base.fixedId })
    vi.setSystemTime(at("2027-01-03"))
    for (let n = 10; n < 62; n++) await saveAccount(admin, { code: `5.1.${n}`, name: `Gasto ${n}`, kind: "gasto", active: true })
    expect((await recentActivity("operador")).map(({ title }) => title)).toEqual(["Conexión nueva · Cuenta 0001 · Ana"])
    expect((await recentActivity("contador", 1)).map(({ group, title }) => [group, title])).toEqual([["contabilidad", "Cuenta contable nueva · 5.1.61 Gasto 61"]])
  })
})
