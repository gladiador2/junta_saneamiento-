import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { connections, documents, periods, readings } from "@/lib/db/schema"
import { ConfirmError } from "@/lib/errors"
import { changeMeter } from "@/lib/services/meters"
import { openPeriod, undoPeriod, updatePeriodDays } from "@/lib/services/closing"
import { currentPeriod } from "@/lib/services/periods"
import { estimateMissing, estimateReading, listReadings, readingProgress, removeReading, saveReading } from "@/lib/services/readings"
import { admin, base, connect, open, setSettings, useBoard } from "./helpers"

const stored = async (connectionId: number, period: string) => (await getDb().select().from(readings).where(eq(readings.connectionId, connectionId))).find((row) => row.period === period)
const lastReading = async (id: number) => (await getDb().select().from(connections).where(eq(connections.id, id)))[0].lastReading
/** Un comprobante cualquiera, para lo que solo necesita que exista */
async function anyDocument(connectionId: number, values: Partial<typeof documents.$inferInsert> = {}) {
  const [{ customerId }] = await getDb().select().from(connections).where(eq(connections.id, connectionId))
  const [document] = await getDb().insert(documents).values({
    documentType: 5, purpose: "nota", connectionId, customerId, timbrado: "1", establishment: "001", point: "001", number: 1, cdc: "1", securityCode: "1", issuedAt: new Date(), customerName: "Ana", total: 1, vat: 0, taxed: 0, exonerated: 1, exempt: 0, erssanBase: 0, erssan: 0,
    detail: { account: "", address: "", zone: "", rules: { regime: "exonerada", pricesIncludeVat: true, erssanRate: 0, erssanTax: "exento" } }, ...values,
  }).returning()
  return document.id
}
/** Una conexión con tantos períodos leídos, desde agosto de 2026 */
async function history(...consumption: number[]) {
  const id = await connect({ name: "Ana", billedFrom: "2026-08" })
  let reading = 0
  for (const [at, m3] of consumption.entries()) {
    await open(`2026-${String(8 + at).padStart(2, "0")}`)
    await saveReading(admin, { connectionId: id, current: (reading += m3), confirmed: true })
  }
  return { id, reading }
}

describe("períodos", () => {
  useBoard()

  it("abrir uno cierra el anterior, y se abren en orden", async () => {
    await open("2026-11")
    await expect(openPeriod(admin, { period: "2027-01", startsOn: "2027-01-01", endsOn: "2027-01-31" })).rejects.toThrow("Diciembre 2026")
    await open("2026-12")
    expect(await currentPeriod()).toMatchObject({ period: "2026-12", endsOn: "2026-12-31" })
    expect(await getDb().$count(periods)).toBe(2)
  })
  it("los días no se pisan con los del período anterior", async () => {
    await expect(openPeriod(admin, { period: "2026-11", startsOn: "2026-12-01", endsOn: "2026-12-31" })).rejects.toThrow("ninguno de Noviembre 2026")
    await openPeriod(admin, { period: "2026-11", startsOn: "2026-10-21", endsOn: "2026-11-20" })
    await expect(updatePeriodDays(admin, { startsOn: "2026-10-01", endsOn: "2026-10-31" })).rejects.toThrow("ninguno de Noviembre 2026")
    await expect(openPeriod(admin, { period: "2026-12", startsOn: "2026-11-20", endsOn: "2026-12-20" })).rejects.toThrow("20/11/2026")
    await expect(openPeriod(admin, { period: "2026-12", startsOn: "2026-12-20", endsOn: "2026-11-21" })).rejects.toThrow("terminar")
    await updatePeriodDays(admin, { startsOn: "2026-10-20", endsOn: "2026-11-19" })
    expect(await currentPeriod()).toMatchObject({ startsOn: "2026-10-20", endsOn: "2026-11-19" })
  })
  it("un período tiene de 28 a 32 días: con otra cantidad pide confirmar (Reglamento de Calidad, art. 70)", async () => {
    const long = { period: "2026-11", startsOn: "2026-10-20", endsOn: "2026-11-30" }
    await expect(openPeriod(admin, long)).rejects.toThrow(/42 días.*art\. 70/)
    await openPeriod(admin, long, true)
    for (const [startsOn, endsOn, days] of [["2026-11-01", "2026-11-27", 27], ["2026-10-29", "2026-11-30", 33]] as const) await expect(updatePeriodDays(admin, { startsOn, endsOn })).rejects.toThrow(`${days} días`)
    await updatePeriodDays(admin, { startsOn: "2026-10-30", endsOn: "2026-11-30" })
    await updatePeriodDays(admin, { startsOn: "2026-11-01", endsOn: "2026-11-28" })
    await updatePeriodDays(admin, { startsOn: "2026-11-01", endsOn: "2026-11-27" }, true)
    expect(await currentPeriod()).toMatchObject({ endsOn: "2026-11-27" })
  })
  it("con conexiones sin facturar pide confirmar, y si se abrió por error se deshace", async () => {
    await connect({ name: "Ana", planId: base.fixedId, billedFrom: "2026-11" })
    await open("2026-11")
    await expect(openPeriod(admin, { period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" })).rejects.toThrow(/1 conexión sin factura de Noviembre 2026/)
    await open("2026-12")
    await undoPeriod(admin)
    expect(await currentPeriod()).toMatchObject({ period: "2026-11" })
  })
  it("una cortada que no paga nada durante el corte no cuenta como pendiente", async () => {
    await getDb().update(connections).set({ status: "cortada" }).where(eq(connections.id, await connect({ name: "Ana", billedFrom: "2026-11" })))
    await open("2026-11")
    const next = { period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" }
    await expect(openPeriod(admin, next)).rejects.toThrow("1 conexión")
    await setSettings({ cutCharge: "nada" })
    await openPeriod(admin, next)
  })
  it("con lecturas sin cargar no se abre el siguiente: se cargan o se estiman todas juntas", async () => {
    const { id } = await history(14, 16), fresh = await connect({ name: "Nueva", billedFrom: "2026-10" })
    await open("2026-10")
    await expect(open("2026-11")).rejects.toThrow("Faltan 2 lecturas de Octubre 2026")
    // Quien no tiene lecturas anteriores no tiene promedio: hay que escribirle los m³
    expect(await estimateMissing(admin)).toEqual({ estimated: 1, missing: 1 })
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 15, estimateReason: "sin acceso" })
    await expect(open("2026-11")).rejects.toThrow("Falta 1 lectura de Octubre 2026")
    await estimateReading(admin, { connectionId: fresh, reason: "sin acceso", m3: 10 })
    await open("2026-11")
  })
  it("un período con lecturas no se deshace", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await saveReading(admin, { connectionId: id, current: 5 })
    await expect(undoPeriod(admin)).rejects.toThrow("lecturas")
  })
})

describe("cargar lecturas", () => {
  useBoard()

  it("el consumo es lo que avanzó el medidor", async () => {
    const id = await connect({ name: "Ana", initialReading: 100 })
    await open("2026-12")
    await saveReading(admin, { connectionId: id, current: 119 })
    expect(await stored(id, "2026-12")).toMatchObject({ previous: 100, current: 119, m3: 19, estimateReason: null })
    expect(await lastReading(id)).toBe(119)
  })
  it("sin período abierto o sin medidor no se carga", async () => {
    const id = await connect({ name: "Ana" }), fixed = await connect({ name: "Luis", planId: base.fixedId })
    await expect(saveReading(admin, { connectionId: id, current: 5 })).rejects.toThrow("Abrí un período")
    await open("2026-12")
    await expect(saveReading(admin, { connectionId: fixed, current: 5 })).rejects.toThrow("no tiene medidor")
  })
  it("no se carga con una fecha que todavía no llegó, ni anterior a la última lectura", async () => {
    const id = await connect({ name: "Ana", billedFrom: "2027-02" }), on = (readOn: string) => saveReading(admin, { connectionId: id, current: 5, readOn })
    await open("2027-02")
    await expect(on("2027-03-02")).rejects.toThrow("futura")
    // El año anterior escrito por costumbre: la factura diría que el consumo es de antes de la última lectura
    await expect(on("2026-02-28")).rejects.toThrow("01/02/2027")
    await on("2027-02-28")
    // Corregirla se compara con la anterior, no con ella misma
    await on("2027-02-27")
    expect(await stored(id, "2027-02")).toMatchObject({ readOn: "2027-02-27", previousOn: "2027-02-01" })
  })
  it("una menor que la anterior se rechaza y dice qué hacer", async () => {
    const id = await connect({ name: "Ana", initialReading: 100 })
    await open("2026-12")
    await expect(saveReading(admin, { connectionId: id, current: 99 })).rejects.toThrow(/menor que la anterior \(100\).*cambio de medidor/)
  })
  it("un dígito de más pide confirmar, con el promedio a la vista", async () => {
    const { id, reading } = await history(15, 14, 16)
    await open("2026-11")
    const typo = saveReading(admin, { connectionId: id, current: (reading + 15) * 10 })
    await expect(typo).rejects.toBeInstanceOf(ConfirmError)
    await expect(typo).rejects.toThrow("15 m³")
    expect(await lastReading(id)).toBe(reading)
    await saveReading(admin, { connectionId: id, current: reading + 90, confirmed: true })
    expect((await listReadings("2026-11")).rows).toMatchObject([{ m3: 90, average: 15, unusual: true }])
  })
  it("se corrige y se borra mientras no se haya facturado", async () => {
    const id = await connect({ name: "Ana", initialReading: 100 })
    await open("2026-12")
    await saveReading(admin, { connectionId: id, current: 191 })
    await saveReading(admin, { connectionId: id, current: 119 })
    expect(await stored(id, "2026-12")).toMatchObject({ previous: 100, m3: 19 })
    await removeReading(admin, id)
    expect(await stored(id, "2026-12")).toBeUndefined()
    expect(await lastReading(id)).toBe(100)
  })
  it("una ya facturada no se toca", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await saveReading(admin, { connectionId: id, current: 5 })
    await getDb().update(readings).set({ documentId: await anyDocument(id, { documentType: 1, purpose: "mensual", period: "2026-12" }) })
    await expect(saveReading(admin, { connectionId: id, current: 6 })).rejects.toThrow("ya se facturó")
    await expect(removeReading(admin, id)).rejects.toThrow("ya se facturó")
  })
  it("una cortada que ya se facturó sin lectura no la recibe después: nadie cobraría ese consumo", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await anyDocument(id, { documentType: 1, purpose: "mensual", period: "2026-12" })
    await expect(saveReading(admin, { connectionId: id, current: 6 })).rejects.toThrow("Ya tiene su factura de Diciembre 2026")
  })
  it("quien se factura desde el mes que viene no está en la planilla de este", async () => {
    const later = await connect({ name: "Nueva", billedFrom: "2027-01" })
    await connect({ name: "Ana" })
    await open("2026-12")
    expect((await listReadings("2026-12")).rows.map((row) => row.customer)).toEqual(["Ana"])
    await expect(saveReading(admin, { connectionId: later, current: 5 })).rejects.toThrow("Enero 2027")
  })
  it("la planilla se filtra y cuenta cuántas faltan", async () => {
    const ana = await connect({ name: "Ana" })
    await connect({ name: "Luis" })
    await connect({ name: "Sin medidor", planId: base.fixedId })
    await open("2026-12")
    await saveReading(admin, { connectionId: ana, current: 5 })
    expect(await readingProgress("2026-12")).toEqual({ total: 2, read: 1, estimated: 0 })
    expect((await listReadings("2026-12", { state: "pendientes" })).rows.map((row) => row.customer)).toEqual(["Luis"])
    expect((await listReadings("2026-12", { state: "leidas" })).rows.map((row) => row.customer)).toEqual(["Ana"])
  })
  it("no falta leer a quien ya se facturó sin lectura, ni a una cortada", async () => {
    const [billed, cut] = [await connect({ name: "Ana" }), await connect({ name: "Luis" })]
    await getDb().update(connections).set({ status: "cortada" }).where(eq(connections.id, cut))
    await open("2026-12")
    await anyDocument(billed, { documentType: 1, purpose: "mensual", period: "2026-12" })
    expect((await listReadings("2026-12")).rows.map((row) => row.customer)).toEqual(["Luis"])
    expect(await readingProgress("2026-12")).toEqual({ total: 0, read: 0, estimated: 0 })
    await saveReading(admin, { connectionId: cut, current: 5 })
    expect(await readingProgress("2026-12")).toEqual({ total: 1, read: 1, estimated: 0 })
  })
})

describe("períodos sin lectura", () => {
  useBoard()

  it("se estima con el promedio de los últimos cuatro leídos", async () => {
    const { id, reading } = await history(40, 12, 15, 14, 16)
    await open("2027-01")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    expect(await stored(id, "2027-01")).toMatchObject({ current: null, m3: 14, estimateReason: "sin acceso", settled: false })
    expect(await lastReading(id)).toBe(reading)
  })
  it("sin lecturas para promediar hay que escribir los m³", async () => {
    const id = await connect({ name: "Ana" })
    await open("2026-12")
    await expect(estimateReading(admin, { connectionId: id, reason: "sin acceso" })).rejects.toThrow("a mano")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso", m3: 10 })
    expect(await stored(id, "2026-12")).toMatchObject({ m3: 10 })
  })
  it("al tercero seguido avisa que la norma admite dos", async () => {
    const { id } = await history(15, 15)
    for (const month of ["2026-10", "2026-11"]) { await open(month); await estimateReading(admin, { connectionId: id, reason: "sin acceso" }) }
    await open("2026-12")
    await expect(estimateReading(admin, { connectionId: id, reason: "sin acceso" })).rejects.toThrow(/dos períodos seguidos.*art\. 68/)
    await estimateReading(admin, { connectionId: id, reason: "sin acceso", confirmed: true })
  })
  it("con el medidor averiado lo estimado queda firme, y se anota desde cuánto sigue el nuevo", async () => {
    const { id } = await history(15, 15)
    await open("2026-10")
    await changeMeter(admin, { connectionId: id, changedOn: "2026-10-28", finalReading: null, newMeter: "N-1", initialReading: 1, cause: "averia", reason: "No gira" })
    await estimateReading(admin, { connectionId: id, reason: "medidor averiado", meterNow: 4 })
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 15, current: 4, settled: true })
    expect(await lastReading(id)).toBe(4)
    await removeReading(admin, id)
    expect(await lastReading(id)).toBe(1)
  })
  it("una lectura de verdad reemplaza a la estimada del mismo período", async () => {
    const { id, reading } = await history(15, 15)
    await open("2026-10")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    await saveReading(admin, { connectionId: id, current: reading + 11 })
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 11, estimateReason: null })
  })
  it("al volver a leer, el consumo se reparte entre los períodos estimados, y se rehace si se corrige", async () => {
    const { id, reading } = await history(15, 15)
    await open("2026-10")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    await open("2026-11")
    expect(await saveReading(admin, { connectionId: id, current: reading + 41 })).toMatchObject({ m3: 21, shared: 2 })
    expect(await stored(id, "2026-11")).toMatchObject({ previous: reading, m3: 21 })
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 15, realM3: 20, settled: false })
    await saveReading(admin, { connectionId: id, current: reading + 31 })
    expect([(await stored(id, "2026-10"))!.realM3, (await stored(id, "2026-11"))!.m3]).toEqual([15, 16])
    await removeReading(admin, id)
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 15, realM3: null })
  })
  it("lo que ya se devolvió con una nota no se vuelve a repartir", async () => {
    const { id, reading } = await history(15, 15)
    for (const month of ["2026-10", "2026-11"]) { await open(month); await estimateReading(admin, { connectionId: id, reason: "sin acceso" }) }
    await open("2026-12")
    await saveReading(admin, { connectionId: id, current: reading + 30 })
    const [october, note] = [(await stored(id, "2026-10"))!, await anyDocument(id)]
    expect(october.realM3).toBe(10)
    await getDb().update(readings).set({ settled: true, adjustedBy: note }).where(eq(readings.id, october.id))
    await saveReading(admin, { connectionId: id, current: reading + 40 })
    expect([(await stored(id, "2026-10"))!.realM3, (await stored(id, "2026-11"))!.realM3, (await stored(id, "2026-12"))!.m3]).toEqual([10, 15, 15])
  })
  it("un cambio de medidor posterior no borra lo que ya se supo de un estimado", async () => {
    const { id, reading } = await history(15, 15)
    await open("2026-10")
    await estimateReading(admin, { connectionId: id, reason: "sin acceso" })
    await open("2026-11")
    await saveReading(admin, { connectionId: id, current: reading + 41 })
    await changeMeter(admin, { connectionId: id, changedOn: "2026-12-02", finalReading: null, newMeter: "N-1", initialReading: 0, cause: "averia", reason: "Se rompió" })
    expect(await stored(id, "2026-10")).toMatchObject({ realM3: 20, settled: false })
  })
  it("si el medidor estaba averiado y nadie lo cambió, avisa antes de cobrar lo que marca", async () => {
    const { id, reading } = await history(15, 15)
    await open("2026-10")
    await estimateReading(admin, { connectionId: id, reason: "medidor averiado" })
    await open("2026-11")
    await expect(saveReading(admin, { connectionId: id, current: reading + 20 })).rejects.toThrow(/averiado.*no se cambió/)
    await saveReading(admin, { connectionId: id, current: reading + 20, confirmed: true })
    expect(await stored(id, "2026-10")).toMatchObject({ m3: 15, realM3: null, settled: true })
  })
})
