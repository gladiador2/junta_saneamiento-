const small = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"]
const tens = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"]
const hundreds = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"]

/** Hasta 999, sin el cero */
function group(value: number): string {
  if (value === 100) return "cien"
  const rest = value % 100
  const low = rest < 30 ? (rest ? small[rest] : "") : `${tens[Math.floor(rest / 10)]}${rest % 10 ? ` y ${small[rest % 10]}` : ""}`
  return [hundreds[Math.floor(value / 100)], low].filter(Boolean).join(" ")
}

/** Delante de «mil», «millones» o «guaraníes», «uno» se dice «un». */
const short = (text: string) => text.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un")

function thousands(value: number): string {
  const high = Math.floor(value / 1000)
  return [high === 1 ? "mil" : high ? `${short(group(high))} mil` : "", group(value % 1000)].filter(Boolean).join(" ")
}

/** Importe en letras para los recibos, hasta 999.999 millones. */
export function amountInWords(amount: number) {
  if (amount === 1) return "un guaraní"
  const millions = Math.floor(amount / 1_000_000), rest = amount % 1_000_000
  const text = [millions === 1 ? "un millón" : millions ? `${short(thousands(millions))} millones` : "", thousands(rest)].filter(Boolean).join(" ") || small[0]
  return `${short(text)} ${millions && !rest ? "de " : ""}guaraníes`
}

/** «a, b y c» */
export const joinWords = (words: string[]) => new Intl.ListFormat("es").format(words)

/** Los primeros nombres y cuántos quedan: «a, b, c y 12 más» */
export const someWords = (words: string[], shown = 5) => (words.length > shown ? `${words.slice(0, shown).join(", ")} y ${words.length - shown} más` : joinWords(words))

/** Para comparar textos sin importar los acentos ni las mayúsculas */
export const plainText = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
