import { TransactionRollbackError } from "drizzle-orm"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Pool, type PoolConfig } from "pg"
import { onAws } from "@/lib/aws"
import * as schema from "./schema"

export type Db = NodePgDatabase<typeof schema>
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** La dirección va como la muestra Neon. A una base que está afuera se entra siempre por una conexión cifrada y controlando el certificado. */
export function connectionConfig(): PoolConfig {
  const address = process.env.DATABASE_URL?.trim()
  if (!address) throw new Error("Falta DATABASE_URL: en una computadora va en .env.local (ver .env.example); en AWS, en las variables de Amplify")
  if (!/^postgres(ql)?:\/\//.test(address)) throw new Error("DATABASE_URL tiene que ser solo la dirección, desde postgresql:// y sin comillas")
  // «system» es como otros programas piden controlar el certificado; pg buscaría un archivo con ese nombre. Y desde su versión 9, «require» ya no lo va a controlar.
  return { connectionString: address.replace(/\bsslrootcert=system\b/, "sslmode=verify-full").replace(/\bsslmode=(prefer|require|verify-ca)\b/, "sslmode=verify-full") }
}

function connect(): Db {
  const pool = new Pool({ ...connectionConfig(), max: 5 })
  // Si la base se reinicia o se duerme, corta las conexiones libres; sin esto, Node termina el proceso. La próxima consulta abre otra.
  pool.on("error", (error) => console.error(`La base cerró una conexión libre: ${error.message}`))
  return drizzle(pool, { schema })
}

const store = globalThis as unknown as { __db?: Db; __dbUsedAt?: number }
const PAUSE_MS = 10_000

/** Conexión perezosa: compilar no requiere base de datos. Se conserva entre recargas de desarrollo. */
export function getDb() {
  const now = Date.now(), paused = onAws() && now - (store.__dbUsedAt ?? now) > PAUSE_MS
  store.__dbUsedAt = now
  // Neon corta las conexiones libres, y un servidor congelado entre pedidos no se entera. Las viejas no se cierran acá: puede estar usándolas algo que empezó antes, y libres se cierran solas.
  if (paused) store.__db = undefined
  return (store.__db ??= connect())
}

/** Hace todo y lo deshace: así se sabe que va a salir bien antes de dar un paso que no tiene vuelta atrás. */
export const rehearse = (work: (tx: Tx) => Promise<unknown>) => getDb().transaction(async (tx) => { await work(tx); tx.rollback() }).catch((error) => { if (!(error instanceof TransactionRollbackError)) throw error })
