import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { documents } from "@/lib/db/schema"
import { DEBIT_NOTE, CREDIT_NOTE, INVOICE } from "@/lib/domain/labels"
import { spacedCdc } from "@/lib/domain/fiscal"
import { installMeter } from "@/lib/services/meters"
import { estimateReading } from "@/lib/services/readings"
import { saveSifenAccess } from "@/lib/services/settings"
import { cancelDocument } from "@/lib/services/transmission"
import { buildKude, buildKudes } from "@/lib/sifen/kude"
import { kudeContent } from "@/lib/sifen/kude-content"
import type { Service } from "@/lib/sifen/transport"
import { bill, creditOf, debitOf, detailOf, exampleBill, finesOf, pay, separate, useFine } from "./bills"
import { sync, useSifen } from "./dnit"
import { admin, base, connect, open, read as measure, setSettings } from "./helpers"
import { flat, readPages } from "./pdf"

vi.mock("@/lib/sifen/transport", async (original) => ({ ...(await original<object>()), post: async (service: Service, body: string) => (await import("./dnit")).fakePost(service, body) }))

useSifen()

const pagesOf = async (id: number) => readPages(await buildKude(await detailOf(id), "a4"))
const textOf = async (id: number) => flat((await pagesOf(id)).flatMap((page) => page.texts))
const images = (pdf: Buffer) => pdf.toString("latin1").match(/\/Subtype \/Image/g)?.length ?? 0
/** Un cuadrado rojo de 1 × 1, sin transparencia */
const logo = { type: "image/png", data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64") }
const info = { paymentPlaces: "Oficina de la junta, de 7 a 13 h", claims: "Tel. 021 555 123", erssanContact: "ERSSAN, Tel. 021 000 000", invoiceMessage: "Asamblea el 15 de marzo" }

describe("factura impresa del mes", () => {
  it("dice todo lo que pide el Reglamento de Calidad (art. 76)", async () => {
    await setSettings(info)
    const { id } = await exampleBill(), text = await textOf(id)
    const required: [string, string[]][] = [
      ["1. quién presta el servicio", ["JUNTA DE SANEAMIENTO SAN CARLOS", "Junta San Carlos", "Ruta 1 km 20", "021555123"]],
      ["2. el socio y su medidor", ["Ana Benítez", "Cédula 1234567", "SC-0001", "M-77", "Calle 1", "Centro", "Residencial"]],
      ["3. el período y sus días", ["Enero 2027", "del 01/01/2027 al 31/01/2027", "31 días"]],
      ["4. las lecturas y el consumo", ["Lectura anterior 10", "Lectura actual 29", "Consumo 19 m³"]],
      ["5 y 6. los precios y lo consumido", ["PLAN Plan Básico, hasta 15 m³ UNI 1 30.000 0 30.000 0 0", "EXCEDENTE Excedente sobre 15 m³ m³ 4 2.500 0 10.000 0 0"]],
      ["7. el motivo de los otros conceptos", ["Interés por pago fuera de término", "Reglamento de Calidad, art. 78"]],
      ["8. impuestos y tasas, con su porcentaje", ["Tasa ERSSAN (2 %)", "Ley 1614/2000, art. 22", "Exonerado de IVA: Ley 6380/2019, art. 100, num. 5"]],
      ["9. el vencimiento", ["Vence el 01/03/2027"]],
      ["10. dónde pagar", [info.paymentPlaces]],
      ["11. cómo pagar después", ["Si paga después del vencimiento", "18 % anual"]],
      ["12. el saldo anterior", ["Saldo anterior 30.600", "001-001-0000001, venció el 15/01/2027: Gs. 30.600"]],
      ["14. dónde reclamar", [info.claims]],
      ["15. ERSSAN", ["segunda instancia", info.erssanContact]],
      ["16. otras informaciones", [info.invoiceMessage]],
    ]
    for (const [name, parts] of required) for (const part of parts) expect(text, name).toContain(part)
  })
  it("el saldo anterior se suma recién para pagar: no entra en el total ni lleva otra vez IVA o tasa", async () => {
    const { id } = await exampleBill(), text = await textOf(id)
    expect(text).toContain("Redondeo (Resolución SEDECO 1670/2022) -12 Total de la operación Gs. 41.250")
    expect(text).toContain("cuarenta y un mil doscientos cincuenta guaraníes")
    expect(text).toMatch(/Esta factura 41\.250 Saldo anterior 30\.600 .*TOTAL A PAGAR Gs\. 71\.850/)
    expect(text).toContain("ya se facturó: no vuelve a pagar IVA ni tasa ERSSAN")
  })
  it("la multa por falta de pago figura aparte del saldo anterior, y su factura dice que ya está sumada en la del mes", async () => {
    await setSettings({ lateRate: 0 })
    await useFine()
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    expect(await textOf(await bill(connectionId, "2026-12", "2026-12-31", "2027-01-15"))).toContain("Por cada factura que quede sin pagar se cobra además una multa de Gs. 5.000")
    await open("2027-01")
    const text = await textOf(await bill(connectionId, "2027-01", "2027-01-31", "2027-02-15"))
    expect(text).toMatch(/Esta factura 35\.700 Saldo anterior 35\.700 Multas por falta de pago 5\.000 .*TOTAL A PAGAR Gs\. 76\.400/)
    expect(text).toContain("Multas: 001-001-0000002")
    expect(await textOf((await finesOf(connectionId))[0].id)).toMatch(/Multa por falta de pago: factura 001-001-0000001 .*Ya está sumada en el total a pagar de la factura de Enero 2027/)
  })
  it("dice con cuántas facturas se corta y con cuánto aviso, en singular si es una", async () => {
    await setSettings({ warnInvoices: 1, cutInvoices: 1, cutNoticeDays: 1 })
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    const id = await bill(connectionId, "2026-12", "2026-12-31")
    expect(await textOf(id)).toContain("Con 1 factura vencida se puede cortar el servicio, con un aviso de 1 día.")
    await setSettings({ cutNoticeDays: 0 })
    expect(await textOf(id)).toMatch(/Con 1 factura vencida se puede cortar el servicio\.(?! con)/)
  })
  it("sin redondeo no lo nombra", async () => {
    expect(await textOf((await exampleBill()).first)).not.toContain("Redondeo")
  })
  it("un saldo anterior que todavía no venció no figura como vencido", async () => {
    const connectionId = await connect({ name: "Ana" })
    await open("2026-12")
    await measure(connectionId, 10)
    await bill(connectionId, "2026-12", "2027-01-02", "2027-01-15")
    await open("2027-01")
    await measure(connectionId, 20)
    expect(await textOf(await bill(connectionId, "2027-01", "2027-01-15", "2027-01-31"))).toContain("001-001-0000001, vence el 15/01/2027: Gs. 30.600")
  })
  it("lleva la denominación oficial, el timbrado, el CDC, el QR y dónde consultarlo", async () => {
    const { id } = await exampleBill()
    await sync()
    const { document } = await detailOf(id), [page, ...others] = await pagesOf(id), text = flat(page.texts)
    expect([others, page.image]).toEqual([[], true])
    for (const part of ["KuDE de Factura Electrónica", "RUC: 80012345-0", "Timbrado N.º 12345678", "Inicio de vigencia: 01/01/2026", "001-001-0000002", spacedCdc(document.cdc), "https://ekuatia.set.gov.py/consultas-test/", "representación gráfica de un documento electrónico (XML)", "ambiente de prueba: sin validez fiscal", "Crédito", "Guaraníes"]) expect(text).toContain(part)
  })
  it("el inicio del timbrado es el que se firmó, aunque después se cambie", async () => {
    const { id } = await exampleBill()
    await sync()
    await setSettings({ timbrado: "87654321", timbradoStart: "2027-02-01" })
    expect(await textOf(id)).toMatch(/Timbrado N.º 12345678 Inicio de vigencia: 01\/01\/2026/)
  })
  it("muestra lo que se consumió en los meses anteriores", async () => {
    const { id } = await exampleBill()
    expect(kudeContent(await detailOf(id)).consumption!.history).toEqual([{ label: "dic 26", m3: 10 }, { label: "ene 27", m3: 19 }])
    expect(await textOf(id)).toMatch(/dic 26.*ene 27/)
  })
  it("una lectura estimada lo dice, sin inventar una lectura actual", async () => {
    const connectionId = await connect({ name: "Ana", meter: "M-5" })
    await open("2026-12")
    await measure(connectionId, 10)
    await bill(connectionId, "2026-12", "2026-12-31")
    await open("2027-01")
    await estimateReading(admin, { connectionId, reason: "sin acceso" })
    const text = await textOf(await bill(connectionId, "2027-01", "2027-02-14"))
    expect(text).toContain("Consumo estimado")
    expect(text).toContain("Lectura actual sin leer")
    expect(text).not.toMatch(/null|undefined/)
  })
  it("de lo estimado dice si se va a ajustar o si queda así (Reglamento de Calidad, art. 68)", async () => {
    const connectionId = await connect({ name: "Ana", meter: "M-5", billedFrom: "2026-10" })
    const printed = async (period: string, on: string) => textOf(await bill(connectionId, period, on))
    await open("2026-10")
    await estimateReading(admin, { connectionId, reason: "sin acceso", m3: 10 })
    expect(await printed("2026-10", "2026-10-31")).toMatch(/Consumo estimado 10 m³ Se ajusta cuando se pueda leer/)
    await open("2026-11")
    await estimateReading(admin, { connectionId, reason: "sin acceso", m3: 10 })
    await open("2026-12")
    await measure(connectionId, 36)
    // Noviembre se emite cuando ya se sabe: 36 m³ entre tres meses
    expect(await printed("2026-11", "2026-12-30")).toMatch(/Consumo estimado 12 m³ Es la parte de este mes en lo que marcó después/)
    await printed("2026-12", "2026-12-31")
    await open("2027-01")
    await estimateReading(admin, { connectionId, reason: "medidor averiado", m3: 9 })
    expect(await printed("2027-01", "2027-01-31")).toMatch(/Consumo estimado 9 m³ Es definitivo/)
  })
  it("sin medidor dice que es una cuota fija, sin lecturas ni gráfico", async () => {
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    const id = await bill(connectionId, "2026-12", "2026-12-31"), text = await textOf(id)
    expect(text).toContain("Cuota fija, sin medidor")
    expect(text).toMatch(/Diciembre 2026.*31 días/)
    expect(text).not.toMatch(/Lectura|Medidor|Saldo anterior/)
    expect(kudeContent(await detailOf(id)).consumption!.history).toEqual([])
  })
  it("en los primeros meses con medidor informa cuánto sería por lo que marcó (art. 69)", async () => {
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    await installMeter(admin, { connectionId, planId: base.meteredId, meterNumber: "N-1", initialReading: 0, installedOn: "2026-12-01" })
    await measure(connectionId, 30)
    const text = await textOf(await bill(connectionId, "2026-12", "2026-12-31"))
    expect(text).toContain("Plan Sin medidor, importe fijo")
    expect(text).toMatch(/Medidor nuevo.*30 m³.*sería de Gs\. 68\.850.*art\. 69/)
    await open("2027-01")
    await measure(connectionId, 40)
    expect(await textOf(await bill(connectionId, "2027-01", "2027-01-31"))).not.toContain("Medidor nuevo")
  })
  it("lo que el socio tenía a favor se descuenta del total a pagar", async () => {
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await pay(connectionId, 10_000, "2026-12-10")
    await open("2026-12")
    expect(await textOf(await bill(connectionId, "2026-12", "2026-12-31"))).toMatch(/Esta factura 35\.700 Saldo a favor -10\.000 .*TOTAL A PAGAR Gs\. 25\.700/)
  })
  it("gravada: cada importe en su columna, con la liquidación del IVA", async () => {
    await setSettings({ vatRegime: "gravada" })
    const connectionId = await connect({ name: "Ana", planId: base.fixedId })
    await open("2026-12")
    const text = await textOf(await bill(connectionId, "2026-12", "2026-12-31"))
    expect(text).toContain("PLAN Plan Sin medidor, importe fijo UNI 1 35.000 0 0 0 35.000")
    expect(text).toContain("ERSSAN Tasa ERSSAN (2 %) UNI 1 636 0 636 0 0")
    expect(text).toContain("Liquidación del IVA 5 %: 0 · 10 %: 3.182 · Total: 3.182")
    expect(text).not.toContain("Exonerado")
  })
})

describe("los demás comprobantes", () => {
  it("una factura al contado dice cómo se pagó, y no pide pagar nada", async () => {
    await setSettings(info)
    const text = await textOf(await separate(await connect({ name: "Ana" }), { cash: { method: "transferencia", reference: "Op. 778899" }, note: "conexión nueva" }))
    for (const part of ["Contado", "Transferencia bancaria (Op. 778899)", "Visita técnica: conexión nueva", "Sin informar", info.claims]) expect(text).toContain(part)
    expect(text).not.toMatch(/TOTAL A PAGAR|Vence|Si paga después|Lectura|Oficina de la junta/)
  })
  it("las notas dicen el motivo y qué factura corrigen", async () => {
    const id = await separate(await connect({ name: "Ana", document: [1, "1234567"] })), { document } = await detailOf(id)
    const notes = { [CREDIT_NOTE]: await creditOf(id), [DEBIT_NOTE]: await debitOf(id) }
    for (const [type, name, reason] of [[CREDIT_NOTE, "Nota de Crédito Electrónica", "Devolución y Ajuste de precios"], [DEBIT_NOTE, "Nota de Débito Electrónica", "Recupero de gasto"]] as const) {
      const text = await textOf(notes[type])
      for (const part of [`KuDE de ${name}`, `Motivo ${reason}`, "Factura asociada 001-001-0000001", spacedCdc(document.cdc)]) expect(text, name).toContain(part)
      expect(text, name).not.toMatch(/Condición/)
    }
    // Una de débito se paga; una de crédito, no
    expect(await textOf(notes[DEBIT_NOTE])).toContain("Vence el 30/06/2027")
    expect(await textOf(notes[CREDIT_NOTE])).not.toMatch(/Vence|TOTAL A PAGAR/)
  })
  it("si no tiene validez, lo dice", async () => {
    const id = await separate(await connect({ name: "Ana" }))
    await setSettings({ sifenSending: false }); await sync()
    expect(await textOf(id)).toContain("todavía no lo aprobó la DNIT")
    await getDb().update(documents).set({ status: "rechazado" }).where(eq(documents.id, id))
    expect(await textOf(id)).toContain("RECHAZADO POR LA DNIT: SIN VALIDEZ")
    await getDb().update(documents).set({ status: "pendiente" }).where(eq(documents.id, id))
    await setSettings({ sifenSending: true }); await sync()
    await cancelDocument(admin, { documentId: id, reason: "Error de carga" })
    expect(await textOf(id)).toContain("COMPROBANTE CANCELADO")
    await saveSifenAccess(admin, null)
    const [other] = await pagesOf(await separate(await connect({ name: "Luis" })))
    expect(flat(other.texts)).toContain("Sin firmar: no tiene validez fiscal")
    expect(other.image).toBe(false)
  })
})

describe("formas de imprimir", () => {
  it("el logo va una sola vez en el archivo, aunque sean varias facturas", async () => {
    const { first, id } = await exampleBill()
    await sync()
    const details = [await detailOf(first), await detailOf(id)]
    expect([images(await buildKude(details[1], "a4")), images(await buildKude(details[1], "a4", logo))]).toEqual([1, 2])
    const pdf = await buildKudes(details, logo), pages = readPages(pdf)
    expect(images(pdf)).toBe(3)
    expect(pages.map((page) => flat(page.texts).match(/001-001-000000\d/)![0])).toEqual(["001-001-0000001", "001-001-0000002"])
  })
  it("con varias hojas, cada una lleva el número, el QR, el CDC y su orden, y el total va una sola vez", async () => {
    const { id } = await exampleBill()
    await sync()
    const detail = await detailOf(id), pages = readPages(await buildKude({ ...detail, lines: Array.from({ length: 90 }, () => detail.lines[0]) }, "a4"))
    expect(pages.length).toBeGreaterThan(2)
    pages.forEach(({ texts, image }, index) => {
      const text = flat(texts)
      expect([image, texts.includes(`${index + 1}/${pages.length}`), text.includes(spacedCdc(detail.document.cdc)), text.includes("001-001-0000002")]).toEqual([true, true, true, true])
    })
    expect(pages.filter(({ texts }) => flat(texts).includes("Total de la operación"))).toHaveLength(1)
    expect(pages.flatMap((page) => page.texts).filter((text) => text === "Plan Básico, hasta 15 m³")).toHaveLength(90)
  })
  it("el rollo de 80 mm es para facturas; una nota sale en hoja", async () => {
    const { id } = await exampleBill(), noteId = await creditOf(id)
    const print = async (documentId: number) => { const pdf = await buildKude(await detailOf(documentId), "ticket", logo); return { width: Number(/\/MediaBox \[0 0 ([\d.]+)/.exec(pdf.toString("latin1"))![1]), pages: readPages(pdf) } }
    const ticket = await print(id), text = flat(ticket.pages[0].texts)
    expect([ticket.width, ticket.pages.length, (await print(noteId)).width]).toEqual([expect.closeTo(226.77, 1), 1, expect.closeTo(595.28, 1)])
    for (const part of ["KuDE de Factura Electrónica 001-001-0000002", "Consumo 19 m³", "Redondeo (SEDECO) -12 Total de la operación Gs. 41.250", "TOTAL A PAGAR 71.850", "Vence el 01/03/2027", spacedCdc((await detailOf(id)).document.cdc)]) expect(text).toContain(part)
  })
  it("las letras del guaraní que la tipografía no tiene salen sin su acento, no como otras", async () => {
    const id = await separate(await connect({ name: "Yvy Marãeʼỹ Ñemitỹ" }), { note: "cambio → nuevo" })
    const text = await textOf(id)
    expect(text).toContain("Yvy Marãe'y Ñemity")
    expect(text).toContain("cambio nuevo")
  })
  it("cada tipo tiene su nombre oficial", async () => {
    const id = await separate(await connect({ name: "Ana", document: [1, "1234567"] }))
    expect(kudeContent(await detailOf(id))).toMatchObject({ name: "Factura Electrónica", number: "001-001-0000001" })
    expect((await detailOf(id)).document.documentType).toBe(INVOICE)
  })
})
