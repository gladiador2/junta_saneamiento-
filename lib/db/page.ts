import { lt, type Column } from "drizzle-orm"
import { parseRange } from "@/lib/domain/dates"

/** Filas por página en las listas que crecen con el uso */
export const PAGE_ROWS = 50

/** Qué parte de una lista larga se pide: la página y, si se eligió, hasta qué día. */
export type Part = { page?: number; until?: string }

type Query<T> = { limit: (rows: number) => { offset: (rows: number) => PromiseLike<T[]> } }

/** Una página de una consulta ya ordenada. Pide una fila de más para saber si sigue. */
export async function paged<T>(query: Query<T>, page = 1, size = PAGE_ROWS) {
  const rows = await query.limit(size + 1).offset((page - 1) * size)
  return { rows: rows.slice(0, size), hasMore: rows.length > size }
}

/** Hasta el final de ese día, en hora de Paraguay. Sin día, todo. */
export const upTo = (column: Column, until?: string) => (until ? lt(column, parseRange(until, until).to) : undefined)
