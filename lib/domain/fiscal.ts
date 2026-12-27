import { localDateTime } from "./dates"
import { cancelHours, CREDIT_NOTE, documentName, INVOICE, voidStatuses, type DocumentStatus, type LineKind } from "./labels"

/** Visto en el ambiente de prueba de la DNIT: hasta este total acepta una factura sin nombre; con Gs. 50 más la rechaza (1321). */
export const ANONYMOUS_LIMIT = 7_000_000

/**
 * La DNIT rechaza una firma adelantada a su reloj aunque sea por un segundo, y acepta una anterior: se declara con un minuto de margen.
 * Pero una cancelación firmada antes de la aprobación está fuera de plazo (4009): `after` es esa hora, según la DNIT.
 */
export const signatureTime = (after?: Date | null) => localDateTime(new Date(Math.max(Date.now() - 60_000, after?.getTime() ?? 0)))

/** Dígito verificador módulo 11 (base máxima 11), usado en el RUC y en el CDC. */
export function mod11(digits: string) {
  let sum = 0
  let factor = 2
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * factor
    factor = factor === 11 ? 2 : factor + 1
  }
  const rest = sum % 11
  return rest > 1 ? 11 - rest : 0
}

/** Devuelve null si el formato o el dígito verificador no son válidos. */
export function parseRuc(value: string) {
  const match = /^(\d{3,8})-(\d)$/.exec(value.trim().replace(/\./g, ""))
  if (!match || mod11(match[1]) !== Number(match[2])) return null
  return { number: match[1], dv: Number(match[2]) }
}

export type CdcInput = {
  documentType: number
  ruc: string
  dv: number
  establishment: string
  point: string
  number: number
  taxpayerType: 1 | 2
  /** AAAAMMDD, hora de Paraguay */
  date: string
  emissionType: 1 | 2
  securityCode: string
}

export function buildCdc(input: CdcInput) {
  const body = [
    String(input.documentType).padStart(2, "0"),
    input.ruc.padStart(8, "0"),
    input.dv,
    input.establishment.padStart(3, "0"),
    input.point.padStart(3, "0"),
    String(input.number).padStart(7, "0"),
    input.taxpayerType,
    input.date,
    input.emissionType,
    input.securityCode.padStart(9, "0"),
  ].join("")
  if (!/^\d{43}$/.test(body)) throw new Error("Datos inválidos para generar el CDC")
  return body + mod11(body)
}

const trimmed = (text: string) => text.replace(/^[^\p{L}]+|[^\p{L}\d.)]+$/gu, "").replace(/\s+/g, " ")
/** El número y el banco de un cheque, que la factura electrónica lleva por separado: «123456 Banco Continental». Null si falta alguno. */
export function checkData(reference: string) {
  const [, before = "", number = "", after = ""] = /^(\D*)(\d+)(.*)$/.exec(reference.trim()) ?? [], bank = trimmed(after) || trimmed(before)
  // SIFEN pide ocho cifras y de cuatro a veinte letras
  return number && bank ? { number: number.slice(-8).padStart(8, "0"), bank: (bank.length < 4 ? `Banco ${bank}` : bank).slice(0, 20).trim() } : null
}

/** Por qué una junta no lleva IVA. La respuesta de la DNIT a una consulta vale solo para quien la hizo. */
export const exemption = (ruling: string) => `Exonerado de IVA: Ley 6380/2019, art. 100, num. 5${ruling && `. Consulta vinculante ${ruling}`}`

const lineCodes: Record<LineKind, string> = { minimo: "MINIMO", plan: "PLAN", excedente: "EXCEDENTE", ajuste: "AJUSTE", mora: "MORA", tasa: "ERSSAN", arancel: "ARANCEL" }
/** El código con que figura cada línea en la factura electrónica */
export const lineCode = ({ kind, feeId }: { kind: LineKind; feeId: number | null }) => (feeId ? `${lineCodes[kind]}-${feeId}` : lineCodes[kind])

/** El CDC de a cuatro cifras, como lo pide el KuDE */
export const spacedCdc = (cdc: string) => cdc.replace(/(.{4})(?=.)/g, "$1 ")

export const documentNumber = (establishment: string, point: string, number: number) => `${establishment}-${point}-${String(number).padStart(7, "0")}`
type Numbered = { establishment: string; point: string; number: number }
export const numberOf = (document: Numbered) => documentNumber(document.establishment, document.point, document.number)

type Note = Numbered & { documentType: number; status: DocumentStatus }
/** Por qué todavía no se puede cancelar una factura: lo que se emitió sobre ella se cancela antes (Resolución SET 23/2019, art. 22). Null si se puede. */
export function cancelBlocker(notes: Note[]) {
  const active = notes.filter((note) => !voidStatuses.includes(note.status))
  if (active.some((note) => note.documentType === CREDIT_NOTE)) return "La factura tiene una nota de crédito: ya no se cancela. Lo que falte se acredita con otra"
  return active.length ? `Primero cancelá la ${documentName(active[0].documentType)} ${numberOf(active[0])}, que se emitió sobre esta factura` : null
}

/** `corregir`: volver a mandar una rechazada con los datos de ahora. `inutilizar`: informar que un número gastado no se va a usar. */
export type DocumentStep = "enviar" | "consultar" | "corregir" | "anular" | "cancelar" | "nominar" | "credito" | "debito" | "inutilizar"
type Stand = { documentType: number; status: DocumentStatus; sentAt: Date | null; approvedAt: Date | null; /** Si la DNIT sabe a quién se le facturó */ identified: boolean; /** Si queda algo sin devolver */ creditable: boolean; notes: Note[] }

/** Lo que se puede hacer con un comprobante según en qué quedó con la DNIT. Los servicios lo vuelven a comprobar. */
export function documentSteps({ documentType, status, sentAt, approvedAt, identified, creditable, notes }: Stand, now = new Date()): DocumentStep[] {
  const invoice = documentType === INVOICE, corrections: DocumentStep[] = invoice ? [...(creditable ? ["credito" as const] : []), "debito"] : []
  if (status === "pendiente") return ["enviar", ...(sentAt ? [] : ["anular" as const]), ...corrections]
  if (status === "enviado") return ["consultar", ...corrections]
  if (status === "rechazado") return ["corregir", "anular"]
  if (status === "cancelado") return approvedAt ? [] : ["inutilizar"]
  if (status === "inutilizado") return []
  const hours = cancelHours[documentType] ?? 0, inTime = approvedAt !== null && now.getTime() - approvedAt.getTime() <= hours * 3_600_000
  return [...(invoice && !identified ? ["nominar" as const] : []), ...(inTime && !cancelBlocker(notes) ? ["cancelar" as const] : []), ...corrections]
}
