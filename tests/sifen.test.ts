import { createHash } from "node:crypto"
import { SignedXml } from "xml-crypto"
import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { customers, documents } from "@/lib/db/schema"
import type { PaymentMethod } from "@/lib/domain/labels"
import { signXml } from "@/lib/sifen/signature"
import type { SifenConfig } from "@/lib/sifen/certificate"
import { buildXml } from "@/lib/sifen/xml"
import { bill, creditOf, debitOf, detailOf, exampleBill, lastOf, pay, separate } from "./bills"
import { testCertificate } from "./certificate"
import { base, connect, open, read, setSettings, useBoard, useMinimum } from "./helpers"
import { schemaErrors } from "./schema"

const config = (): SifenConfig => ({ ...testCertificate(), cscId: "0001", csc: "ABCD0000000000000000000000000000", production: false })
const xmlOf = async (documentId: number) => buildXml(await detailOf(documentId))
/** El XML, después de comprobar que firmado cumple el esquema oficial */
async function valid(documentId: number) {
  const xml = await xmlOf(documentId)
  expect(await schemaErrors(signXml(xml, config()).signedXml)).toEqual([])
  return xml
}
const text = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)<`).exec(xml)?.[1]
const value = (xml: string, name: string) => Number(text(xml, name) ?? NaN)
/** Los datos de cada línea */
const itemsOf = (xml: string) => xml.split("<gCamItem>").slice(1).map((item) => Object.fromEntries([...item.matchAll(/<(dDesProSer|cUniMed|dCantProSer|dPUniProSer|dTotOpeItem|iAfecIVA|dTasaIVA|dLiqIVAItem)>([^<]*)</g)].map(([, name, content]) => [name, content])))

describe("el XML de la factura del mes", () => {
  useBoard()

  it("exonerada: el saldo anterior va informado y fuera del total", async () => {
    const { id } = await exampleBill(), xml = await valid(id)
    expect(itemsOf(xml)).toMatchObject([
      { dDesProSer: "Plan Básico, hasta 15 m³", cUniMed: "77", dCantProSer: "1", iAfecIVA: "2" },
      { dDesProSer: "Excedente sobre 15 m³", cUniMed: "110", dCantProSer: "4", iAfecIVA: "2" },
      { dDesProSer: "Interés por pago fuera de término", cUniMed: "77", iAfecIVA: "2" },
      { dDesProSer: "Tasa ERSSAN (2 %)", cUniMed: "77", iAfecIVA: "3" },
    ])
    // Se declara lo que suman las líneas, lo que se redondeó y lo que se cobra
    expect(["dSubExo", "dSubExe", "dTotOpe", "dRedon", "dTotGralOpe", "dSalAnt"].map((name) => value(xml, name))).toEqual([40_453, 809, 41_262, 12, 41_250, 30_600])
    expect(xml).not.toMatch(/<dSub10>[1-9]|<dTotIVA>[1-9]/)
    // El período, el vencimiento y la cuenta van en los campos que SIFEN tiene para los servicios de todos los meses
    expect(xml).toMatch(/<gGrupAdi><dCiclo>Enero 2027<\/dCiclo><dFecIniC>2027-01-01<\/dFecIniC><dFecFinC>2027-01-31<\/dFecFinC><dVencPag>2027-03-01<\/dVencPag><dContrato>SC-0001<\/dContrato><dSalAnt>30600/)
    expect(xml).toMatch(/<iTipTra>2<.*<iIndPres>6<.*<iCondOpe>2<.*<dPlazoCre>15 días</)
    expect(xml).toMatch(/<dRucEm>80012345<.*<dNumIDRec>1234567<.*<dNomRec>Ana Benítez</)
    // Por qué no lleva IVA y qué se leyó, para quien reciba solo el XML
    expect(text(xml, "dInfoFisc")).toContain("Ley 6380/2019, art. 100")
    expect(text(xml, "dInfoEmi")).toBe("Medidor M-77. Lectura anterior 10, actual 29. Consumo: 19 m3")
  })
  it("gravada: declara el 10 % incluido en cada precio, y la tasa exenta", async () => {
    await setSettings({ vatRegime: "gravada" })
    const { id } = await exampleBill(), xml = await valid(id), { document } = await detailOf(id)
    expect(itemsOf(xml).map((item) => [item.iAfecIVA, item.dTasaIVA])).toEqual([["1", "10"], ["1", "10"], ["1", "10"], ["3", "0"]])
    expect(value(xml, "dTotGralOpe")).toBe(document.total)
    expect(value(xml, "dSub10")).toBe(document.taxed)
    expect(Math.abs(value(xml, "dTotIVA") - document.vat)).toBeLessThan(2)
    expect(xml).not.toContain("6380")
  })
  it("sin medidor no informa lecturas, y sin deuda no informa saldo anterior", async () => {
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    await open("2026-12")
    const xml = await valid(await bill(connectionId, "2026-12", "2026-12-28"))
    expect(xml).not.toMatch(/dSalAnt|dInfoEmi/)
    expect(value(xml, "dTotGralOpe")).toBe(35_700)
  })
  it("una lectura estimada lo dice", async () => {
    await useMinimum("piso")
    const connectionId = await connect({ name: "Ana Benítez", meter: "M-77" })
    await open("2026-12")
    await read(connectionId, 12)
    await bill(connectionId, "2026-12", "2026-12-28")
    await open("2027-01")
    const { estimateReading } = await import("@/lib/services/readings"), { admin } = await import("./helpers")
    await estimateReading(admin, { connectionId, reason: "sin acceso" })
    expect(text(await valid(await bill(connectionId, "2027-01", "2027-01-28")), "dInfoEmi")).toBe("Medidor M-77. Consumo estimado: 12 m3")
  })
  it("lo que se pagó por adelantado se informa como anticipo: una parte, o todo", async () => {
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    await pay(connectionId, 40_000, "2026-12-01")
    await open("2026-12")
    const covered = await valid(await bill(connectionId, "2026-12", "2026-12-28"))
    expect(covered).toMatch(/<iCondOpe>1<.*<iTiPago>11<.*<dMonTiPag>35700/)
    await open("2027-01")
    const partial = await valid(await bill(connectionId, "2027-01", "2027-01-28", "2027-02-20"))
    expect(partial).toMatch(/<iCondOpe>2<.*<iTiPago>11<.*<dMonTiPag>4300.*<dPlazoCre>23 días<.*<dMonEnt>4300/)
  })
})

describe("el XML de los demás comprobantes", () => {
  useBoard()

  it.each([
    ["efectivo", "", 1], ["transferencia", "998877", 5], ["cheque", "123456 Banco Continental", 2], ["tarjeta", "", 3], ["qr", "", 21],
  ] as [PaymentMethod, string, number][])("una factura al contado con %s", async (method, reference, code) => {
    const xml = await valid(await separate(await connect({ name: "Ana Benítez" }), { cash: { method, reference } }))
    expect(xml).toMatch(new RegExp(`<iIndPres>1<.*<iCondOpe>1<.*<iTiPago>${code}<.*<dMonTiPag>50000`))
    expect(xml).not.toContain("dVencPag")
    if (method === "cheque") expect(xml).toMatch(/<dNumCheq>00123456<\/dNumCheq><dBcoEmi>Banco Continental</)
  })
  it("al contado se paga lo redondeado; y la nota que la devuelve entera lleva el mismo redondeo", async () => {
    const connectionId = await connect({ name: "Ana Benítez", document: [1, "4567890"] }), id = await separate(connectionId, { amount: 107_437, cash: { method: "efectivo", reference: "" } }), xml = await valid(id)
    expect(["dTotOpe", "dRedon", "dTotGralOpe", "dMonTiPag"].map((name) => value(xml, name))).toEqual([107_437, 37, 107_400, 107_400])
    expect(signXml(xml, config()).qrUrl).toContain("&dTotGralOpe=107400&")
    const note = await valid(await creditOf(id, 107_437))
    expect(["dTotOpe", "dRedon", "dTotGralOpe"].map((name) => value(note, name))).toEqual([107_437, 37, 107_400])
  })
  it.each([
    ["una empresa", [0, "80069563-1"], /<iNatRec>1<.*<iTiOpe>1<.*<iTiContRec>2<.*<dRucRec>80069563<.*<dDVRec>1</],
    ["una persona con RUC", [0, "1234567-9"], /<iNatRec>1<.*<iTiOpe>2<.*<iTiContRec>1<.*<dRucRec>1234567</],
    ["cédula", [1, "4567890"], /<iNatRec>2<.*<iTipIDRec>1<.*<dNumIDRec>4567890</], ["pasaporte", [2, "AB123456"], /<iTipIDRec>2<.*<dNumIDRec>AB123456</],
    ["cédula extranjera", [3, "4567890"], /<iTipIDRec>3</], ["carnet de residencia", [4, "12345"], /<iTipIDRec>4</],
    ["sin documento", [-1, ""], /<iNatRec>2<.*<iTipIDRec>5<.*<dNumIDRec>0<.*<dNomRec>Sin Nombre</],
  ] as [string, [number, string], RegExp][])("un socio con %s", async (_, document, expected) => {
    expect(await valid(await separate(await connect({ name: "Pérez & Hijos <SRL> Ñandutí", document })))).toMatch(expected)
  })
  it("al Estado va como operación con el Estado, con el código de la contratación y el de cada cosa; su nota también", async () => {
    await setSettings({ dncpCode: "83101501-001" })
    const id = await separate(await connect({ name: "Escuela Básica 214", kind: "estado", document: [0, "80069563-1"], procurement: ["CD-12001-27-152345", "2027-01-05"] })), xml = await valid(id)
    expect(xml).toMatch(/<iNatRec>1<.*<iTiOpe>3<.*<iTiContRec>2<.*<dRucRec>80069563</)
    expect(xml).toContain("<gCompPub><dModCont>CD</dModCont><dEntCont>12001</dEntCont><dAnoCont>27</dAnoCont><dSecCont>0152345</dSecCont><dFeCodCont>2027-01-05</dFeCodCont></gCompPub>")
    expect(xml).toContain("<dDncpG>83101501</dDncpG><dDncpE>001</dDncpE>")
    const note = await valid(await creditOf(id))
    expect(note).toMatch(/<iTiOpe>3<.*<dDncpG>83101501</)
    for (const sent of [xml, note]) expect(sent).not.toContain("dGtin")
    expect(note).not.toContain("gCompPub")
  })
  it("sin el código de la contratación sale con uno genérico; y lo que cambie en el socio no toca lo emitido", async () => {
    const connectionId = await connect({ name: "Escuela Básica 214", kind: "estado", document: [0, "80069563-1"] }), id = await separate(connectionId), xml = await valid(id)
    // Un día antes de la factura: la DNIT rechaza un código con fecha posterior
    expect(xml).toMatch(/<iTiOpe>3<.*<gCompPub><dModCont>\w\w<.*<dFeCodCont>2027-02-28</)
    await getDb().update(customers).set({ kind: "juridica" })
    expect(await xmlOf(id)).toContain("<iTiOpe>3<")
    const other = await valid(await separate(connectionId))
    expect(other).toContain("<iTiOpe>1<")
    expect(other).not.toMatch(/gCompPub|dDncp/)
  })
  it("nombres y descripciones con &, <, comillas o muy cortos no rompen nada", async () => {
    await setSettings({ name: "Junta «Ñu Porã» & Asociados", legalName: "JUNTA <ÑU PORÃ> & ASOC.", address: "Calle 1 & 2, \"km 20\"" })
    const xml = await valid(await separate(await connect({ name: "Pérez & Hijos <SRL>", document: [1, "4567890"] }), { note: "caño de ½\" & <llave>\n  de paso" }))
    expect(text(xml, "dNomRec")).toBe("Pérez &amp; Hijos SRL")
    expect(text(xml, "dDesProSer")).toBe("Visita técnica: caño de ½\" &amp; llave de paso")
    expect(text(await valid(await separate(await connect({ name: "Paz", document: [1, "4567891"] }))), "dNomRec")).toBe("Paz.")
  })
  it("la nota de crédito y la de débito llevan su motivo y el CDC de la factura", async () => {
    const connectionId = await connect({ name: "Ana Benítez", document: [1, "4567890"] }), invoice = await separate(connectionId), { cdc } = (await detailOf(invoice)).document
    const credit = await valid(await creditOf(invoice)), debit = await valid(await debitOf(invoice))
    expect(credit).toMatch(new RegExp(`<iTiDE>5<.*<dNumIDRec>4567890<.*<gCamNCDE><iMotEmi>1</iMotEmi><dDesMotEmi>Devolución y Ajuste de precios<.*<dTotGralOpe>10000<.*<gCamDEAsoc><iTipDocAso>1<.*<dCdCDERef>${cdc}<`))
    expect(debit).toMatch(new RegExp(`<iTiDE>6<.*<gCamNCDE><iMotEmi>7</iMotEmi><dDesMotEmi>Recupero de gasto<.*<dTotGralOpe>20000<.*<dCdCDERef>${cdc}<`))
    for (const xml of [credit, debit]) expect(xml).not.toMatch(/<gCamCond>|<gGrupAdi>/)
  })
  it("sale con la hora de Paraguay y con una firma un minuto atrás, que la DNIT no ve adelantada", async () => {
    const xml = await xmlOf(await separate(await connect({ name: "Ana Benítez" })))
    expect(text(xml, "dFeEmiDE")).toBe("2027-03-01T12:00:00")
    expect(text(xml, "dFecFirma")).toBe("2027-03-01T11:59:00")
  })
  it("explica qué falta o qué cambió", async () => {
    const id = await separate(await connect({ name: "Ana Benítez" }))
    await setSettings({ phone: "", activityCode: "" })
    await expect(xmlOf(id)).rejects.toThrow("código de actividad económica, teléfono")
    await setSettings({ phone: "021555123", activityCode: "36000", ruc: "80069563", dv: 1 })
    await expect(xmlOf(id)).rejects.toThrow("CDC")
    await setSettings({ ruc: "80012345", dv: 0, timbrado: "87654321" })
    await expect(xmlOf(id)).rejects.toThrow("timbrado 12345678")
  })
  it("los números que se imprimen son los que se declaran", async () => {
    const id = await separate(await connect({ name: "Ana Benítez" })), xml = await xmlOf(id), [row] = await getDb().select().from(documents).where(eq(documents.id, id))
    expect(xml).toContain(`<DE Id="${row.cdc}">`)
    expect(["dNumTim", "dEst", "dPunExp", "dNumDoc", "dFeIniT"].map((name) => text(xml, name))).toEqual(["12345678", "001", "001", "0000001", "2026-01-01"])
    expect(await lastOf(row.connectionId)).toMatchObject({ id, number: 1 })
  })
})

describe("firma", () => {
  useBoard()

  it("se verifica, y deja de valer si cambia un importe", async () => {
    const { signedXml } = signXml(await xmlOf(await separate(await connect({ name: "Ana Benítez" }))), config())
    const check = (xml: string) => {
      const signature = /<Signature[\s\S]*<\/Signature>/.exec(xml)![0]
      const pem = `-----BEGIN CERTIFICATE-----\n${/<X509Certificate>([^<]+)/.exec(xml)![1].match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----`
      const verifier = new SignedXml({ publicCert: pem })
      verifier.loadSignature(signature)
      try { return verifier.checkSignature(xml) } catch { return false }
    }
    expect(check(signedXml)).toBe(true)
    expect(check(signedXml.replace("<dTotGralOpe>50000", "<dTotGralOpe>5000"))).toBe(false)
  })
  it("el QR se arma con el código secreto, sin mostrarlo", async () => {
    const xml = await xmlOf(await separate(await connect({ name: "Ana Benítez" }))), { qrUrl } = signXml(xml, config())
    const [query, hash] = qrUrl.split("/qr?")[1].split("&cHashQR=")
    expect(qrUrl).toContain("consultas-test")
    expect(query).toContain("cItems=1")
    expect(qrUrl).not.toContain(config().csc)
    expect(hash).toBe(createHash("sha256").update(query + config().csc).digest("hex"))
    expect(signXml(xml, { ...config(), production: true }).qrUrl).toMatch(/^https:\/\/ekuatia\.set\.gov\.py\/consultas\/qr\?/)
  })
  it("una contraseña que no es la del certificado se explica", () => {
    expect(() => signXml("<x/>", { ...config(), password: "mala" })).toThrow("contraseña")
  })
})
