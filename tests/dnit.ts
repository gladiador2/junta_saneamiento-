import JSZip from "jszip"
import { eq } from "drizzle-orm"
import { beforeEach } from "vitest"
import { getDb } from "@/lib/db"
import { documents } from "@/lib/db/schema"
import { localDateTime } from "@/lib/domain/dates"
import { saveSifenAccess } from "@/lib/services/settings"
import { syncDocuments } from "@/lib/services/transmission"
import { SifenUnavailable, type Service } from "@/lib/sifen/transport"
import { testCertificate } from "./certificate"
import { admin, setSettings, useBoard } from "./helpers"

/** SIFEN simulado: recuerda los documentos, a qué hora los aprobó y sus eventos, y rechaza los repetidos, como el real. `behind` es lo que atrasa su reloj, en ms; `failures`, lo que contesta antes de volver a andar; `results`, lo que dice de cada documento, y `taxpayers`, los RUC que conoce. */
const fresh = () => ({ behind: 1000, known: new Map<string, string>(), events: new Map<string, string>(), calls: [] as { service: Service; body: string }[], reject: false, rejectEvents: false, down: false, failures: [] as string[], results: [] as string[], loseReply: false, batchReady: true, batches: new Map<string, string[][]>(), processed: new Map<string, string>(), taxpayers: new Map([["80069563", { name: "A & B S.A.", state: "ACTIVO" }]]) })
export const sifen = fresh()
const soap = (body: string) => `<?xml version="1.0"?><env:Envelope xmlns:env="x"><env:Body>${body}</env:Body></env:Envelope>`
const state = (cdc: string, ok: boolean, code: string, text: string) => `<ns2:id>${cdc}</ns2:id><ns2:dEstRes>${ok ? "Aprobado" : "Rechazado"}</ns2:dEstRes><ns2:dProtAut>${ok ? 77 : 0}</ns2:dProtAut><ns2:gResProc><ns2:dCodRes>${code}</ns2:dCodRes><ns2:dMsgRes>${text}</ns2:dMsgRes></ns2:gResProc>`
const clock = (earlier = 0) => localDateTime(new Date(Date.now() - sifen.behind - earlier)), processed = (at: string) => `<ns2:dFecProc>${at}-03:00</ns2:dFecProc>`
function receive([, cdc, signedAt]: string[]) {
  if (signedAt > clock()) return state(cdc, false, "1004", "La fecha y hora de la firma digital es adelantada")
  const result = sifen.results.shift()
  if (result) return state(cdc, false, result.slice(0, 4), result.slice(5))
  if (sifen.reject) return state(cdc, false, "1110", "Timbrado inv&#225;lido &amp; vencido")
  if (sifen.known.has(cdc)) return state(cdc, false, "1001", "CDC duplicado")
  sifen.known.set(cdc, clock())
  return state(cdc, true, "0260", "Autorización satisfactoria")
}
const signed = /<DE Id="(\d{44})"[^]*?<dFecFirma>([^<]*)/
const repeated: Record<string, [string, string]> = {
  rGeVeCan: ["4003", "CDC ya se encuentra con el mismo evento solicitado"], rGeVeInu: ["4066", "Existe número inutilizado en el rango solicitado"],
  rGEveNom: ["4453", "El CDC del DTE informado ya cuenta con un evento previo de nominación de factura electrónica"],
}
/** El XML que la DNIT devuelve dentro de otro */
const nested = (xml: string) => xml.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/[^\x00-\x7f]/g, (letter) => `&#${letter.codePointAt(0)};`)
export async function fakePost(service: Service, body: string) {
  sifen.calls.push({ service, body })
  if (sifen.down) throw new SifenUnavailable("No hubo respuesta de SIFEN (ECONNRESET)")
  const failure = sifen.failures.shift()
  if (failure) return soap(`<ns2:rRetEnviDe><ns2:rProtDe><ns2:dEstRes>Rechazado</ns2:dEstRes><ns2:gResProc><ns2:dCodRes>${failure.slice(0, 4)}</ns2:dCodRes><ns2:dMsgRes>${failure.slice(5)}</ns2:dMsgRes></ns2:gResProc></ns2:rProtDe></ns2:rRetEnviDe>`)
  const lose = <T>(reply: T) => { if (sifen.loseReply) { sifen.loseReply = false; throw new SifenUnavailable("No hubo respuesta de SIFEN (tiempo agotado)") } return reply }
  // Reglas vistas en el ambiente de prueba real
  if (body.includes("<iTiDE>5<") && /<dNumIDRec>0</.test(body)) return soap(`<ns2:rRetEnviDe><ns2:rProtDe>${state("0", false, "1331", "El adquiriente no se encuentra identificado")}</ns2:rProtDe></ns2:rRetEnviDe>`)
  if (/<rGEveNom>.*<iNatRec>1<.*<iTiOpe>2</.test(body)) return soap(`<ns2:r>${state("0", false, "4475", "Naturaleza del receptor incorrecto")}</ns2:r>`)
  if (service === "document") return lose(soap(`<ns2:rRetEnviDe><ns2:rProtDe>${processed(clock())}${receive(signed.exec(body)!)}</ns2:rProtDe></ns2:rRetEnviDe>`))
  // Contesta la hora en que aprobó el documento, no la de la consulta
  const cdc = /<(?:dCDC|Id)>(\d{44})</.exec(body)?.[1] ?? "", approvedAt = sifen.known.get(cdc)
  if (service === "queryDocument") {
    const events = [...sifen.events].filter(([key]) => key.endsWith(cdc)).map(([, xml]) => `<rContEv><xEvento><rGesEve><rEve Id="1"><gGroupTiEvt>${xml}</gGroupTiEvt></rEve></rGesEve></xEvento></rContEv>`)
    return soap(`<ns2:r>${processed(approvedAt ?? clock())}<ns2:dCodRes>${approvedAt ? "0422" : "0420"}</ns2:dCodRes><ns2:dMsgRes>x</ns2:dMsgRes>${approvedAt ? `<ns2:xContenDE>${nested(`<rDE><DE Id="${cdc}"><gDatRec><dNumIDRec>0</dNumIDRec><dNomRec>Sin Nombre</dNomRec></gDatRec></DE></rDE><xContEv>${events.join("")}</xContEv>`)}</ns2:xContenDE>` : ""}</ns2:r>`)
  }
  if (service === "batch") {
    const xml = await (await JSZip.loadAsync(/<xDE>([^<]+)/.exec(body)![1], { base64: true })).file("xml_file.xml")!.async("string")
    const number = String(9000 + sifen.batches.size)
    sifen.batches.set(number, [...xml.matchAll(new RegExp(signed, "g"))])
    return soap(`<ns2:rResEnviLoteDe><ns2:dCodRes>0300</ns2:dCodRes><ns2:dMsgRes>Lote recibido</ns2:dMsgRes><ns2:dProtConsLote>${number}</ns2:dProtConsLote></ns2:rResEnviLoteDe>`)
  }
  if (service === "queryBatch") {
    if (!sifen.batchReady) return soap("<ns2:r><ns2:dCodResLot>0361</ns2:dCodResLot><ns2:dMsgResLot>En proceso</ns2:dMsgResLot></ns2:r>")
    const number = /<dProtConsLote>(\d+)/.exec(body)![1]
    // Un lote se procesa una sola vez: volver a consultarlo contesta lo mismo. Su hora es la de cuando empezó, anterior a la de cada documento
    if (!sifen.processed.has(number)) sifen.processed.set(number, `${processed(clock(2000))}<ns2:dCodResLot>0362</ns2:dCodResLot><ns2:dMsgResLot>Concluido</ns2:dMsgResLot>${sifen.batches.get(number)!.map((row) => `<ns2:gResProcLote>${receive(row)}</ns2:gResProcLote>`).join("")}`)
    return soap(`<ns2:r>${sifen.processed.get(number)}</ns2:r>`)
  }
  if (service === "event") {
    const [event, kind] = /<(rGeVeCan|rGEveNom|rGeVeInu)>[^]*<\/\1>/.exec(body) ?? ["", ""]
    if (kind === "rGeVeCan" && approvedAt && /<dFecFirma>([^<]*)/.exec(body)![1] < approvedAt) return soap(`<ns2:r>${state("0", false, "4009", "Plazo de solicitud de cancelación de una FE extemporáneo")}</ns2:r>`)
    const key = `${kind} ${cdc || event.replace(/<mOtEve>[^]*/, "")}`
    if (kind && sifen.events.has(key)) return soap(`<ns2:r>${state("0", false, ...repeated[kind])}</ns2:r>`)
    if (!sifen.rejectEvents) sifen.events.set(key, event)
    return lose(soap(`<ns2:rRetEnviEventoDe><ns2:gResProcEVe><ns2:dEstRes>${sifen.rejectEvents ? "Rechazado" : "Aprobado"}</ns2:dEstRes><ns2:gResProc><ns2:dCodRes>0600</ns2:dCodRes><ns2:dMsgRes>Evento</ns2:dMsgRes></ns2:gResProc></ns2:gResProcEVe></ns2:rRetEnviEventoDe>`))
  }
  const taxpayer = sifen.taxpayers.get(/<dRUCCons>(\d+)</.exec(body)?.[1] ?? "")
  return soap(taxpayer ? `<ns2:r><ns2:dCodRes>0502</ns2:dCodRes><ns2:xContRUC><ns2:dRazCons>${taxpayer.name.replace("&", "&amp;")}</ns2:dRazCons><ns2:dDesEstCons>${taxpayer.state}</ns2:dDesEstCons></ns2:xContRUC></ns2:r>` : "<ns2:r><ns2:dCodRes>0500</ns2:dCodRes></ns2:r>")
}

export const CSC = "ABCD0000000000000000000000000000"

/** Una junta con su certificado de prueba y el envío prendido. Quien la use tiene que reemplazar `post` por `fakePost` con `vi.mock`. */
export function useSifen() {
  useBoard()
  beforeEach(async () => {
    Object.assign(sifen, fresh())
    const { p12, password } = testCertificate()
    await saveSifenAccess(admin, { certificate: p12, password, csc: CSC, cscId: "0001" })
    await setSettings({ sifenSending: true })
  })
}

export const get = async (id: number) => (await getDb().select().from(documents).where(eq(documents.id, id)))[0]
export const sync = (force = true) => syncDocuments({ force })
export const sent = (service: Service) => sifen.calls.filter((call) => call.service === service)
/** Como si hubiera pasado una hora desde el último intento de envío */
export const expire = (id: number) => getDb().update(documents).set({ sentAt: new Date(Date.now() - 3_600_000) }).where(eq(documents.id, id))
/** Como si la DNIT lo hubiera aprobado hace tantas horas; devuelve esa hora */
export async function approvedAgo(id: number, hours: number) {
  const at = localDateTime(new Date(Date.now() - hours * 3_600_000))
  sifen.known.set((await get(id)).cdc, at)
  return at
}
