import { sql } from "drizzle-orm"
import type { Tx } from "@/lib/db"
import { counters } from "@/lib/db/schema"

export type Counter = "conexion" | "recibo"

/** El número que sigue. Quien lo pide a la vez espera: no hay repetidos ni saltos. */
export async function nextNumber(tx: Tx, name: Counter) {
  const [{ value }] = await tx.insert(counters).values({ name, value: 1 }).onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } }).returning()
  return value
}

/** Deja el contador a partir de un número que se eligió a mano. */
export const reachNumber = async (tx: Tx, name: Counter, value: number) => { await tx.insert(counters).values({ name, value }).onConflictDoUpdate({ target: counters.name, set: { value: sql`greatest(${counters.value}, ${value})` } }) }
