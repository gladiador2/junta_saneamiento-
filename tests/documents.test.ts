import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { CREDIT_NOTE, INVOICE } from "@/lib/domain/labels"
import { parseRange } from "@/lib/domain/dates"
import { getDb } from "@/lib/db"
import { connections, documents, zones } from "@/lib/db/schema"
import { annulDocument } from "@/lib/services/annulment"
import { updateConnection } from "@/lib/services/customers"
import { documentStats, everyDocument, getDocument, listDocuments, monthBills, type DocumentFilter } from "@/lib/services/document-queries"
import { debtOf } from "@/lib/services/receivables"
import { bill, creditOf, debitOf, detailOf, exampleBill, pay, separate, useFine } from "./bills"
import { admin, base, connect, open, read, useBoard } from "./helpers"

useBoard()

const found = async (filter: DocumentFilter) => (await listDocuments(filter)).rows.map((row) => row.id)

describe("lista de comprobantes", () => {
  it("encuentra por número, cuenta, socio o CDC, y nunca por un pedazo de otra cosa", async () => {
    const { first, id } = await exampleBill(), other = await separate(await connect({ name: "Ramón Núñez", number: 250, billedFrom: "2027-01" }))
    const { document } = await detailOf(id)
    expect(await found({})).toEqual([other, id, first])
    expect(await found({ text: "001-001-0000002" })).toEqual([id])
    expect(await found({ text: "3" })).toEqual([other])
    expect(await found({ text: "SC-0250" })).toEqual([other])
    expect(await found({ text: "nunez ramon" })).toEqual([other])
    expect(await found({ text: document.cdc })).toEqual([id])
    // Como lo muestra la factura, de a cuatro, y solo el final
    expect(await found({ text: document.cdc.slice(-12).replace(/(.{4})/g, "$1 ") })).toEqual([id])
    expect(await found({ text: "nadie" })).toEqual([])
  })
  it("filtra por tipo, período, fechas, estado y conexión, y dice cuánto falta cobrar", async () => {
    const { connectionId, first, id } = await exampleBill()
    await pay(connectionId, 40_600, "2027-02-20")
    const noteId = await creditOf(id, 1_000)
    expect(await found({ type: CREDIT_NOTE })).toEqual([noteId])
    expect(await found({ type: INVOICE, period: "2027-01" })).toEqual([id])
    expect(await found({ range: parseRange("2026-12-31", "2026-12-31") })).toEqual([first])
    expect(await found({ status: "aprobado" })).toEqual([])
    expect(await found({ connectionId })).toEqual([noteId, id, first])
    expect(await found({ connectionId: connectionId + 1 })).toEqual([])
    const { rows } = await listDocuments({})
    // De 41.250, con 10.000 pagados y 1.020 devueltos; una nota de crédito no se debe
    expect(rows.map((row) => row.owed)).toEqual([null, 30_230, 0])
  })
})

describe("para imprimir y llevar a una planilla", () => {
  it("las facturas del mes salen en el orden en que se reparten: por zona y por cuenta, sin las anuladas ni las rechazadas", async () => {
    const [north] = await getDb().insert(zones).values({ name: "Barrio Norte" }).returning()
    const ana = await connect({ name: "Ana", number: 9 }), blas = await connect({ name: "Blas", number: 4 }), ciro = await connect({ name: "Ciro", number: 7 }), dora = await connect({ name: "Dora", number: 5 }), eva = await connect({ name: "Eva", number: 6 })
    await updateConnection(admin, { connectionId: ciro, zoneId: north.id, address: "Calle 2", reference: "" })
    await open("2026-12")
    const ids = new Map<number, number>()
    for (const id of [ana, blas, ciro, dora, eva]) { await read(id, 10); ids.set(id, await bill(id, "2026-12", "2027-01-02")) }
    await separate(ana)
    await annulDocument(admin, { documentId: ids.get(dora)!, reason: "Datos equivocados" })
    await getDb().update(documents).set({ status: "rechazado" }).where(eq(documents.id, ids.get(eva)!))
    const row = { fine: false, stage: "normal", active: true }
    expect(await monthBills("2026-12")).toEqual({ rejected: 1, bills: [
      { ...row, id: ids.get(ciro), zoneId: north.id, zone: "Barrio Norte" },
      { ...row, id: ids.get(blas), zoneId: base.zoneId, zone: "Centro" }, { ...row, id: ids.get(ana), zoneId: base.zoneId, zone: "Centro" },
    ] })
    expect(await monthBills("2027-01")).toEqual({ rejected: 0, bills: [] })
  })
  it("cada multa sale detrás de la factura con la que se emitió, y va con las de su clase", async () => {
    await useFine()
    const ana = await connect({ name: "Ana", number: 4 }), blas = await connect({ name: "Blas", number: 9 })
    for (const [period, on, dueOn] of [["2026-12", "2026-12-31", "2027-01-15"], ["2027-01", "2027-01-31", "2027-02-15"], ["2027-02", "2027-02-28", "2027-03-15"]]) {
      await open(period)
      for (const id of [ana, blas]) { await read(id, 5 * (Number(period.slice(5)) % 12 + 1)); await bill(id, period, on, dueOn) }
      if (period !== "2027-02") await pay(blas, (await debtOf(blas)).owed, on)
    }
    const { bills, rejected } = await monthBills("2027-02"), [first, second] = bills
    expect(rejected).toBe(0)
    expect(bills).toMatchObject([{ fine: false, stage: "ultimo_aviso" }, { fine: true, stage: "ultimo_aviso" }, { fine: false, stage: "normal" }])
    expect((await detailOf(first.id)).companion?.id).toBe(second.id)
    expect((await detailOf(second.id)).document).toMatchObject({ connectionId: ana, withPeriod: "2027-02" })
  })
  it("dice quiénes ya no tienen servicio, aunque lo hayan dejado después de la emisión", async () => {
    await open("2026-12")
    const statuses = ["activa", "cortada", "suspendida", "baja"] as const
    for (const status of statuses) {
      const id = await connect({ name: status })
      await read(id, 10)
      await bill(id, "2026-12", "2026-12-31")
      await getDb().update(connections).set({ status }).where(eq(connections.id, id))
    }
    expect((await monthBills("2026-12")).bills.map((row) => row.active)).toEqual([true, false, false, false])
  })
  it("la planilla trae todo lo que muestran los filtros, del primero al último", async () => {
    const { first, id } = await exampleBill(), noteId = await creditOf(id, 1_000)
    expect((await everyDocument({})).map((row) => row.id)).toEqual([first, id, noteId])
    expect(await everyDocument({ type: INVOICE, period: "2027-01" })).toMatchObject([{ id, customer: "Ana Benítez", total: 41_250, rounding: 12, exonerated: 40_453, exempt: 809, vat: 0 }])
  })
  it("cuenta lo emitido en el mes, contra el mes anterior", async () => {
    const { id } = await exampleBill()
    await creditOf(id, 1_000)
    expect(await documentStats("2027-02")).toEqual({ issued: 1, previous: 0, approved: 0 })
    expect(await documentStats("2027-03")).toEqual({ issued: 1, previous: 1, approved: 0 })
    expect(await documentStats("2027-01")).toEqual({ issued: 0, previous: 1, approved: 0 })
  })
})

describe("un comprobante", () => {
  it("trae sus cobros, sus notas y lo que todavía se puede devolver", async () => {
    const { connectionId, first, id } = await exampleBill()
    await pay(connectionId, 40_600, "2027-02-20")
    const credit = await creditOf(id, 1_000), debit = await debitOf(id, 5_000), detail = await detailOf(id)
    expect(detail).toMatchObject({ connection: { id: connectionId }, customer: { name: "Ana Benítez" }, user: "admin", cash: null, related: null, nominated: null, debt: { total: 40_230, paid: 10_000 } })
    expect(detail.covered).toMatchObject([{ amount: 10_000, method: "efectivo", receipt: 1 }])
    expect(detail.notes.map((note) => note.id)).toEqual([credit, debit])
    const water = detail.lines[0]
    expect(detail.creditable.find((line) => line.id === water.id)).toMatchObject({ left: water.total - 1_000 })
    expect((await detailOf(first)).covered).toMatchObject([{ amount: 30_600 }])
    expect(await detailOf(credit)).toMatchObject({ related: { id }, debt: null, creditable: [] })
    expect(await getDocument(999_999)).toBeNull()
  })
  it("uno al contado dice cómo se pagó", async () => {
    const connectionId = await connect({ name: "Ana" })
    const id = await separate(connectionId, { cash: { method: "cheque", reference: "123456 Banco Continental" } })
    expect(await detailOf(id)).toMatchObject({ cash: { method: "cheque", reference: "123456 Banco Continental" }, debt: { total: 50_000, paid: 50_000 } })
    await expect(separate(connectionId, { cash: { method: "cheque", reference: "123456" } })).rejects.toThrow("número del cheque y el banco")
  })
})
