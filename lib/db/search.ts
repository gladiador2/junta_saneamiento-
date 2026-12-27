import { and, like, sql, type SQLWrapper } from "drizzle-orm"
import { plainText } from "@/lib/domain/words"

const letters = ["áàâãäéèêëẽíìîïĩóòôõöúùûüũýỹñç", "aaaaaeeeeeiiiiiooooouuuuuyync"]
/** Acentos que no forman una sola letra, como el de la g̃ del guaraní. Van al final, sin pareja: así `translate` los quita. */
const LOOSE = "\u0300\u0301\u0302\u0303\u0308\u0327"
/** Las mayúsculas también: según cómo se creó la base, `lower` no toca las que tienen acento. */
const ACCENTS = [letters[0] + letters[0].toUpperCase() + LOOSE, letters[1] + letters[1]]

const escaped = (text: string) => text.replace(/[\\%_]/g, "\\$&")

/** El número de una cuenta o de un recibo: «12», «0012» o «SC-0012» */
export function numberIn(text: string) {
  const digits = /^\s*(?:[a-z]+-)?0*(\d{1,9})\s*$/i.exec(text)?.[1]
  return digits ? Number(digits) : null
}

/** Que estén todas las palabras, en cualquier orden y sin importar los acentos. */
export const hasWords = (column: SQLWrapper, text: string) =>
  and(...plainText(text).trim().split(/\s+/).map((word) => like(sql`translate(lower(${column}), ${ACCENTS[0]}, ${ACCENTS[1]})`, `%${escaped(word)}%`)))
