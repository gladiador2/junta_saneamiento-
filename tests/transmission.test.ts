import { SignedXml } from "xml-crypto"
import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { customers, documentEvents, documents, payments, readings, receivables } from "@/lib/db/schema"
import { localDateTime } from "@/lib/domain/dates"
import { CREDIT_NOTE } from "@/lib/domain/labels"
import { annulDocument } from "@/lib/services/annulment"
import { listAudit } from "@/lib/services/audit"
import { previewBills } from "@/lib/services/billing"
import { saveSifenAccess } from "@/lib/services/settings"
import { cancelDocument, listEvents, lookupRuc, nominateInvoice, pendingSummary, retryRejected, toPrint } from "@/lib/services/transmission"
import { runTasks } from "@/lib/services/tasks"
import type { Service } from "@/lib/sifen/transport"
import { creditOf, debitOf, detailOf, exampleBill, separate } from "./bills"
import { approvedAgo, expire, get, sent, sifen, sync, useSifen } from "./dnit"
import { admin, at, connect, setSettings } from "./helpers"

vi.mock("@/lib/sifen/transport", async (original) => ({ ...(await original<object>()), post: async (service: Service, body: string) => (await import("./dnit")).fakePost(service, body) }))

useSifen()

const ANA: [number, string] = [1, "1234567"]
/** Una factura aparte de 50.000 a una conexión nueva; sin documento, sale sin nombre */
const invoice = async (document?: [number, string]) => separate(await connect({ name: "Ana Benítez", document }))
/** Varias a la misma conexión */
async function invoices(count: number, document?: [number, string]) {
  const connectionId = await connect({ name: "Ana Benítez", document }), ids: number[] = []
  while (ids.length < count) ids.push(await separate(connectionId))
  return ids
}
const statusOf = async (id: number) => (await get(id)).status
const cancel = (documentId: number, reason = "Error de carga") => cancelDocument(admin, { documentId, reason })
const debtOf = async (documentId: number) => (await getDb().select().from(receivables).where(eq(receivables.documentId, documentId)))[0]
const outcomes = async (documentId: number) => (await listEvents({ documentId })).rows.map((row) => [row.kind, row.outcome])

describe("envío a la DNIT", () => {
  it("apagado no transmite nada, aunque firme", async () => {
    await setSettings({ sifenSending: false })
    const id = await invoice()
    expect((await sync()).error).toBeNull()
    expect(await get(id)).toMatchObject({ status: "pendiente", sentAt: null, signedXml: expect.stringContaining("<Signature"), qrUrl: expect.stringContaining("/consultas-test/qr?") })
    expect(sifen.calls).toEqual([])
  })
  it("sin certificado no hay con qué firmar, y lo dice", async () => {
    await saveSifenAccess(admin, null)
    const id = await invoice()
    expect((await sync()).error).toContain("Falta cargar el certificado")
    expect(await get(id)).toMatchObject({ status: "pendiente", signedXml: null })
    expect(sifen.calls).toEqual([])
  })
  it("lo que se imprime apenas emitido ya sale firmado, sin esperar su envío", async () => {
    const ids = await invoices(2)
    const printed = await toPrint(ids)
    expect(printed.map(({ document }) => document.id)).toEqual(ids)
    for (const { document } of printed) expect(document).toMatchObject({ status: "pendiente", signedXml: expect.stringContaining("<Signature"), qrUrl: expect.stringContaining("/consultas-test/qr?") })
    expect(sifen.calls).toEqual([])
    const [{ document }] = printed
    await sync()
    expect(await get(document.id)).toMatchObject({ status: "aprobado", signedXml: document.signedXml })
  })
  it("sin con qué firmar se imprime igual, sin firma", async () => {
    await setSettings({ timbrado: "87654321" })
    const old = await invoice()
    await setSettings({ timbrado: "12345678" })
    const id = await invoice()
    expect((await toPrint([old, id])).map(({ document }) => Boolean(document.signedXml))).toEqual([false, true])
    await saveSifenAccess(admin, null)
    expect((await toPrint([await invoice(), 999_999])).map(({ document }) => document.signedXml)).toEqual([null])
  })
  it("lo que falta para firmar queda dicho en el comprobante, y no frena a los demás", async () => {
    await setSettings({ timbrado: "87654321" })
    const old = await invoice()
    await setSettings({ timbrado: "12345678" })
    const id = await invoice()
    expect((await sync()).error).toContain("timbrado 87654321")
    expect(await get(old)).toMatchObject({ status: "pendiente", signedXml: null, sifenMessage: expect.stringContaining("timbrado 87654321") })
    expect(await statusOf(id)).toBe("aprobado")
  })
  it("envía el XML firmado sin tocarlo y guarda la aprobación", async () => {
    const id = await invoice()
    await sync()
    const row = await get(id)
    expect(row).toMatchObject({ status: "aprobado", approvedAt: expect.any(Date) })
    expect(sent("document")[0].body).toContain(row.signedXml!.replace(/^<\?xml[^>]*\?>\s*/, ""))
    expect(await outcomes(id)).toEqual([["envio", "aceptado"]])
  })
  it("dos procesos a la vez no envían el documento dos veces", async () => {
    await invoice()
    await setSettings({ sifenSending: false }); await sync(); await setSettings({ sifenSending: true })
    await Promise.all([sync(), sync(), sync()])
    expect(sent("document")).toHaveLength(1)
  })
  it("si se perdió la respuesta, consulta antes de reenviar", async () => {
    const id = await invoice()
    sifen.loseReply = true
    expect((await sync()).error).toContain("tiempo agotado")
    expect(await statusOf(id)).toBe("pendiente")
    await sync()
    expect(sent("queryDocument")).toHaveLength(0)
    await expire(id)
    await sync()
    const row = await get(id)
    expect([row.status, localDateTime(row.approvedAt!)]).toEqual(["aprobado", sifen.known.get(row.cdc)])
    expect(sent("document")).toHaveLength(1)
  })
  it("con SIFEN caído corta en el primero y no pierde nada", async () => {
    const ids = await invoices(2)
    sifen.down = true
    expect((await sync()).error).toContain("ECONNRESET")
    expect(sifen.calls).toHaveLength(1)
    sifen.down = false
    await expire(ids[0])
    await sync()
    expect(await Promise.all(ids.map(statusOf))).toEqual(["aprobado", "aprobado"])
  })
  it("lo que quedó pendiente sale solo, sin esperar otra factura", async () => {
    const id = await invoice()
    sifen.down = true
    expect(await runTasks()).toEqual({ pending: 1, error: expect.stringContaining("ECONNRESET") })
    sifen.down = false
    // Recién reservado por el intento anterior: espera su turno
    expect(await runTasks()).toEqual({ pending: 1, error: null })
    await expire(id)
    expect(await runTasks()).toEqual({ pending: 0, error: null })
    expect(await statusOf(id)).toBe("aprobado")
  })
  it("un rechazo queda explicado, y se corrige con el mismo número y los datos de ahora", async () => {
    const id = await invoice(ANA)
    sifen.reject = true
    await sync()
    const before = await get(id)
    expect(before).toMatchObject({ status: "rechazado", sifenMessage: expect.stringContaining("1110 Timbrado inválido & vencido") })
    await expect(cancel(id)).rejects.toThrow("aprobada")
    sifen.reject = false
    await setSettings({ phone: "021999999" })
    await getDb().update(customers).set({ name: "Ana Benítez de Sosa", identity: "7654321" })
    await retryRejected(admin, id)
    expect(await get(id)).toMatchObject({ status: "aprobado", cdc: before.cdc, customerName: "Ana Benítez de Sosa", customerIdentity: "7654321", signedXml: expect.stringMatching(/<dTelEmi>021999999<.*<dNumIDRec>7654321</) })
    await expect(retryRejected(admin, id)).rejects.toThrow("rechazado")
  })
  it.each(["0160 XML Mal Formado.", "0100 Error Inesperado", "0161 Servidor de procesamiento momentáneamente sin respuesta", "0162 Servidor de procesamiento paralizado"])("una falla del servidor de SIFEN no rechaza la factura (%s)", async (failure) => {
    const connectionId = await connect({ name: "Ana" }), first = await separate(connectionId)
    sifen.failures = [failure]
    await sync()
    expect(await statusOf(first)).toBe("aprobado")
    const second = await separate(connectionId)
    sifen.failures = [failure, failure]
    expect((await sync()).error).toContain(failure.slice(0, 4))
    expect(await statusOf(second)).toBe("pendiente")
  })
  it("un error de formato verdadero sí la rechaza, y dice en qué dato está", async () => {
    const id = await invoice()
    sifen.results = ["0160 XML malformado [El valor x del elemento: dTelEmi es invalido]"]
    expect((await sync()).error).toBeNull()
    expect(await get(id)).toMatchObject({ status: "rechazado", sifenMessage: expect.stringContaining("dTelEmi") })
  })
  it.each([["0160 XML malformado: [El valor x del elemento: dTelEmi es invalido]", "rechazado"], ["0160 XML Mal Formado.", "pendiente"], ["0100 Error Inesperado", "pendiente"]])("por lote: lo que pase con una factura no frena a las demás (%s)", async (result, status) => {
    await setSettings({ sendMode: "lote" })
    const ids = await invoices(2)
    await sync()
    sifen.results = [result]
    expect((await sync()).error).toBeNull()
    expect(await get(ids[0])).toMatchObject({ status, sifenMessage: expect.stringContaining(result) })
    expect(await statusOf(ids[1])).toBe("aprobado")
  })
  it.each(["sincrono", "lote"] as const)("con el reloj adelantado la factura espera y sale sola (%s)", async (sendMode) => {
    await setSettings({ sendMode })
    const id = await invoice()
    sifen.behind = 10 * 60_000
    await sync(); await sync()
    const before = await get(id)
    expect(before).toMatchObject({ status: "pendiente", sifenMessage: expect.stringContaining("reloj") })
    // Diez minutos después, el mismo documento ya no está adelantado
    sifen.behind = 1000
    await expire(id)
    await sync(); await sync()
    expect(await get(id)).toMatchObject({ status: "aprobado", signedXml: before.signedXml })
  })
  it("no manda a producción un documento firmado para prueba, ni lo cuenta como atrasado", async () => {
    await invoice()
    await setSettings({ sifenSending: false }); await sync()
    expect(await pendingSummary()).toMatchObject({ count: 1 })
    await setSettings({ sifenSending: true, sifenProduction: true })
    await sync()
    expect(sifen.calls).toEqual([])
    expect(await pendingSummary()).toMatchObject({ count: 0, late: false })
  })
  it("en automático, pocas van de a una y muchas por lote", async () => {
    const connectionId = await connect({ name: "Ana" })
    for (const count of [2, 10]) {
      for (let index = 0; index < count; index++) await separate(connectionId)
      await sync()
    }
    expect([sent("document").length, sent("batch").length]).toEqual([2, 1])
  })
  it("en una vuelta firma y envía todo lo que haya, aunque no entre en un solo lote", async () => {
    const ids = await invoices(52)
    await sync()
    expect(new Set(await Promise.all(ids.map(statusOf)))).toEqual(new Set(["enviado"]))
    expect(sent("batch")).toHaveLength(2)
  })
  it("una nota espera a que se apruebe su factura", async () => {
    const id = await invoice(ANA)
    sifen.reject = true
    const noteId = await creditOf(id)
    await sync()
    expect([await statusOf(id), await statusOf(noteId)]).toEqual(["rechazado", "pendiente"])
    sifen.reject = false
    await retryRejected(admin, id)
    await sync()
    expect(await statusOf(noteId)).toBe("aprobado")
  })
  it("al corregir los datos del socio, la nota que esperaba a su factura sale con los mismos", async () => {
    const id = await invoice(ANA), noteId = await creditOf(id)
    sifen.reject = true
    await sync()
    expect((await get(noteId)).signedXml).toContain("<dNumIDRec>1234567<")
    sifen.reject = false
    await getDb().update(customers).set({ identity: "7654321" })
    await retryRejected(admin, id)
    await sync()
    expect(await get(noteId)).toMatchObject({ status: "aprobado", customerIdentity: "7654321", signedXml: expect.stringContaining("<dNumIDRec>7654321<") })
  })
  it("si una entidad del Estado se había cargado como empresa, al corregirla la factura y su nota salen como corresponde", async () => {
    const id = await invoice([0, "80069563-1"]), noteId = await creditOf(id), kinds = async () => Promise.all([id, noteId].map(async (id) => /<iTiOpe>(\d)</.exec((await get(id)).signedXml ?? "")?.[1]))
    sifen.reject = true
    await sync()
    expect(await kinds()).toEqual(["1", "1"])
    sifen.reject = false
    await getDb().update(customers).set({ kind: "estado", procurement: "CD-12001-27-152345", procurementOn: "2027-01-05" })
    await retryRejected(admin, id)
    await sync()
    expect(await kinds()).toEqual(["3", "3"])
    expect((await get(id)).signedXml).toContain("<dSecCont>0152345<")
  })
  it("por lote: espera el resultado y separa facturas de notas", async () => {
    await setSettings({ sendMode: "lote" })
    const ids = await invoices(2, ANA)
    sifen.batchReady = false
    await sync()
    expect(await get(ids[0])).toMatchObject({ status: "enviado", batchNumber: "9000" })
    expect(sifen.batches.get("9000")).toHaveLength(2)
    const noteId = await creditOf(ids[0])
    await sync()
    expect(await statusOf(ids[1])).toBe("enviado")
    sifen.batchReady = true
    await sync()
    expect(await statusOf(ids[1])).toBe("aprobado")
    expect((await get(noteId)).batchNumber).toBe("9001")
    expect(sent("batch")).toHaveLength(2)
  })
  it("lo que se anuló antes de enviarlo no sale nunca", async () => {
    const id = await invoice()
    await annulDocument(admin, { documentId: id, reason: "Mal cargada" })
    await sync()
    expect(sifen.calls).toEqual([])
    expect(await get(id)).toMatchObject({ status: "cancelado", signedXml: null })
  })
  it("cuenta lo que espera y lo rechazado, y avisa si algo lleva un día sin respuesta", async () => {
    const ids = await invoices(2)
    sifen.results = ["1110 Timbrado inválido"]
    await sync()
    expect(await pendingSummary()).toEqual({ count: 0, rejected: 1, oldest: null, late: false })
    sifen.down = true
    const third = await separate((await get(ids[0])).connectionId)
    await sync()
    expect(await pendingSummary()).toMatchObject({ count: 1, rejected: 1, late: false })
    await getDb().update(documents).set({ issuedAt: at("2027-02-27") }).where(eq(documents.id, third))
    expect(await pendingSummary()).toEqual({ count: 1, rejected: 1, oldest: at("2027-02-27"), late: true })
  })
})

describe("cancelar", () => {
  it("una mensual libera su lectura para facturarla de nuevo, y el evento viaja firmado", async () => {
    const { connectionId, id } = await exampleBill()
    await sync()
    await cancel(id)
    expect(await statusOf(id)).toBe("cancelado")
    expect((await getDb().select().from(readings).where(eq(readings.period, "2027-01")))[0].documentId).toBeNull()
    expect(await debtOf(id)).toMatchObject({ voidedAt: expect.any(Date), paid: 0 })
    expect((await previewBills({ period: "2027-01", connectionIds: [connectionId], day: "2027-02-14" })).rows).toMatchObject([{ total: 41_250, skip: null }])
    await expect(cancel(id)).rejects.toThrow("aprobada")
    const body = `<env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope"><env:Body>${sent("event")[0].body}</env:Body></env:Envelope>`
    expect(body).toContain('<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>')
    const pem = `-----BEGIN CERTIFICATE-----\n${/<X509Certificate>([^<]+)/.exec(body)![1].match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----`
    const verifier = new SignedXml({ publicCert: pem })
    verifier.loadSignature(/<Signature[\s\S]*<\/Signature>/.exec(body)![0])
    expect(verifier.checkSignature(body)).toBe(true)
    expect(body).toContain((await get(id)).cdc)
  })
  it("una al contado anula también su cobro", async () => {
    const id = await separate(await connect({ name: "Ana" }), { cash: { method: "efectivo", reference: "" } })
    await sync()
    await cancel(id)
    expect((await getDb().select().from(payments).where(eq(payments.documentId, id)))[0].voidedAt).toBeInstanceOf(Date)
  })
  it("una nota de débito deja de deberse, y tiene siete días", async () => {
    const id = await invoice(ANA), noteId = await debitOf(id)
    await sync(); await sync()
    await approvedAgo(noteId, 100)
    await cancel(noteId)
    expect([await statusOf(noteId), (await debtOf(noteId)).voidedAt]).toEqual(["cancelado", expect.any(Date)])
    expect(await debtOf(id)).toMatchObject({ voidedAt: null })
  })
  it("una nota de crédito no se cancela: se corrige con una de débito", async () => {
    const id = await invoice(ANA)
    await sync()
    const noteId = await creditOf(id)
    await sync()
    await expect(cancel(noteId)).rejects.toThrow("nota de débito")
    expect(sent("event")).toHaveLength(0)
  })
  it.each(["sincrono", "lote", "consulta"] as const)("se puede apenas se aprueba, aunque el reloj de la DNIT esté adelantado (%s)", async (mode) => {
    sifen.behind = -40_000
    if (mode === "lote") await setSettings({ sendMode: mode })
    const id = await invoice()
    if (mode === "consulta") { sifen.loseReply = true; await sync(); await expire(id) }
    await sync(); await sync()
    expect(await statusOf(id)).toBe("aprobado")
    await cancel(id)
    expect(await statusOf(id)).toBe("cancelado")
  })
  it("más tarde, se firma con el minuto de margen", async () => {
    const id = await invoice()
    await sync()
    const approvedAt = await approvedAgo(id, 1)
    await cancel(id)
    const signedAt = /<dFecFirma>([^<]*)/.exec(sent("event")[0].body)![1]
    expect(signedAt > approvedAt && signedAt <= localDateTime(new Date(Date.now() - 59_000))).toBe(true)
  })
  it("no le avisa a la DNIT si acá no se va a poder terminar", async () => {
    // La segunda factura cobró la mora de la primera
    const { first } = await exampleBill()
    await sync()
    await expect(cancel(first)).rejects.toThrow("Primero anulá")
    expect(sent("event")).toHaveLength(0)
    expect(await get(first)).toMatchObject({ status: "aprobado" })
    expect(await debtOf(first)).toMatchObject({ voidedAt: null, total: 30_600 })
  })
  it("si la DNIT aceptó la cancelación, se completa sin volver a enviarla", async () => {
    const id = await invoice()
    await sync()
    await getDb().insert(documentEvents).values({ documentId: id, cdc: (await get(id)).cdc, kind: "cancelacion", outcome: "aceptado", message: "" })
    await cancel(id)
    expect(await statusOf(id)).toBe("cancelado")
    expect(sent("event")).toHaveLength(0)
  })
  it("si se pierde la respuesta, al pedirla otra vez se completa", async () => {
    const id = await invoice()
    await sync()
    sifen.loseReply = true
    await expect(cancel(id)).rejects.toThrow("(tiempo agotado). Puede que la DNIT lo haya registrado igual: volvé a pedirlo")
    expect([await statusOf(id), (await debtOf(id)).voidedAt]).toEqual(["aprobado", null])
    await cancel(id)
    expect([await statusOf(id), (await debtOf(id)).voidedAt]).toEqual(["cancelado", expect.any(Date)])
    expect(await outcomes(id)).toEqual([["cancelacion", "aceptado"], ["cancelacion", "error"], ["envio", "aceptado"]])
    expect((await listEvents({ documentId: id })).rows[0]).toMatchObject({ message: expect.stringContaining("la DNIT ya tenía el evento"), user: "admin" })
  })
  it("pasadas las 48 horas solo se completa la que la DNIT registró a tiempo", async () => {
    const ids = await invoices(2)
    await sync()
    sifen.loseReply = true
    await expect(cancel(ids[0])).rejects.toThrow("tiempo agotado")
    for (const id of ids) await approvedAgo(id, 49)
    await cancel(ids[0])
    await expect(cancel(ids[1])).rejects.toThrow("48 horas")
    sifen.down = true
    await expect(cancel(ids[1])).rejects.toThrow("ECONNRESET")
    expect(await Promise.all(ids.map(statusOf))).toEqual(["cancelado", "aprobado"])
    expect(sent("event")).toHaveLength(1)
  })
  it("no manda eventos de una factura que la DNIT no tiene", async () => {
    const id = await invoice()
    await sync()
    sifen.known.clear()
    await expect(cancel(id)).rejects.toThrow("no tiene esta factura")
    await expect(nominateInvoice(admin, { documentId: id, type: 1, number: "1234567", name: "Juan Pérez", reason: "Lo pidió el socio" })).rejects.toThrow("no tiene esta factura")
    expect(sent("event")).toHaveLength(0)
  })
  it("respeta el rechazo de la DNIT y las notas emitidas sobre ella", async () => {
    const id = await invoice(ANA)
    await sync()
    sifen.rejectEvents = true
    await expect(cancel(id)).rejects.toThrow("no aceptó")
    expect([await statusOf(id), (await debtOf(id)).voidedAt]).toEqual(["aprobado", null])
    sifen.rejectEvents = false
    await creditOf(id)
    await expect(cancel(id)).rejects.toThrow("tiene una nota de crédito")
  })
})

describe("informar al comprador de una factura sin nombre", () => {
  const input = { type: 1, number: "1234567", name: "Juan Pérez", reason: "Lo pidió el socio" }

  it("una sola vez", async () => {
    const id = await invoice()
    await sync()
    await expect(nominateInvoice(admin, { ...input, documentId: id, number: "" })).rejects.toThrow("Cédula: revisá el número")
    await expect(nominateInvoice(admin, { ...input, documentId: id, type: -1 })).rejects.toThrow("Elegí el documento")
    await nominateInvoice(admin, { ...input, documentId: id, type: 0, number: "80069563-1" })
    expect(sent("event")[0].body).toMatch(/<rGEveNom>.*<dRucRec>80069563<.*<dDVRec>1</)
    expect((await detailOf(id)).nominated).toMatchObject({ customerName: "Juan Pérez", customerRuc: "80069563-1" })
    await expect(nominateInvoice(admin, { ...input, documentId: id })).rejects.toThrow("Ya se informó")
  })
  it.each([[0, "80069563-1", { customerRuc: "80069563-1", customerIdentity: null }], [2, "AB123456", { customerRuc: null, customerIdentityType: 2, customerIdentity: "AB123456" }]])("si se pierde la respuesta, vale el comprador que registró la DNIT (tipo %i)", async (type, number, buyer) => {
    const id = await invoice()
    await sync()
    sifen.loseReply = true
    await expect(nominateInvoice(admin, { ...input, documentId: id, type, number, name: "Peña & Hijos" })).rejects.toThrow("tiempo agotado")
    await nominateInvoice(admin, { ...input, documentId: id, number: "7654321", name: "Otra persona" })
    expect(await get(await creditOf(id))).toMatchObject({ customerName: "Peña & Hijos", ...buyer })
    expect((await listAudit({ page: 1 })).rows.find((row) => row.action === "factura.nominacion")).toMatchObject({ text: "Peña & Hijos" })
  })
  it.each([[0, "80069563-1", "<dRucRec>80069563<"], [1, "1234567", "<dNumIDRec>1234567<"], [2, "AB123456", "<dNumIDRec>AB123456<"]])("su nota de crédito sale con ese comprador (tipo %i)", async (type, number, expected) => {
    const id = await invoice()
    await sync()
    await expect(creditOf(id)).rejects.toThrow("documento del socio")
    await nominateInvoice(admin, { ...input, documentId: id, type, number })
    const noteId = await creditOf(id)
    await sync()
    expect(await get(noteId)).toMatchObject({ status: "aprobado", documentType: CREDIT_NOTE, customerName: "Juan Pérez", signedXml: expect.stringContaining(expected) })
  })
  it("si ya salió con el documento del socio, no hace falta", async () => {
    const id = await invoice(ANA)
    await sync()
    await expect(nominateInvoice(admin, { ...input, documentId: id })).rejects.toThrow("ya identifica")
  })
})

it("busca el RUC: con el número solo alcanza", async () => {
  expect(await lookupRuc("80069563-1")).toMatchObject({ name: "A & B S.A.", state: "ACTIVO" })
  expect((await lookupRuc("80.069.563"))!.ruc).toBe("80069563-1")
  expect(await lookupRuc("1234567-9")).toBeNull()
  await expect(lookupRuc("1234567-8")).rejects.toThrow("dígito verificador")
})
