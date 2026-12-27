import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { connections, readings, serviceEvents } from "@/lib/db/schema"
import { NO_IDENTITY, RUC } from "@/lib/domain/identity"
import { ConfirmError } from "@/lib/errors"
import { activateConnection, addCharge, addService, changeHolder, createConnection, endService, getAccount, listConnections, memberStats, reactivateConnection, suspendConnection, terminateConnection, updateConnection, updateCustomer, voidCharge } from "@/lib/services/customers"
import { saveFee } from "@/lib/services/catalog"
import { openPeriod } from "@/lib/services/closing"
import { changeMeter, changePlan, installMeter } from "@/lib/services/meters"
import { addOpening } from "@/lib/services/openings"
import { estimateReading, removeReading, saveReading } from "@/lib/services/readings"
import { bill } from "./bills"
import { admin, base, connect, person, useBoard } from "./helpers"

/** Los datos de un socio cualquiera, para cambiarle lo que haga falta */
const someone = { name: "Ana", kind: "fisica" as const, documentType: 1, documentNumber: "1234567", procurement: "", procurementOn: "", phone: "", email: "" }
const row = async (id: number) => (await getDb().select().from(connections).where(eq(connections.id, id)))[0]

describe("alta de socios y conexiones", () => {
  useBoard()

  it("cada conexión recibe el número de cuenta que sigue", async () => {
    const first = await connect({ name: "Ana Benítez" }), second = await connect({ name: "Luis Ríos" })
    expect([(await row(first)).number, (await row(second)).number]).toEqual([1, 2])
    await connect({ name: "Ya numerado", number: 50 })
    expect((await row(await connect({ name: "Eva Paz" }))).number).toBe(51)
    await expect(connect({ name: "Repetido", number: 50 })).rejects.toThrow("0050 ya existe")
  })
  it("un documento mal escrito se rechaza, y uno repetido dice de quién es", async () => {
    await expect(connect({ name: "Ana", document: [RUC, "80012345-9"] })).rejects.toThrow("RUC")
    await expect(connect({ name: "Ana", document: [1, "12"] })).rejects.toThrow("Cédula")
    await connect({ name: "Ana Benítez", document: [1, "1.234.567"] })
    await expect(connect({ name: "Otra", document: [1, "1234567"] })).rejects.toThrow("Ana Benítez")
    await connect({ name: "Sin papeles", document: [NO_IDENTITY, ""] })
    await connect({ name: "Tampoco tiene", document: [NO_IDENTITY, ""] })
  })
  it("un socio puede tener varias conexiones", async () => {
    const first = await row(await connect({ name: "Ana Benítez" }))
    const second = await createConnection(admin, { customerId: first.customerId, zoneId: base.zoneId, planId: base.fixedId, address: "Local 2", reference: "", active: { on: "2026-12-01", billedFrom: "2026-12", meterNumber: "", initialReading: 0 } })
    expect((await row(second)).customerId).toBe(first.customerId)
  })
  it("con un plan con medidor hacen falta su número y desde cuánto marca", async () => {
    await expect(connect({ name: "Ana", meter: "" })).rejects.toThrow("número del medidor")
    const id = await connect({ name: "Ana", meter: "A-100", initialReading: 250 })
    expect(await row(id)).toMatchObject({ meterNumber: "A-100", lastReading: 250, status: "activa", billedFrom: "2026-12" })
    await expect(connect({ name: "Luis", meter: "A-100" })).rejects.toThrow("A-100 ya está")
    expect(await row(await connect({ name: "Eva", planId: base.fixedId }))).toMatchObject({ meterNumber: null, lastReading: 0 })
  })
  it("una conexión solicitada espera la instalación, y al activarla empieza a facturarse", async () => {
    const id = await connect({ name: "Ana", active: false })
    expect(await row(id)).toMatchObject({ status: "solicitada", billedFrom: null, meterNumber: null })
    await activateConnection(admin, { connectionId: id, on: "2026-12-10", billedFrom: "2027-01", meterNumber: "N-1", initialReading: 0 })
    expect(await row(id)).toMatchObject({ status: "activa", billedFrom: "2027-01", meterNumber: "N-1" })
    await expect(activateConnection(admin, { connectionId: id, on: "2026-12-10", billedFrom: "2027-01", meterNumber: "N-1", initialReading: 0 })).rejects.toThrow("solicitada")
    expect((await getAccount(id))!.events.map((event) => event.kind)).toEqual(["alta", "solicitud"])
  })
  it("con un período abierto, una conexión nueva no se factura desde uno anterior", async () => {
    await connect({ name: "Ana", billedFrom: "2026-11" })
    await openPeriod(admin, { period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" })
    await expect(connect({ name: "Luis", billedFrom: "2026-11" })).rejects.toThrow("desde Diciembre 2026")
    await connect({ name: "Luis", billedFrom: "2026-12" })
  })
  it("los datos se corrigen y queda qué había antes", async () => {
    const id = await connect({ name: "Ana Benitez" }), { customerId } = await row(id)
    await updateCustomer(admin, { ...someone, connectionId: id, customerId, name: "Ana Benítez", kind: "juridica", documentType: RUC, documentNumber: "80012345-0", phone: "0981555123" })
    await updateConnection(admin, { connectionId: id, zoneId: base.zoneId, address: "Calle 2", reference: "Portón verde" })
    expect((await getAccount(id))!).toMatchObject({ customer: { name: "Ana Benítez", ruc: "80012345", identity: null }, connection: { address: "Calle 2", reference: "Portón verde" } })
  })
  it("al cambiar de titular, la cuenta sigue siendo la misma", async () => {
    const id = await connect({ name: "Ana" })
    await changeHolder(admin, { connectionId: id, customer: { ...someone, name: "Luis Ríos", documentNumber: "2345678" } })
    expect((await getAccount(id))!.customer.name).toBe("Luis Ríos")
    expect((await row(id)).number).toBe(1)
  })
})

describe("tipo de socio", () => {
  useBoard()
  const school = { name: "Escuela Básica 214", kind: "estado" as const, document: [RUC, "80069563-1"] as [number, string] }
  const customerOf = async (id: number) => (await getAccount(id))!.customer

  it("una entidad del Estado se carga con su RUC: sin él la DNIT rechaza sus facturas", async () => {
    await expect(connect({ ...school, document: [NO_IDENTITY, ""] })).rejects.toThrow("RUC")
    expect(await customerOf(await connect(school))).toMatchObject({ kind: "estado", ruc: "80069563", procurement: "", procurementOn: null })
  })
  it("el RUC de una empresa no puede quedar como persona", async () => {
    await expect(connect({ name: "Despensa Itá", kind: "fisica", document: [RUC, "80069563-1"] })).rejects.toThrow("empresa o institución")
  })
  it("si por el nombre parece del Estado, avisa antes de guardarlo como otra cosa", async () => {
    const input = { ...school, kind: "juridica" as const }, error = await connect(input).catch((error) => error)
    expect(error).toBeInstanceOf(ConfirmError)
    expect(await getDb().$count(connections)).toBe(0)
    expect(await customerOf(await connect({ ...input, confirmed: true }))).toMatchObject({ kind: "juridica" })
  })
  it("el código de contratación va con su fecha, que no puede ser futura, y solo lo lleva el Estado", async () => {
    await expect(connect({ ...school, procurement: ["LP-23019-17", "2027-01-05"] })).rejects.toThrow("LP-23019-17-152345")
    await expect(connect({ ...school, procurement: ["CD-12001-27-152345", ""] })).rejects.toThrow("fecha del código")
    await expect(connect({ ...school, procurement: ["CD-12001-27-152345", "2027-03-02"] })).rejects.toThrow("futura")
    const id = await connect({ ...school, procurement: ["cd 12001 27 152345", "2027-01-05"] }), { id: customerId } = await customerOf(id)
    expect(await customerOf(id)).toMatchObject({ procurement: "CD-12001-27-152345", procurementOn: "2027-01-05" })
    await updateCustomer(admin, { ...someone, connectionId: id, customerId, name: "Colegio San José", kind: "juridica", documentType: RUC, documentNumber: "80069563-1", procurement: "CD-12001-27-152345", procurementOn: "2027-01-05" })
    expect(await customerOf(id)).toMatchObject({ kind: "juridica", procurement: "", procurementOn: null })
  })
  it("al editar o cambiar de titular, las advertencias salen juntas", async () => {
    const id = await connect({ name: "Ana", document: [1, "7654321"] }), { id: customerId } = await customerOf(id), town = { ...someone, name: "Municipalidad de Itá", kind: "juridica" as const, documentType: RUC, documentNumber: "80069563-1" }
    await expect(updateCustomer(admin, { ...town, connectionId: id, customerId })).rejects.toThrow("entidad del Estado")
    await addOpening(admin, { connectionId: id, kind: "deuda", amount: 10_000, erssan: 0, dueOn: "2027-01-10" }, true)
    const error = await changeHolder(admin, { connectionId: id, customer: town }).catch((error) => error)
    expect(error).toBeInstanceOf(ConfirmError)
    expect(error.message).toMatch(/entidad del Estado[^]*debe Gs\. 10\.000/)
    await changeHolder(admin, { connectionId: id, customer: town }, true)
    expect(await customerOf(id)).toMatchObject({ name: "Municipalidad de Itá" })
  })
})

describe("búsqueda en el padrón", () => {
  useBoard()
  it("encuentra por nombre sin acentos, cédula, cuenta o medidor", async () => {
    const ana = await connect({ name: "Ana Benítez", document: [1, "1234567"], meter: "A-100" })
    await connect({ name: "Luis Ríos", meter: "B-200" })
    for (const text of ["benitez ana", "1.234.567", "SC-0001", "a-100"]) expect((await listConnections({ text })).rows.map((found) => found.id), text).toEqual([ana])
    expect((await listConnections({})).rows).toHaveLength(2)
    expect((await listConnections({ status: "cortada" })).rows).toHaveLength(0)
  })
  it("cuenta las activas, con medidor, en mora y cortadas", async () => {
    const ana = await connect({ name: "Ana" }), luis = await connect({ name: "Luis", planId: base.fixedId }), eva = await connect({ name: "Eva" })
    await connect({ name: "Todavía sin agua", active: false })
    // Con dos vencidas sigue siendo una sola en mora; lo que no venció no cuenta
    for (const dueOn of ["2027-01-10", "2027-02-10"]) await addOpening(admin, { connectionId: ana, kind: "deuda", amount: 10_000, erssan: 0, dueOn }, true)
    await addOpening(admin, { connectionId: luis, kind: "deuda", amount: 10_000, erssan: 0, dueOn: "2027-03-10" }, true)
    await getDb().update(connections).set({ status: "cortada" }).where(eq(connections.id, eva))
    expect(await memberStats()).toEqual({ active: 2, metered: 2, overdue: 1, cut: 1, requested: 1 })
  })
})

describe("estado del servicio", () => {
  useBoard()
  it("suspender, reactivar y dar de baja queda en la historia de la conexión", async () => {
    const id = await connect({ name: "Ana" })
    await suspendConnection(admin, { connectionId: id, reason: "Viaja por seis meses" })
    expect((await row(id)).status).toBe("suspendida")
    await expect(suspendConnection(admin, { connectionId: id, reason: "Otra vez" })).rejects.toThrow("activa")
    await reactivateConnection(admin, { connectionId: id, reason: "Volvió de viaje" })
    await terminateConnection(admin, { connectionId: id, reason: "Vendió la casa" })
    expect((await row(id))).toMatchObject({ status: "baja" })
    expect((await getAccount(id))!.events.map((event) => event.kind)).toEqual(["baja", "reactivacion", "suspension", "alta"])
  })
  it("para suspenderla hay que estar al día, sin contar lo que no se puede pagar en efectivo", async () => {
    const [ana, luis] = [await connect({ name: "Ana" }), await connect({ name: "Luis" })], debt = { kind: "deuda" as const, erssan: 0, dueOn: "2027-01-10" }
    await addOpening(admin, { ...debt, connectionId: ana, amount: 50 }, true)
    await addOpening(admin, { ...debt, connectionId: luis, amount: 49 }, true)
    await expect(suspendConnection(admin, { connectionId: ana, reason: "Viaja" })).rejects.toThrow("al día: debe Gs. 50")
    await suspendConnection(admin, { connectionId: luis, reason: "Viaja" })
    expect((await row(luis)).status).toBe("suspendida")
  })
})

describe("cargos y servicios mensuales", () => {
  useBoard()
  const fee = { name: "Cambio de llave", amount: 45_000, tax: "regimen" as const, erssan: false, billing: "mensual" as const, fine: false, moment: null, active: true }
  it("un cargo espera la próxima factura y se puede quitar", async () => {
    const id = await connect({ name: "Ana" }), feeId = await saveFee(admin, fee)
    const chargeId = await addCharge(admin, { connectionId: id, feeId, quantity: 2, unitPrice: 45_000, note: "" })
    expect((await getAccount(id))!.charges).toMatchObject([{ id: chargeId, fee: "Cambio de llave", quantity: 2, unitPrice: 45_000 }])
    await voidCharge(admin, chargeId)
    expect((await getAccount(id))!.charges).toEqual([])
    await expect(voidCharge(admin, chargeId)).rejects.toThrow("ya no está")
  })
  it("sin importe, un cargo lleva el precio del arancel; si no tiene uno, hay que escribirlo", async () => {
    const id = await connect({ name: "Ana" }), feeId = await saveFee(admin, fee), priceless = await saveFee(admin, { ...fee, name: "Materiales", amount: 0 })
    await addCharge(admin, { connectionId: id, feeId, quantity: 1, unitPrice: null, note: "" })
    expect((await getAccount(id))!.charges).toMatchObject([{ fee: "Cambio de llave", unitPrice: 45_000 }])
    await expect(addCharge(admin, { connectionId: id, feeId: priceless, quantity: 1, unitPrice: null, note: "" })).rejects.toThrow("Escribí el importe")
  })
  it("una multa no se agrega a la factura mensual", async () => {
    const id = await connect({ name: "Ana" }), feeId = await saveFee(admin, { ...fee, name: "Multa", fine: true })
    await expect(addCharge(admin, { connectionId: id, feeId, quantity: 1, unitPrice: 45_000, note: "" })).rejects.toThrow("multa")
    await expect(addService(admin, { connectionId: id, feeId, fromPeriod: "2026-12", untilPeriod: null })).rejects.toThrow("multa")
  })
  it("un servicio fijo se cobra todos los meses hasta que se termina", async () => {
    const id = await connect({ name: "Ana" }), feeId = await saveFee(admin, { ...fee, name: "Alcantarillado" })
    const serviceId = await addService(admin, { connectionId: id, feeId, fromPeriod: "2026-12", untilPeriod: null })
    expect((await getAccount(id))!.services).toMatchObject([{ id: serviceId, fee: "Alcantarillado", amount: 45_000, untilPeriod: null }])
    await endService(admin, { serviceId, untilPeriod: "2027-01" })
    expect((await getAccount(id))!.services).toMatchObject([{ untilPeriod: "2027-01" }])
  })
})

describe("medidores", () => {
  useBoard()
  const december = { period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" }
  const correct = (connectionId: number, meter: { meterNumber: string; lastReading?: number }) => updateConnection(admin, { connectionId, zoneId: base.zoneId, address: "Calle 1", reference: "", ...meter })

  it("lo que marcó el medidor viejo se suma a lo que marque el nuevo", async () => {
    const id = await connect({ name: "Ana", meter: "A-1", initialReading: 100 })
    await openPeriod(admin, december)
    await expect(changeMeter(admin, { connectionId: id, changedOn: "2026-12-15", finalReading: 90, newMeter: "A-2", initialReading: 0, cause: "averia", reason: "Empañado" })).rejects.toThrow("100")
    await changeMeter(admin, { connectionId: id, changedOn: "2026-12-15", finalReading: 108, newMeter: "A-2", initialReading: 3, cause: "averia", reason: "Empañado" })
    expect(await row(id)).toMatchObject({ meterNumber: "A-2", lastReading: 3, pendingM3: 8 })
    await saveReading(admin, { connectionId: id, current: 7 })
    expect(await getDb().select().from(readings)).toMatchObject([{ previous: 3, current: 7, carried: 8, m3: 12 }])
    expect((await getAccount(id))!.meterChanges).toMatchObject([{ oldMeter: "A-1", finalReading: 108, newMeter: "A-2" }])
  })
  it("un medidor que dio la vuelta se carga como un cambio por él mismo", async () => {
    const id = await connect({ name: "Ana", meter: "A-1", initialReading: 9_990 })
    await openPeriod(admin, december)
    await expect(saveReading(admin, { connectionId: id, current: 12 })).rejects.toThrow("cambio de medidor")
    await changeMeter(admin, { connectionId: id, changedOn: "2026-12-31", finalReading: 9_999, newMeter: "A-1", initialReading: 0, cause: "vuelta", reason: "Dio la vuelta" })
    await saveReading(admin, { connectionId: id, current: 12 })
    expect(await getDb().select().from(readings)).toMatchObject([{ m3: 21 }])
  })
  it("un número o una lectura inicial mal cargados se corrigen, y queda dicho", async () => {
    await connect({ name: "Luis", meter: "A-2" })
    const id = await connect({ name: "Ana", meter: "A-1", initialReading: 1_200 })
    await openPeriod(admin, december)
    await expect(correct(id, { meterNumber: "A-2", lastReading: 1_120 })).rejects.toThrow("A-2")
    await correct(id, { meterNumber: "A-10", lastReading: 1_120 })
    expect(await row(id)).toMatchObject({ meterNumber: "A-10", lastReading: 1_120, lastReadOn: "2026-12-01", pendingM3: 0 })
    const { events, meterChanges } = (await getAccount(id))!
    expect(events[0]).toMatchObject({ kind: "medidor", note: "Corrección: medidor A-10 en lugar de A-1; última lectura 1.120 m³ en lugar de 1.200 m³" })
    expect(meterChanges).toEqual([])
    await saveReading(admin, { connectionId: id, current: 1_130 })
    expect(await getDb().select().from(readings)).toMatchObject([{ previous: 1_120, m3: 10, meterNumber: "A-10" }])
  })
  it("con el mes ya leído se corrige el número; la lectura anterior, recién después de borrar la nueva", async () => {
    const id = await connect({ name: "Ana", meter: "A-1" })
    await openPeriod(admin, december)
    await saveReading(admin, { connectionId: id, current: 103 })
    await expect(correct(id, { meterNumber: "A-1", lastReading: 100 })).rejects.toThrow("borrala")
    await correct(id, { meterNumber: "A-10" })
    expect(await getDb().select().from(readings)).toMatchObject([{ meterNumber: "A-10", m3: 103 }])
    await removeReading(admin, id)
    await correct(id, { meterNumber: "A-10", lastReading: 100 })
    await saveReading(admin, { connectionId: id, current: 103 })
    expect(await getDb().select().from(readings)).toMatchObject([{ previous: 100, m3: 3 }])
    // Lo que ya salió en una factura queda como se imprimió
    await bill(id, "2026-12", "2027-01-10")
    await correct(id, { meterNumber: "A-100", lastReading: 103 })
    expect(await getDb().select().from(readings)).toMatchObject([{ meterNumber: "A-10" }])
    expect(await row(id)).toMatchObject({ meterNumber: "A-100", lastReading: 103 })
  })
  it("sin medidor no hay qué corregir", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await expect(correct(id, { meterNumber: "A-1" })).rejects.toThrow("no tiene un medidor")
  })
  it("si estaba averiado y no se puede leer, lo que se había estimado queda firme", async () => {
    const id = await connect({ name: "Ana", meter: "A-1" })
    await openPeriod(admin, december)
    await estimateReading(admin, { connectionId: id, reason: "sin acceso", m3: 12 })
    await changeMeter(admin, { connectionId: id, changedOn: "2027-01-05", finalReading: null, newMeter: "A-2", initialReading: 0, cause: "averia", reason: "No gira" })
    expect(await getDb().select().from(readings)).toMatchObject([{ m3: 12, settled: true }])
    expect(await row(id)).toMatchObject({ lastReading: 0, pendingM3: 0 })
  })
  it("quien pasa a tener medidor conserva su plan anterior para comparar", async () => {
    const id = await connect({ name: "Ana", planId: base.fixedId })
    await openPeriod(admin, december)
    await installMeter(admin, { connectionId: id, planId: base.meteredId, meterNumber: "A-9", initialReading: 0, installedOn: "2026-12-05" })
    expect(await row(id)).toMatchObject({ planId: base.meteredId, previousPlanId: base.fixedId, meteredSince: "2026-12", meterNumber: "A-9" })
  })
  it("el plan se cambia por otro del mismo tipo; dejar de medir pide confirmar", async () => {
    const metered = await connect({ name: "Ana", meter: "A-1" }), fixed = await connect({ name: "Luis", planId: base.fixedId })
    await expect(changePlan(admin, { connectionId: fixed, planId: base.meteredId })).rejects.toThrow("Instalá el medidor")
    await expect(changePlan(admin, { connectionId: metered, planId: base.fixedId })).rejects.toBeInstanceOf(ConfirmError)
    await changePlan(admin, { connectionId: metered, planId: base.fixedId }, true)
    expect(await row(metered)).toMatchObject({ planId: base.fixedId, meterNumber: null, previousPlanId: null })
    expect(await getDb().$count(serviceEvents, eq(serviceEvents.kind, "plan"))).toBe(1)
  })
})

describe("permisos de la persona", () => {
  useBoard()
  it("la historia guarda quién hizo cada cosa", async () => {
    const other = await person("eva", "operador")
    const id = await connect({ name: "Ana", by: other })
    expect((await getAccount(id))!.events[0]).toMatchObject({ kind: "alta", user: "eva" })
  })
})
