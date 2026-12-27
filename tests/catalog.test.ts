import { describe, expect, it } from "vitest"
import { ConfirmError } from "@/lib/errors"
import { createPlan, listCategories, listFees, listPlans, listZones, rateFor, removePlanRate, saveCategory, saveFee, saveMinimum, savePlan, savePlanRate, saveZone } from "@/lib/services/catalog"
import { terminateConnection } from "@/lib/services/customers"
import { admin, base, connect, useBoard, useMinimum } from "./helpers"

const price = { amount: 40_000, includedM3: 15, excessPrice: 3_000, minimumUse: "general" as const, minimumM3: 0, minimumAmount: 0 }

describe("planes", () => {
  useBoard()

  it("un precio nuevo rige desde su período y no toca los anteriores", async () => {
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2027-01", ...price })
    expect((await rateFor(base.meteredId, "2026-12"))?.rate).toEqual({ amount: 30_000, includedM3: 15, excessPrice: 2_500 })
    expect((await rateFor(base.meteredId, "2027-01"))?.rate).toEqual({ amount: 40_000, includedM3: 15, excessPrice: 3_000 })
    expect((await rateFor(base.meteredId, "2028-06"))?.rate.amount).toBe(40_000)
    expect(await rateFor(base.meteredId, "2025-12")).toBeNull()
  })
  it("cargarlo de nuevo para el mismo período lo corrige, y uno futuro se puede quitar", async () => {
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2027-01", ...price })
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2027-01", ...price, amount: 41_000 })
    const [plan] = (await listPlans("2026-12")).filter((row) => row.id === base.meteredId)
    expect(plan).toMatchObject({ name: "Básico", category: "Residencial", metered: true, connections: 0, rate: { amount: 30_000 } })
    expect(plan.upcoming).toMatchObject([{ fromPeriod: "2027-01", amount: 41_000 }])
    await removePlanRate(admin, plan.upcoming[0].id)
    expect((await rateFor(base.meteredId, "2027-01"))?.rate.amount).toBe(30_000)
  })
  it("el único precio de un plan no se quita: se quedaría sin facturar", async () => {
    const [plan] = (await listPlans("2025-12")).filter((row) => row.id === base.meteredId)
    await expect(removePlanRate(admin, plan.upcoming[0].id)).rejects.toThrow("único precio")
  })
  it("el nombre no se repite, tampoco cambiando las mayúsculas", async () => {
    const plan = { categoryId: base.categoryId, metered: true, active: true }
    await expect(savePlan(admin, { ...plan, name: "básico" })).rejects.toThrow("ya existe")
    const id = await savePlan(admin, { ...plan, name: "Comercial" })
    await savePlan(admin, { ...plan, id, name: "Comercial 1", active: false })
    expect((await listPlans("2026-12")).find((row) => row.id === id)).toMatchObject({ name: "Comercial 1", active: false, rate: null })
  })
})

describe("un plan nuevo", () => {
  useBoard()
  const plan = () => ({ name: "Comercial", categoryId: base.categoryId, metered: true, fromPeriod: "2026-12", ...price })

  it("nace con su precio, listo para facturar", async () => {
    const id = await createPlan(admin, plan())
    expect((await listPlans("2026-12")).find((row) => row.id === id)).toMatchObject({ name: "Comercial", metered: true, active: true, rate: { amount: 40_000, includedM3: 15, excessPrice: 3_000 }, upcoming: [] })
  })
  it("si el precio no vale, no queda un plan sin precio", async () => {
    await useMinimum("piso")
    await expect(createPlan(admin, { ...plan(), amount: 17_000 })).rejects.toThrow("mínimo")
    expect((await listPlans("2026-12")).map((row) => row.name)).toEqual(["Básico", "Sin medidor"])
  })
})

describe("consumo mínimo", () => {
  useBoard()

  it("sin cargarlo no hay; cargado, rige desde su período para los planes que usan el general", async () => {
    expect((await rateFor(base.meteredId, "2026-12"))?.minimum).toBeNull()
    await saveMinimum(admin, { fromPeriod: "2026-12", enabled: true, mode: "piso", m3: 5, amount: 18_000 })
    expect((await rateFor(base.meteredId, "2026-11"))?.minimum).toBeNull()
    expect((await rateFor(base.meteredId, "2026-12"))?.minimum).toEqual({ mode: "piso", m3: 5, amount: 18_000 })
    await saveMinimum(admin, { fromPeriod: "2027-02", enabled: false, mode: "piso", m3: 5, amount: 18_000 })
    expect((await rateFor(base.meteredId, "2027-02"))?.minimum).toBeNull()
  })
  it("un plan puede tener el suyo o no usar ninguno", async () => {
    await useMinimum("sumado")
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2026-12", ...price, minimumUse: "propio", minimumM3: 3, minimumAmount: 9_000 })
    expect((await rateFor(base.meteredId, "2026-12"))?.minimum).toEqual({ mode: "sumado", m3: 3, amount: 9_000 })
    await savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2026-12", ...price, minimumUse: "ninguno" })
    expect((await rateFor(base.meteredId, "2026-12"))?.minimum).toBeNull()
  })
  it("como piso no puede costar más ni cubrir más m³ que el plan: quien gasta menos pagaría más", async () => {
    await expect(saveMinimum(admin, { fromPeriod: "2026-12", enabled: true, mode: "piso", m3: 5, amount: 31_000 })).rejects.toThrow("Básico")
    await expect(saveMinimum(admin, { fromPeriod: "2026-12", enabled: true, mode: "piso", m3: 16, amount: 18_000 })).rejects.toThrow("Básico")
    await saveMinimum(admin, { fromPeriod: "2026-12", enabled: true, mode: "sumado", m3: 5, amount: 31_000 })
    await useMinimum("piso", "2027-01")
    await expect(savePlanRate(admin, { planId: base.meteredId, fromPeriod: "2027-01", ...price, amount: 17_000 })).rejects.toThrow("mínimo")
  })
})

describe("otros aranceles", () => {
  useBoard()
  const fee = { name: "Conexión nueva", amount: 500_000, tax: "regimen" as const, erssan: false, billing: "aparte" as const, fine: false, moment: "conexion" as const, active: true }

  it("se cargan con cualquier nombre y precio, y se corrigen", async () => {
    const id = await saveFee(admin, fee)
    await saveFee(admin, { ...fee, id, amount: 550_000 })
    expect(await listFees()).toEqual([{ ...fee, id, amount: 550_000 }])
  })
  it("una multa va siempre aparte y nunca paga tasa ERSSAN", async () => {
    await saveFee(admin, { ...fee, name: "Conexión clandestina", fine: true, billing: "mensual", erssan: true, moment: null })
    expect(await listFees()).toMatchObject([{ fine: true, billing: "aparte", erssan: false }])
  })
  it("lo que no es servicio regulado pide confirmar para entrar en la tasa ERSSAN", async () => {
    await expect(saveFee(admin, { ...fee, erssan: true })).rejects.toBeInstanceOf(ConfirmError)
    await saveFee(admin, { ...fee, erssan: true }, true)
  })
  it("cobrar el cambio de titular pide confirmar: el trámite es gratis", async () => {
    const change = { ...fee, name: "Cambio de Titular", amount: 30_000, moment: null }
    await saveFee(admin, { ...change, name: "Nota de titularidad", amount: 0 })
    const id = await saveFee(admin, { ...change, active: false })
    await expect(saveFee(admin, { ...change, id })).rejects.toThrow(/Reglamento del Usuario, art\. 5/)
    await saveFee(admin, { ...change, id }, true)
    await saveFee(admin, { ...change, id, amount: 35_000 })
    expect(await listFees()).toMatchObject([{ id, amount: 35_000 }, { amount: 0 }])
  })
  it("las zonas y las categorías también son propias de cada junta", async () => {
    const id = await saveZone(admin, { name: "Potrero" })
    await saveZone(admin, { id, name: "Potrero Alto" })
    await expect(saveZone(admin, { name: "CENTRO" })).rejects.toThrow("ya existe")
    await saveCategory(admin, { name: "Comercial" })
  })
  it("cada zona dice cuántas conexiones tiene, y cada categoría cuántos planes", async () => {
    const north = await saveZone(admin, { name: "Norte" })
    await connect({ name: "Ana" })
    await terminateConnection(admin, { connectionId: await connect({ name: "Luis" }), reason: "Se mudó" })
    expect(await listZones()).toEqual([{ id: base.zoneId, name: "Centro", connections: 1 }, { id: north, name: "Norte", connections: 0 }])
    expect(await listCategories()).toEqual([{ id: base.categoryId, name: "Residencial", plans: 2 }])
  })
})
