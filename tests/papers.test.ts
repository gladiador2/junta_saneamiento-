import { eq } from "drizzle-orm"
import { beforeEach, describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { connections } from "@/lib/db/schema"
import { BLANK, CONTRACT, contractBlocks, waterPlace } from "@/lib/domain/contract"
import { NO_IDENTITY } from "@/lib/domain/identity"
import { saveFee } from "@/lib/services/catalog"
import { addCharge, changeHolder, getAccount, suspendConnection, terminateConnection } from "@/lib/services/customers"
import { changeMeter } from "@/lib/services/meters"
import { clearanceOf, contractValues, getContract, owedOn, rollOf, saveContract, signContract } from "@/lib/services/papers"
import { getSettings, updateSettings } from "@/lib/services/settings"
import { bill, pay, separate, useFine } from "./bills"
import { admin, base, connect, open, operator, read, setSettings, useBoard } from "./helpers"

useBoard()
beforeEach(() => setSettings({ lateRate: 0 }))

const account = async (connectionId: number) => (await getAccount(connectionId))!
const fee = { tax: "regimen" as const, billing: "mensual" as const, erssan: false, fine: false, active: true }

describe("el contrato de la junta", () => {
  it("viene con el original, se puede cambiar por uno propio y se puede volver atrás", async () => {
    expect(await getContract()).toEqual({ text: CONTRACT, own: false })
    await saveContract(admin, "  Entre {{junta}} y {{socio}}.\r\nNada más.  ")
    expect(await getContract()).toEqual({ text: "Entre {{junta}} y {{socio}}.\nNada más.", own: true })
    await saveContract(admin, CONTRACT.replaceAll("\n", "\r\n"))
    expect(await getContract()).toEqual({ text: CONTRACT, own: false })
    await saveContract(admin, "Otro, para {{socio}}")
    await saveContract(admin, "")
    expect((await getContract()).own).toBe(false)
  })
  it("no guarda un texto que después no se pueda llenar", async () => {
    await expect(saveContract(admin, "Hola {{apodo}}")).rejects.toThrow("apodo")
    expect((await getContract()).own).toBe(false)
  })
  it("se llena con los datos del socio y con las reglas y los aranceles de hoy", async () => {
    await saveFee(admin, { ...fee, name: "Desconexión", amount: 50_000, erssan: true, moment: "corte" }, true)
    await saveFee(admin, { ...fee, name: "Reconexión", amount: 80_000, moment: "reconexion" })
    await saveFee(admin, { ...fee, name: "Medidor", amount: 250_000, billing: "aparte", moment: "medidor" })
    await useFine()
    await setSettings({ lateRate: 1_800, lateGraceDays: 5, claims: "Tel. 021 555 123.", paymentPlaces: "Oficina, de 7 a 13 h", erssanContact: "Tel. 021 000 000", waterPoint: "el tanque de la compañía" })
    const connectionId = await connect({ name: "Ana Benítez", document: [1, "1234567"], meter: "M-77" })
    expect(await contractValues(await account(connectionId))).toEqual({
      junta: "JUNTA DE SANEAMIENTO SAN CARLOS", ruc_junta: "80012345-0", direccion_junta: "Ruta 1 km 20, LAMBARE", ciudad: "LAMBARE",
      socio: "Ana Benítez", documento: "Cédula 1234567", cuenta: "SC-0001", direccion: "Calle 1", zona: "Centro", categoria: "Residencial", plan: "Básico", medidor: "M-77",
      dias_pago: "15 días", facturas_corte: "3 facturas vencidas", dias_aviso: "15 días", tasa_erssan: "2 %", mora: "18 % anual por los días de atraso, después de 5 días de gracia", multa: "Gs. 5.000",
      costo_corte: "Gs. 51.000", costo_reconexion: "Gs. 80.000", medidor_destruido: "Gs. 250.000", cargo_corte: "se factura el consumo mínimo",
      retiro_agua: "el tanque de la compañía", lugar_pago: "Oficina, de 7 a 13 h", reclamos: "Tel. 021 555 123", erssan: "Tel. 021 000 000", fecha: "1 de marzo de 2027",
    })
  })
  it("si se cobra más de un arancel, los nombra", async () => {
    await saveFee(admin, { ...fee, name: "Medidor", amount: 250_000, billing: "aparte", moment: "medidor" })
    await saveFee(admin, { ...fee, name: "Mano de obra", amount: 60_000, billing: "aparte", moment: "medidor" })
    expect((await contractValues(null)).medidor_destruido).toBe("Mano de obra: Gs. 60.000 · Medidor: Gs. 250.000")
  })
  it("lo que no se cobra también lo dice, y al medidor destruido le corresponde lo que cueste reponerlo", async () => {
    await setSettings({ cutCharge: "nada", erssanRate: 0 })
    expect(await contractValues(null)).toMatchObject({ mora: "hoy no se cobra", multa: "hoy no se cobra", costo_corte: "sin costo", costo_reconexion: "sin costo", medidor_destruido: "lo que cueste reponerlo", cargo_corte: "no se factura nada", tasa_erssan: "0 %" })
  })
  it("en blanco deja un renglón para cada dato del socio", async () => {
    const values = await contractValues(null), text = JSON.stringify(contractBlocks(CONTRACT, values))
    expect(values).toMatchObject({ junta: "JUNTA DE SANEAMIENTO SAN CARLOS", documento: `C.I. o RUC N.º ${BLANK}` })
    for (const field of ["socio", "cuenta", "direccion", "zona", "categoria", "plan", "medidor", "fecha"] as const) expect(values[field], field).toBeUndefined()
    expect(text).toContain(`Cuenta: ${BLANK}`)
  })
  it("un socio sin documento, sin medidor o de un plan fijo no rompe el papel", async () => {
    const values = await contractValues(await account(await connect({ name: "Rosa Ayala", document: [NO_IDENTITY, ""], planId: base.fixedId })))
    expect(values).toMatchObject({ documento: `C.I. o RUC N.º ${BLANK}`, medidor: "sin medidor, con cuota fija", plan: "Sin medidor" })
  })
})

describe("la firma del contrato", () => {
  const signed = async (connectionId: number) => (await account(connectionId)).connection.contractOn

  it("se anota el día, se corrige y se puede quitar", async () => {
    const connectionId = await connect({ name: "Ana Benítez" })
    expect(await signed(connectionId)).toBeNull()
    await expect(signContract(operator, { connectionId, signedOn: "2027-03-02" })).rejects.toThrow("futura")
    await signContract(operator, { connectionId, signedOn: "2027-02-10" })
    expect(await signed(connectionId)).toBe("2027-02-10")
    await signContract(operator, { connectionId, signedOn: null })
    expect(await signed(connectionId)).toBeNull()
  })
  it("con otro titular hace falta otro contrato (Reglamento del Usuario, art. 5)", async () => {
    const connectionId = await connect({ name: "Ana Benítez" }), other = await connect({ name: "Luis Ayala" })
    await signContract(admin, { connectionId, signedOn: "2027-02-10" })
    await changeHolder(admin, { connectionId, customerId: (await account(other)).customer.id })
    expect(await signed(connectionId)).toBeNull()
  })
})

describe("el agua garantizada", () => {
  it("se retira de la oficina, o de donde diga la junta", async () => {
    expect(waterPlace(await getSettings())).toBe("la oficina de la junta, en Ruta 1 km 20")
    await updateSettings(admin, { waterPoint: "la canilla del tanque, de 6 a 18 h" })
    expect(waterPlace(await getSettings())).toBe("la canilla del tanque, de 6 a 18 h")
    await setSettings({ waterPoint: " El tanque. " })
    expect(waterPlace(await getSettings())).toBe("El tanque")
    await setSettings({ waterPoint: "", address: "" })
    expect(waterPlace(await getSettings())).toBe("la oficina de la junta")
  })
})

describe("el padrón para una asamblea", () => {
  it("cuenta una sola vez a quien tiene varias conexiones, y no habilita a quien tiene algo vencido en cualquiera de ellas", async () => {
    const first = await connect({ name: "Ana Benítez", document: [1, "1234567"], planId: base.fixedId }), { customer } = await account(first)
    const second = await connect({ name: "Paso Previo", planId: base.fixedId })
    await changeHolder(admin, { connectionId: second, customerId: customer.id })
    const luis = await connect({ name: "Luis Ayala", document: [0, "80012345-0"], planId: base.fixedId })
    expect(await rollOf("2027-03-01")).toMatchObject([
      { name: "Ana Benítez", document: "Cédula 1234567", accounts: [1, 2], overdue: 0, enabled: true },
      { name: "Luis Ayala", document: "RUC 80012345-0", kind: "juridica", accounts: [3], overdue: 0, enabled: true },
    ])
    await separate(second, { amount: 50_000, dueOn: "2027-03-31" })
    // Lo que todavía no venció no le quita el voto
    expect((await rollOf("2027-03-31")).map((row) => row.enabled)).toEqual([true, true])
    expect(await rollOf("2027-04-01")).toMatchObject([{ name: "Ana Benítez", overdue: 50_000, enabled: false }, { enabled: true }])
    expect(luis).toBeGreaterThan(0)
  })
  it("no están quienes pidieron la conexión y todavía no la tienen, ni los que se fueron; sí el que la tiene suspendida", async () => {
    await connect({ name: "Pide Conexión", active: false })
    const gone = await connect({ name: "Se Mudó" }), away = await connect({ name: "Está De Viaje" })
    await terminateConnection(admin, { connectionId: gone, reason: "Se mudó" })
    await suspendConnection(admin, { connectionId: away, reason: "Viaja tres meses" })
    expect((await rollOf()).map((row) => [row.name, row.enabled])).toEqual([["Está De Viaje", true]])
  })
  it("lo que debe por una cuenta que dio de baja también cuenta", async () => {
    const old = await connect({ name: "Ana Benítez", planId: base.fixedId }), current = await connect({ name: "Provisorio", planId: base.fixedId })
    await changeHolder(admin, { connectionId: current, customerId: (await account(old)).customer.id })
    await separate(old, { amount: 50_000, dueOn: "2027-03-31" })
    await terminateConnection(admin, { connectionId: old, reason: "Vendió" }, true)
    expect(await rollOf("2027-04-20")).toMatchObject([{ name: "Ana Benítez", accounts: [2], overdue: 50_000, enabled: false }])
  })
})

describe("la constancia de no adeudar", () => {
  it("se niega mientras deba algo, aunque no haya vencido", async () => {
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    expect(await clearanceOf(connectionId)).toEqual({ cleared: true, owed: 0, last: null, unbilled: [] })
    await open("2026-12")
    await bill(connectionId, "2026-12", "2026-12-31", "2027-03-20")
    expect(await clearanceOf(connectionId)).toMatchObject({ cleared: false, owed: 35_700 })
    await pay(connectionId, 35_700, "2027-03-01")
    expect(await clearanceOf(connectionId)).toMatchObject({ cleared: true, owed: 0, last: { number: "001-001-0000001", period: "2026-12", issuedOn: "2026-12-31" } })
  })
  it("dice lo que ya se sabe que va a venir en otra factura", async () => {
    await setSettings({ lateRate: 1_800 })
    const connectionId = await connect({ name: "Ana Benítez", meter: "M-1" })
    await open("2026-12")
    await read(connectionId, 10)
    await bill(connectionId, "2026-12", "2026-12-31", "2027-01-15")
    await pay(connectionId, 30_600, "2027-02-14")
    const feeId = await saveFee(admin, { ...fee, name: "Medidor", amount: 250_000, billing: "aparte", moment: "medidor" })
    await addCharge(admin, { connectionId, feeId, quantity: 1, unitPrice: 20_000, note: "Llave de paso" })
    await changeMeter(admin, { connectionId, changedOn: "2027-02-20", finalReading: 12, newMeter: "M-2", initialReading: 0, cause: "destruido", reason: "Lo rompió", damage: { lines: [{ feeId, amount: 250_000 }], dueOn: null } })
    expect(await clearanceOf(connectionId)).toMatchObject({ cleared: true, unbilled: [{ name: "Medidor: Llave de paso", amount: 20_000 }, { name: "Medidor destruido", amount: 250_000 }, { name: "Interés por pago fuera de término", amount: 453 }] })
  })
})

describe("lo que debe una cuenta, para su estado de cuenta", () => {
  it("cada deuda con el interés que lleva hasta ese día", async () => {
    await setSettings({ lateRate: 1_800 })
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    await separate(connectionId, { amount: 100_000, dueOn: "2027-03-31" })
    expect(await owedOn(connectionId, "2027-03-31")).toMatchObject([{ owed: 100_000, late: 0, overdue: false }])
    // 100.000 × 18 % × 30 días / 365
    expect(await owedOn(connectionId, "2027-04-30")).toMatchObject([{ owed: 100_000, late: 1_479, overdue: true, dueOn: "2027-03-31" }])
  })
})

it("una conexión que no existe no tiene papeles", async () => {
  await expect(signContract(admin, { connectionId: 999, signedOn: "2027-02-10" })).rejects.toThrow("no existe")
  await getDb().update(connections).set({ status: "baja" }).where(eq(connections.id, await connect({ name: "Ana Benítez" })))
  expect(await rollOf()).toEqual([])
})
