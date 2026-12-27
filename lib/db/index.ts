import type { DatabaseConnector } from "@aws-amplifygen3/db-js"
import { TransactionRollbackError } from "drizzle-orm"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Pool, type PoolConfig } from "pg"
import * as schema from "./schema"

export type Db = NodePgDatabase<typeof schema>
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** Con la base que da Amplify: ahí las copias las hace AWS y el proceso no queda prendido entre pedidos. */
export const onAmplify = () => Boolean(process.env.AMPLIFY_BACKEND_BRANCH_ARN)

/** A Amplify se entra con un permiso que vence a los minutos; a un servidor propio, con DATABASE_URL. */
export function connectionConfig(): PoolConfig {
  const { DATABASE_URL, AMPLIFY_DATABASE_HOST: host, AMPLIFY_DATABASE_PORT: port, AMPLIFY_DATABASE_NAME: database } = process.env
  if (onAmplify()) {
    if (!host || !port || !database) throw new Error("Falta AMPLIFY_DATABASE_HOST, AMPLIFY_DATABASE_PORT o AMPLIFY_DATABASE_NAME: las pone Amplify al publicar con la base creada")
    let connector: Promise<DatabaseConnector> | undefined
    // Se piden recién al conectar: así getDb sigue siendo inmediato y compilar no necesita permisos
    const credentials = async () => (await (connector ??= import("@aws-amplifygen3/db-js").then((module) => module.createDatabaseConnector()))).credentials()
    // Los mismos datos que arma pgConfig() del conector, que obliga a esperar el primer permiso. La base dormida tarda en despertar.
    return { host, port: Number(port), database, user: "amplify_admin", password: async () => (await credentials()).password, ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 15_000 }
  }
  if (!DATABASE_URL) throw new Error("Falta DATABASE_URL. Copiá .env.example como .env.local")
  // La dirección que imprime AWS termina así: es la forma en que los programas de PostgreSQL piden controlar el certificado. pg buscaría un archivo «system».
  return { connectionString: DATABASE_URL.replace(/\bsslrootcert=system\b/, "sslmode=verify-full") }
}

function connect(): Db {
  const pool = new Pool({ ...connectionConfig(), max: 5 })
  // Si la base se reinicia o se duerme, corta las conexiones libres; sin esto, Node termina el proceso. La próxima consulta abre otra.
  pool.on("error", (error) => console.error(`La base cerró una conexión libre: ${error.message}`))
  return drizzle(pool, { schema })
}

const store = globalThis as unknown as { __db?: Db }

/** Conexión perezosa: compilar no requiere base de datos. Se conserva entre recargas de desarrollo. */
export const getDb = () => (store.__db ??= connect())

/** Hace todo y lo deshace: así se sabe que va a salir bien antes de dar un paso que no tiene vuelta atrás. */
export const rehearse = (work: (tx: Tx) => Promise<unknown>) => getDb().transaction(async (tx) => { await work(tx); tx.rollback() }).catch((error) => { if (!(error instanceof TransactionRollbackError)) throw error })
