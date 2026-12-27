import { and, eq, sql } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { documentEvents, receivables } from "@/lib/db/schema"
import { DEBIT_NOTE, INVOICE } from "@/lib/domain/labels"
import { annulDocument } from "@/lib/services/annulment"
import { listAudit } from "@/lib/services/audit"
import { getNumbering, setNextNumber, voidDocumentNumber, voidNumbers } from "@/lib/services/numbering"
import { retryRejected } from "@/lib/services/transmission"
import type { Service } from "@/lib/sifen/transport"
import { debitOf, exampleBill, separate } from "./bills"
import { get, sent, sifen, sync, useSifen } from "./dnit"
import { admin, connect, setSettings } from "./helpers"

vi.mock("@/lib/sifen/transport", async (original) => ({ ...(await original<object>()), post: async (service: Service, body: string) => (await import("./dnit")).fakePost(service, body) }))

useSifen()

const statusOf = async (id: number) => (await get(id)).status
const voidRange = (first: number, last: number, documentType = INVOICE) => voidNumbers(admin, { documentType, first, last, reason: "No se corrige" })
const debtOf = async (documentId: number) => (await getDb().select().from(receivables).where(eq(receivables.documentId, documentId)))[0]
const lastNumber = async (documentType = INVOICE) => (await getNumbering()).counters.find((row) => row.documentType === documentType)!.lastNumber
const audited = async (action: string) => (await listAudit({ page: 1 })).rows.find((row) => row.action === action)
/** Facturas con los números 1 a `count`, todas rechazadas por la DNIT */
async function rejected(count: number) {
  const connectionId = await connect({ name: "Ana", document: [1, "1234567"] }), ids: number[] = []
  while (ids.length < count) ids.push(await separate(connectionId))
  sifen.reject = true
  await sync()
  return { ids, connectionId, states: () => Promise.all(ids.map(statusOf)) }
}

describe("informar números sin usar", () => {
  it("solo los que ya pasaron y no se emitieron", async () => {
    const connectionId = await connect({ name: "Ana" }), first = await separate(connectionId)
    await sync()
    sifen.reject = true
    const second = await separate(connectionId)
    await sync()
    expect((await getNumbering()).pending).toMatchObject([{ id: second, number: 2, status: "rechazado", sifenMessage: expect.stringContaining("1110") }])
    await expect(voidRange(1, 2)).rejects.toThrow("emitidos")
    await expect(voidRange(2, 3)).rejects.toThrow("ya pasaron")
    await expect(voidRange(2, 1)).rejects.toThrow("mayor")
    await expect(voidRange(1, 1001)).rejects.toThrow("1.000")
    await voidRange(2, 2)
    expect(sent("event")[0].body).toMatch(/<dNumTim>12345678<.*<dNumIn>0000002<.*<dNumFin>0000002</)
    expect([await statusOf(first), await statusOf(second)]).toEqual(["aprobado", "inutilizado"])
    expect(await getNumbering()).toMatchObject({ pending: [], voided: [{ firstNumber: 2, lastNumber: 2, reason: "No se corrige" }] })
    await expect(retryRejected(admin, second)).rejects.toThrow("rechazado")
    await expect(voidRange(2, 2)).rejects.toThrow("inutilizados")
    expect(await audited("numeracion.inutilizacion")).toMatchObject({ text: "timbrado 12345678: del 2 al 2" })
  })
  it("una rechazada que se descarta deja de deberse, empezando por la más nueva", async () => {
    // La segunda cobró la mora de la primera: al revés no se podría
    const { first, id } = await exampleBill()
    sifen.reject = true
    await sync()
    await voidRange(1, 2)
    expect([await statusOf(first), await statusOf(id)]).toEqual(["inutilizado", "inutilizado"])
    expect([(await debtOf(first)).voidedAt, (await debtOf(id)).voidedAt]).toEqual([expect.any(Date), expect.any(Date)])
  })
  it("lo que se anuló sin enviarlo solo gastó su número: falta informarlo", async () => {
    const id = await separate(await connect({ name: "Ana" }))
    await annulDocument(admin, { documentId: id, reason: "Mal cargada" })
    expect((await getNumbering()).pending).toMatchObject([{ id, status: "cancelado" }])
    await voidDocumentNumber(admin, { documentId: id, reason: "Mal cargada" })
    expect(await statusOf(id)).toBe("inutilizado")
    expect((await getNumbering()).pending).toEqual([])
    await expect(voidDocumentNumber(admin, { documentId: id, reason: "Mal cargada" })).rejects.toThrow("inutilizados")
  })
  it("también el de un timbrado anterior", async () => {
    const { ids } = await rejected(1)
    await setSettings({ timbrado: "87654321" })
    expect((await getNumbering()).pending).toMatchObject([{ id: ids[0], timbrado: "12345678" }])
    await voidDocumentNumber(admin, { documentId: ids[0], reason: "No se corrige" })
    expect(sent("event")[0].body).toContain("<dNumTim>12345678<")
    expect(await statusOf(ids[0])).toBe("inutilizado")
  })
  it("no le avisa a la DNIT si acá no se va a poder terminar", async () => {
    const id = await separate(await connect({ name: "Ana", document: [1, "1234567"] })), noteId = await debitOf(id)
    sifen.reject = true
    await sync()
    await expect(voidRange(1, 1)).rejects.toThrow("Primero cancelá la nota de débito")
    expect(sent("event")).toHaveLength(0)
    expect([await statusOf(id), await statusOf(noteId)]).toEqual(["rechazado", "pendiente"])
    await annulDocument(admin, { documentId: noteId, reason: "Mal cargada" })
    await voidRange(1, 1)
    expect(await statusOf(id)).toBe("inutilizado")
  })
  it("si se pierde la respuesta, al pedirlo otra vez se completa", async () => {
    const { states } = await rejected(2)
    sifen.rejectEvents = true
    await expect(voidRange(1, 1)).rejects.toThrow("no aceptó")
    sifen.rejectEvents = false
    sifen.loseReply = true
    await expect(voidRange(1, 2)).rejects.toThrow("tiempo agotado")
    expect(await states()).toEqual(["rechazado", "rechazado"])
    await voidRange(1, 2)
    expect(await states()).toEqual(["inutilizado", "inutilizado"])
  })
  it("si la DNIT lo aceptó pero acá no se llegó a guardar, al pedirlo otra vez se completa", async () => {
    const { states } = await rejected(2)
    sifen.loseReply = true
    await expect(voidRange(1, 2)).rejects.toThrow("tiempo agotado")
    await getDb().update(documentEvents).set({ outcome: "aceptado" }).where(eq(documentEvents.kind, "inutilizacion"))
    await voidRange(1, 2)
    expect(await states()).toEqual(["inutilizado", "inutilizado"])
  })
  it("un rango con números que la DNIT ya tenía inutilizados por otro lado no se da por hecho", async () => {
    const { states } = await rejected(3)
    for (const [first, last] of [[1, 2], [3, 3]]) { sifen.loseReply = true; await expect(voidRange(first, last)).rejects.toThrow("tiempo agotado") }
    const attempt = eq(documentEvents.kind, "inutilizacion")
    await getDb().delete(documentEvents).where(and(attempt, sql`${documentEvents.detail} ->> 'desde' = '1'`))
    await expect(voidRange(1, 2)).rejects.toThrow("4066")
    await expect(voidRange(1, 2)).rejects.toThrow("4066")
    // Con un solo número no hay duda de cuál es
    await getDb().delete(documentEvents).where(attempt)
    await voidRange(3, 3)
    expect(await states()).toEqual(["rechazado", "rechazado", "inutilizado"])
  })
})

describe("fijar el próximo número", () => {
  it("sigue la numeración que la junta ya usaba, y los que se saltan se pueden informar", async () => {
    await setNextNumber(admin, { documentType: INVOICE, next: 501 })
    const id = await separate(await connect({ name: "Ana" }))
    expect((await get(id)).number).toBe(501)
    expect([await lastNumber(), await lastNumber(DEBIT_NOTE)]).toEqual([501, 0])
    expect(await audited("numeracion.cambio")).toMatchObject({ subject: "Factura", text: "timbrado 12345678: el próximo número pasó de 1 a 501" })
    await voidRange(499, 500)
    expect((await getNumbering()).voided).toMatchObject([{ firstNumber: 499, lastNumber: 500 }])
  })
  it("no vuelve atrás de lo emitido ni de lo inutilizado", async () => {
    const connectionId = await connect({ name: "Ana" })
    await separate(connectionId)
    await setNextNumber(admin, { documentType: INVOICE, next: 10 })
    await voidRange(5, 9)
    await expect(setNextNumber(admin, { documentType: INVOICE, next: 9 })).rejects.toThrow("10 o mayor")
    // Se había adelantado de más, y nada usó esos números
    await setNextNumber(admin, { documentType: INVOICE, next: 100 })
    await setNextNumber(admin, { documentType: INVOICE, next: 10 })
    expect((await get(await separate(connectionId))).number).toBe(10)
  })
  it("sin timbrado no hay qué numerar", async () => {
    await setSettings({ timbrado: "" })
    await expect(setNextNumber(admin, { documentType: INVOICE, next: 5 })).rejects.toThrow("timbrado")
  })
})
