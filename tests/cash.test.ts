import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { cashCounts } from "@/lib/db/schema"
import { cashTotal, denominations, moveLines } from "@/lib/domain/cash"
import { listAlerts } from "@/lib/services/alerts"
import { listAccounts, listEntries, saveEntry } from "@/lib/services/bookkeeping"
import { cashStatus, countCash, getCount, listCounts } from "@/lib/services/cash"
import { updateSettings } from "@/lib/services/settings"
import { parseRange } from "@/lib/domain/dates"
import { balance } from "./books"
import { pay, separate } from "./bills"
import { admin, at, base, connect, operator, TODAY, useBoard } from "./helpers"

useBoard()

const account = async (code: string) => (await listAccounts()).find((row) => row.code === code)!.id
/** Un gasto pagado con lo que hay en la caja, o un ingreso si es negativo */
async function spend(amount: number, concept = "Compra de cloro") {
  const [cash, other] = [await account("1.1.01"), await account("5.1.03")], [from, to] = amount > 0 ? [cash, other] : [other, cash]
  return saveEntry(admin, { requestId: randomUUID(), date: TODAY, concept, lines: [{ accountId: to, debit: Math.abs(amount), credit: 0 }, { accountId: from, debit: 0, credit: Math.abs(amount) }] })
}
const count = (detail: Record<string, number>, more: { requestId?: string; note?: string; seen?: number } = {}, confirmed = true) => countCash(operator, { requestId: randomUUID(), detail, note: "", ...more }, confirmed)
/** Una caja con 50.000 de un cobro, menos 20.000 de una compra */
async function filled() {
  const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
  await separate(connectionId, { amount: 90_000 })
  await pay(connectionId, 50_000, TODAY)
  await pay(connectionId, 15_000, TODAY, "transferencia")
  await pay(connectionId, 10_000, TODAY, "cheque")
  await spend(20_000)
  return connectionId
}

describe("cuánto tiene que haber en la caja", () => {
  it("una junta nueva empieza en cero", async () => {
    expect(await cashStatus()).toEqual({ balance: 0, last: null, opening: 0, moves: [], limit: 0 })
  })
  it("solo cuenta el efectivo: los cheques y las transferencias van al banco", async () => {
    await filled()
    expect(await cashStatus()).toMatchObject({ balance: 30_000, moves: [{ kind: "cobro", income: 50_000, spent: 0 }, { kind: "manual", income: 0, spent: 20_000 }] })
  })
})

describe("contar los billetes y las monedas", () => {
  it("suma cada valor por su cantidad", () => {
    expect(denominations).toEqual([100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 100, 50])
    expect(cashTotal({ 100_000: 2, 500: 3, 50: 1 })).toBe(201_550)
    expect(cashTotal({})).toBe(0)
  })
  it("si coincide con los libros queda anotado, sin ningún asiento", async () => {
    await filled()
    const before = (await listEntries({ range: parseRange(TODAY, TODAY) })).rows.length, id = await count({ 20_000: 1, 5_000: 2 }, {}, false)
    expect(await getCount(id)).toMatchObject({ id, expected: 30_000, counted: 30_000, opening: 0, detail: { 20_000: 1, 5_000: 2 }, user: "operador", note: "" })
    expect((await listEntries({ range: parseRange(TODAY, TODAY) })).rows).toHaveLength(before)
    expect(await cashStatus()).toMatchObject({ balance: 30_000, last: { id }, opening: 30_000, moves: [] })
  })
  it("la junta de ejemplo lo hace en su día: el arqueo y su asiento llevan esa fecha", async () => {
    await filled()
    const id = await countCash(operator, { requestId: randomUUID(), detail: { 20_000: 1 }, note: "", at: at("2027-02-19") }, true)
    expect(await getCount(id)).toMatchObject({ countedAt: at("2027-02-19") })
    expect((await listEntries({ range: parseRange("2027-02-19", "2027-02-19"), kind: "arqueo" })).rows).toMatchObject([{ concept: "Faltante en el arqueo de caja del 19/02/2027" }])
  })
  it("si falta, avisa antes de guardar, y la diferencia va a su cuenta: la caja queda en lo que se contó", async () => {
    await filled()
    await expect(count({ 20_000: 1, 5_000: 1, 1_000: 3 }, {}, false)).rejects.toThrow(/faltan Gs\. 2\.000.*Gs\. 30\.000/i)
    expect(await getDb().$count(cashCounts)).toBe(0)
    const id = await count({ 20_000: 1, 5_000: 1, 1_000: 3 }, { note: "Vuelto mal dado" })
    expect([await balance("caja"), await balance("arqueo")]).toEqual([28_000, 2_000])
    expect((await listEntries({ range: parseRange(TODAY, TODAY), kind: "arqueo" })).rows).toMatchObject([{ concept: expect.stringMatching(/faltante/i), lines: [{ name: "Faltantes y sobrantes de caja", debit: 2_000 }, { name: "Caja", credit: 2_000 }] }])
    expect(await getCount(id)).toMatchObject({ expected: 30_000, counted: 28_000, note: "Vuelto mal dado" })
  })
  it("si sobra, también", async () => {
    await filled()
    await expect(count({ 20_000: 1, 10_000: 1, 500: 1 }, {}, false)).rejects.toThrow(/sobran Gs\. 500/i)
    await count({ 20_000: 1, 10_000: 1, 500: 1 })
    expect([await balance("caja"), await balance("arqueo")]).toEqual([30_500, -500])
  })
  it("una caja vacía también se cuenta", async () => {
    await count({}, {}, false)
    expect((await cashStatus()).last).toMatchObject({ counted: 0 })
  })
  it("reintentar el mismo arqueo no lo repite", async () => {
    await filled()
    const requestId = randomUUID(), first = await count({ 20_000: 1 }, { requestId })
    expect(await count({ 20_000: 1 }, { requestId })).toBe(first)
    expect(await getDb().$count(cashCounts)).toBe(1)
    expect(await balance("arqueo")).toBe(10_000)
  })
  it("no guarda una diferencia que nadie vio: si se cobró mientras se contaba, hay que contar de nuevo", async () => {
    const connectionId = await filled()
    await pay(connectionId, 10_000, TODAY)
    await expect(count({ 20_000: 1 }, { seen: 30_000 })).rejects.toThrow("entraron Gs. 10.000 a la caja, así que ahora tiene que haber Gs. 40.000")
    await spend(25_000)
    await expect(count({ 10_000: 1 }, { seen: 40_000 })).rejects.toThrow("salieron Gs. 25.000 de la caja, así que ahora tiene que haber Gs. 15.000")
    expect(await getDb().$count(cashCounts)).toBe(0)
    // Si lo contado ya es lo que hay ahora, no hay nada que avisar
    expect(await getCount(await count({ 10_000: 1, 5_000: 1 }, { seen: 40_000 }, false))).toMatchObject({ expected: 15_000, counted: 15_000 })
    // Y con lo mismo que se vio en la pantalla, la diferencia se acepta como siempre
    expect(await getCount(await count({ 10_000: 1 }, { seen: 15_000 }))).toMatchObject({ expected: 15_000, counted: 10_000 })
  })
  it("no acepta valores que no existen ni cantidades raras", async () => {
    await expect(count({ 3_000: 1 })).rejects.toThrow("3.000")
    await expect(count({ 1_000: -1 })).rejects.toThrow("cantidad")
    await expect(count({ 1_000: 1.5 })).rejects.toThrow("cantidad")
  })
})

describe("lo que pasó entre un arqueo y otro", () => {
  it("se cuenta con palabras, lo que entró y lo que salió", () => {
    expect(moveLines([{ kind: "cobro", income: 50_000, spent: 0 }, { kind: "anulacion", income: 0, spent: 15_000 }, { kind: "deposito", income: 0, spent: 600 }, { kind: "manual", income: 3_000, spent: 20_000 }])).toEqual([
      { label: "Cobros a socios", amount: 50_000 }, { label: "Anulaciones", amount: -15_000 }, { label: "Depósitos a la ERSSAN", amount: -600 }, { label: "Otros ingresos y traspasos", amount: 3_000 }, { label: "Gastos y traspasos", amount: -20_000 },
    ])
  })
  it("cobrar mientras se cuenta no pierde ni repite ningún cobro", async () => {
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    await separate(connectionId, { amount: 90_000 })
    const collect = () => pay(connectionId, 10_000, TODAY)
    await Promise.all([collect(), count({ 5_000: 1 }), collect(), count({ 10_000: 2 }), collect(), collect(), count({ 50_000: 1 }), collect()])
    const counts = await Promise.all((await listCounts()).rows.map((row) => getCount(row.id))), status = await cashStatus()
    expect(counts).toHaveLength(3)
    for (const row of [...counts.map((found) => ({ ...found!, balance: found!.expected })), status]) expect(row.opening + row.moves.reduce((sum, move) => sum + move.income - move.spent, 0)).toBe(row.balance)
    expect([...counts.flatMap((found) => found!.moves), ...status.moves].reduce((sum, move) => sum + move.income, 0)).toBe(50_000)
  })
  it("cada uno cuenta desde el anterior, y no cambia con lo que venga después", async () => {
    const connectionId = await filled(), first = await count({ 20_000: 1, 5_000: 1 })
    vi.setSystemTime(at("2027-03-05"))
    await pay(connectionId, 10_000, "2027-03-05")
    await spend(-3_000, "Venta de chatarra")
    const second = await count({ 20_000: 1, 10_000: 1, 5_000: 1, 1_000: 3 })
    await pay(connectionId, 5_000, "2027-03-05")
    expect(await getCount(second)).toMatchObject({ opening: 25_000, expected: 38_000, counted: 38_000, moves: [{ kind: "cobro", income: 10_000, spent: 0 }, { kind: "manual", income: 3_000, spent: 0 }] })
    // La diferencia del primero es suya: no aparece como un movimiento del segundo
    expect(await getCount(first)).toMatchObject({ opening: 0, expected: 30_000, counted: 25_000, moves: [{ kind: "cobro" }, { kind: "manual" }] })
    expect(await cashStatus()).toMatchObject({ balance: 43_000, opening: 38_000, moves: [{ kind: "cobro", income: 5_000 }] })
    expect((await listCounts()).rows.map((row) => [row.id, row.counted - row.expected])).toEqual([[second, 0], [first, -5_000]])
    expect(await getCount(999)).toBeNull()
  })
})

describe("cuando hay demasiado en la caja", () => {
  it("avisa si la junta puso un límite (estatuto modelo, art. 64)", async () => {
    await filled()
    const cash = async () => (await listAlerts("administrador")).filter((alert) => /caja/i.test(alert.title))
    expect(await cash()).toEqual([])
    await updateSettings(admin, { cashLimit: 30_000 })
    expect(await cash()).toEqual([])
    await updateSettings(admin, { cashLimit: 25_000 })
    expect(await cash()).toEqual([{ title: "Mucho efectivo en la caja", detail: "hay Gs. 30.000 y el límite es Gs. 25.000: llevalo al banco", href: "/cobros/arqueo" }])
    expect((await listAlerts("lecturista")).some((alert) => /caja/i.test(alert.title))).toBe(false)
  })
})
