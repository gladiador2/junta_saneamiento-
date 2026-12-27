import { validDay } from "./dates"
import { formatGs } from "./money"
import { plainText } from "./words"

/** Cuánto se puede pegar: una acción del servidor recibe hasta 1 MB, y los acentos ocupan dos bytes */
export const MAX_TEXT = 800_000

/** Excel guarda sus libros comprimidos o en su formato viejo: no son una planilla de texto. */
const workbooks = [[0x50, 0x4b], [0xd0, 0xcf]]

/** El texto de un archivo CSV. Excel en español usa la codificación de Windows, salvo que se elija UTF-8. Nulo si es un libro de Excel. */
export function decodeSheet(bytes: Uint8Array) {
  if (workbooks.some(([first, second]) => bytes[0] === first && bytes[1] === second)) return null
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

/** Celdas de lo que se pegó desde Excel, que separa con tabulaciones, o de un CSV. */
export function splitRows(text: string) {
  const [titles] = text.trimStart().split(/\r?\n/, 1)
  const separator = titles.includes("\t") ? "\t" : titles.split(";").length >= titles.split(",").length ? ";" : ","
  // Una comilla abre la celda solo si después se cierra justo antes del separador: «Caño 1/2"» es texto
  const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^${separator}\\r\\n]*))(${separator}|\\r?\\n|\\r|$)`, "y")
  const rows: string[][] = [[]]
  for (let match = cell.exec(text); match; match = cell.exec(text)) {
    rows[rows.length - 1].push(match[1]?.replaceAll('""', '"') ?? match[2])
    if (!match[3]) break
    if (match[3] !== separator) rows.push([])
  }
  return rows.at(-1)!.join("") ? rows : rows.slice(0, -1)
}

/** «12.500», «12,500» o «Gs. 12.500,00». Tres cifras después del separador son miles. */
export function parseAmount(text: string) {
  const clean = text.replace(/gs\.?|₲|\s/gi, "")
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(clean)) return Number(clean.replaceAll(".", "").replace(",", "."))
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(clean)) return Number(clean.replaceAll(",", ""))
  return /^\d+([.,]\d+)?$/.test(clean) ? Number(clean.replace(",", ".")) : null
}

/** «15/11/2026», «5/1/26» o «2026-11-15», a AAAA-MM-DD */
export function parseDay(text: string) {
  const [, day, month, year] = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(text) ?? []
  return validDay(day ? `${year.padStart(4, "20")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : text) ?? null
}

export type SheetProblem = { row: number; text: string }

/** Lo que hay que corregir, para mostrar: una línea por problema, hasta donde se puede leer */
export function problemsText(problems: SheetProblem[], shown = 12) {
  const lines = problems.toSorted((a, b) => a.row - b.row).slice(0, shown).map(({ row, text }) => `Fila ${row}: ${text}.`), rest = problems.length - lines.length
  return ["No se cargó nada. Corregí esto en la planilla y volvé a pegarla:", ...lines, ...(rest ? [`Y ${formatGs(rest)} más.`] : [])].join("\n")
}

/** Sin acentos, signos ni palabras de relleno: «N.º de cuenta» y «Nro. Cuenta» quedan «n cuenta» */
const plainTitle = (title: string) => plainText(title).replace(/[^a-z0-9]+/g, " ").replace(/\b(nro|num|numero|no)\b/g, "n").replace(/\b(de|del|la|las|los|el|en|y|o|e|gs|guaranies|m3?)\b/g, " ").replace(/\s+/g, " ").trim()
/** Lo que se escribe para no dejar una celda vacía */
const nothing = /^(-+|—|s\/?[nd]|n\/a|no tiene|ningun[oa])$/i
/** Sin espacios de más y sin lo que se agrega al exportar para que Excel no toque el texto. */
const cleanCell = (cell = "") => cell.replace(/\s+/g, " ").trim().replace(/^="(.*)"$/, (_, text: string) => text.replaceAll('""', '"')).replace(/^'(?=[=+\-@])/, "").replace(nothing, "")

/** Las filas escritas debajo de los títulos, que se reconocen en cualquier orden */
export function parseSheet<Field extends string>(text: string, columns: [Field, RegExp][]) {
  const sheet = splitRows(text), start = Math.max(0, sheet.findIndex((cells) => cells.some((cell) => cell.trim())))
  const found = new Map<Field, { title: string; index: number }>(), ignored: string[] = [], problems: SheetProblem[] = []
  const problem = (text: string, row = start + 1) => { problems.push({ row, text }) }
  for (const [index, written] of (sheet[start] ?? []).entries()) {
    const title = cleanCell(written), field = columns.find(([, pattern]) => pattern.test(plainTitle(written)))?.[0], same = field && found.get(field)
    if (!title) continue
    if (!field) ignored.push(title)
    else if (same) problem(`las columnas «${same.title}» y «${title}» son lo mismo: dejá una sola`)
    else found.set(field, { title, index })
  }
  const rows = sheet.flatMap((cells, at) => (at > start && cells.some((cell) => cell.trim()) ? [{ row: at + 1, cell: (field: Field) => cleanCell(cells[found.get(field)?.index ?? -1]) }] : []))
  return { rows, problems, problem, /** Los títulos que no se reconocen */ ignored, has: (field: Field) => found.has(field) }
}
