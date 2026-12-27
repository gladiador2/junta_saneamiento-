import JSZip from "jszip"
import { AppError } from "@/lib/errors"
import { signatureTime } from "@/lib/domain/fiscal"
import type { SifenConfig } from "./certificate"
import { generator } from "./generator"
import { signNode } from "./signature"
import { post, SifenUnavailable, type Service } from "./transport"

const NAMESPACE = "http://ekuatia.set.gov.py/sifen/xsd"
export const BATCH_SIZE = 50

/** Las respuestas usan prefijos variables (ns2:, etc.): se busca solo por nombre. */
const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "g"))].map((match) => match[1])
const entities: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }
const value = (xml: string, name: string) => blocks(xml, name)[0]?.replace(/&(?:#(\d+)|(lt|gt|quot|apos|amp));/g, (_, code: string | undefined, key: string) => (code ? String.fromCodePoint(Number(code)) : entities[key])).trim()

/**
 * Contestaciones que no son un veredicto: el servidor de la DNIT no pudo (0161, 0162, «Error Inesperado») o dijo «XML Mal Formado» a secas,
 * como hace a veces con un pedido correcto. Si el error de formato es verdadero, entre corchetes explica en qué dato está.
 */
const unprocessed = (code = "", message = "") => code === "0161" || code === "0162" || (code === "0160" && !message.includes("[")) || /error inesperado/i.test(message)

async function ask(service: Service, body: string, config: SifenConfig) {
  for (let attempt = 1; ; attempt++) {
    const reply = await post(service, body, config)
    // En la consulta de un lote, el código es el de cada documento
    if (service === "queryBatch" || !unprocessed(value(reply, "dCodRes"), value(reply, "dMsgRes"))) return reply
    if (attempt === 2) throw new SifenUnavailable(answer(reply))
  }
}

export type Verdict = { cdc?: string; approved: boolean; code: string; message: string; protocol?: string }

function verdict(xml: string): Verdict | null {
  const state = value(xml, "dEstRes")
  if (!state) return null
  const results = blocks(xml, "gResProc").map((row) => ({ code: value(row, "dCodRes") ?? "", text: value(row, "dMsgRes") ?? "" }))
  return {
    cdc: value(xml, "id"), protocol: value(xml, "dProtAut"), code: results[0]?.code ?? "",
    // «Aprobado con observación» también es una aprobación
    approved: /^aprobado/i.test(state), message: [state, ...results.map((row) => [row.code, row.text].filter(Boolean).join(" "))].join(" · "),
  }
}
const EARLY_MESSAGE = "La DNIT ve la firma con una hora que todavía no llegó: revisá el reloj de la computadora donde corre el sistema. El comprobante queda pendiente y se vuelve a enviar"
/**
 * Por qué un documento queda pendiente aunque la DNIT no lo aprobó; null si es un rechazo.
 * 1004: la firma todavía está adelantada para la DNIT, y el mismo documento vale cuando su reloj llegue a esa hora.
 */
export const undecided = ({ code, message }: Verdict) => (code === "1004" ? EARLY_MESSAGE : unprocessed(code, message) ? message : null)
const requestId = () => Date.now()
const answer = (xml: string) => [value(xml, "dCodRes"), value(xml, "dMsgRes")].filter(Boolean).join(" ") || "SIFEN no explicó el motivo"
const withoutDeclaration = (xml: string) => xml.replace(/^\uFEFF?\s*<\?xml[^>]*\?>\s*/, "")

export async function sendDocument(signedXml: string, config: SifenConfig): Promise<Verdict> {
  const reply = await ask("document", `<rEnviDe xmlns="${NAMESPACE}"><dId>${requestId()}</dId><xDE>${withoutDeclaration(signedXml)}</xDE></rEnviDe>`, config)
  const result = verdict(reply)
  if (!result) throw new SifenUnavailable(answer(reply))
  const why = undecided(result)
  if (why) throw new SifenUnavailable(why)
  return result
}

/** Todos los documentos de un lote deben ser del mismo tipo. */
export async function sendBatch(signedXmls: string[], config: SifenConfig) {
  const zip = new JSZip()
  zip.file("xml_file.xml", `<?xml version="1.0" encoding="UTF-8"?><rLoteDE>${signedXmls.map(withoutDeclaration).join("")}</rLoteDE>`)
  const content = await zip.generateAsync({ type: "base64", compression: "DEFLATE" })
  const reply = await ask("batch", `<rEnvioLote xmlns="${NAMESPACE}"><dId>${requestId()}</dId><xDE>${content}</xDE></rEnvioLote>`, config)
  const batchNumber = value(reply, "dProtConsLote")
  if (value(reply, "dCodRes") !== "0300" || !batchNumber || batchNumber === "0") throw new AppError(`Lote no recibido: ${answer(reply)}`)
  return batchNumber
}

/** 0362: procesado · 0361: en proceso · 0360: no existe */
export async function queryBatch(batchNumber: string, config: SifenConfig) {
  const reply = await ask("queryBatch", `<rEnviConsLoteDe xmlns="${NAMESPACE}"><dId>${requestId()}</dId><dProtConsLote>${batchNumber}</dProtConsLote></rEnviConsLoteDe>`, config)
  const code = value(reply, "dCodResLot")
  if (!code) throw new SifenUnavailable(answer(reply))
  return { code, message: value(reply, "dMsgResLot") ?? "", results: blocks(reply, "gResProcLote").flatMap((row) => verdict(row) ?? []) }
}

/** El comprador de una nominación registrada, con los mismos nombres que al informarla */
function nominated(event?: string) {
  if (!event) return null
  const ruc = value(event, "dRucRec")
  return { razonSocial: value(event, "dNomRec"), ...(ruc ? { ruc: `${ruc}-${value(event, "dDVRec")}` } : { documentoTipo: Number(value(event, "iTipIDRec")), documentoNumero: value(event, "dNumIDRec") }) }
}

export type Known = { exists: boolean; protocol?: string; approvedAt?: Date; cancelled?: boolean; buyer?: ReturnType<typeof nominated> }

/** Si la DNIT tiene el documento, está aprobado: los rechazados no se guardan. Contesta a qué hora lo aprobó y los eventos que registró. */
export async function queryDocument(cdc: string, config: SifenConfig): Promise<Known> {
  const reply = await ask("queryDocument", `<rEnviConsDeRequest xmlns="${NAMESPACE}"><dId>${requestId()}</dId><dCDC>${cdc}</dCDC></rEnviConsDeRequest>`, config)
  const code = value(reply, "dCodRes")
  if (code === "0422") {
    const content = value(reply, "xContenDE") ?? "", at = new Date(value(reply, "dFecProc") ?? "")
    return { exists: true, protocol: value(content, "dProtAut"), approvedAt: Number.isNaN(at.getTime()) ? undefined : at, cancelled: blocks(content, "rGeVeCan").length > 0, buyer: nominated(blocks(content, "rGEveNom")[0]) }
  }
  if (code === "0420") return { exists: false }
  throw new SifenUnavailable(answer(reply))
}

export async function queryRuc(ruc: string, config: SifenConfig) {
  const reply = await ask("queryRuc", `<rEnviConsRUC xmlns="${NAMESPACE}"><dId>${requestId()}</dId><dRUCCons>${ruc}</dRUCCons></rEnviConsRUC>`, config)
  const code = value(reply, "dCodRes")
  if (code === "0502") return { name: value(reply, "dRazCons") ?? "", state: value(reply, "dDesEstCons") ?? "" }
  if (code === "0500") return null
  throw new AppError(answer(reply))
}

const builders = { cancelacion: "generateXMLEventoCancelacion", inutilizacion: "generateXMLEventoInutilizacion", nominacion: "generateXMLEventoNominacion" } as const
export type SentEvent = keyof typeof builders

/** Arma y firma el pedido de un evento, con una hora no anterior a `after`. */
async function buildEvent(kind: SentEvent, data: Record<string, unknown>, config: SifenConfig, after?: Date | null) {
  const build = (generator as unknown as Record<string, (id: number, params: unknown, data: unknown) => Promise<string>>)[builders[kind]].bind(generator)
  const generated = await build(requestId(), { version: 150 }, { ...data }).catch((error: Error) => { throw new AppError(`El evento no cumple las reglas de SIFEN: ${error.message}`) })
  const content = blocks(generated, "dEvReg")[0]?.trim()
    // La biblioteca usa la hora del servidor, que en AWS es UTC
    .replace(/<dFecFirma>[^<]*</, `<dFecFirma>${signatureTime(after)}<`)
  if (!content) throw new Error("Evento vacío")
  return signNode(`<rEnviEventoDe xmlns="${NAMESPACE}"><dId>${requestId()}</dId><dEvReg>${content}</dEvReg></rEnviEventoDe>`, "rEve", /<rEve Id="(\d+)"/.exec(content)?.[1], config)
}

export async function sendEvent(kind: SentEvent, data: Record<string, unknown>, config: SifenConfig, after?: Date | null): Promise<Verdict> {
  const reply = await ask("event", await buildEvent(kind, data, config, after), config)
  const result = verdict(reply)
  if (!result) throw new SifenUnavailable(answer(reply))
  return result
}
