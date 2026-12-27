import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"
import { connectionConfig } from "."

/** Crea la base de una dirección si todavía no existe. */
export async function createDatabase(address: string, options = "") {
  const url = new URL(address), name = decodeURIComponent(url.pathname.slice(1))
  url.pathname = "/postgres"
  const client = new Client({ connectionString: url.href })
  await client.connect()
  try {
    if (!(await client.query("select 1 from pg_database where datname = $1", [name])).rowCount) await client.query(`create database ${client.escapeIdentifier(name)} ${options}`)
  } finally {
    await client.end()
  }
}

const address = () => connectionConfig().connectionString!

/** La base está en esta misma computadora */
export const isLocal = () => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(address()).hostname)

/** En Neon, el servidor terminado en «-pooler» reparte pocas conexiones entre muchos pedidos: sirve para el uso de todos los días, no para cambiar tablas. Esta es la dirección directa. */
export const directAddress = (address: string) => address.replace(/(@[^/.]+)-pooler\./, "$1.")

/** Hace algo con una conexión propia y devuelve de qué base se trata, sin la contraseña. */
async function connected(work: (client: Client) => Promise<unknown>) {
  const { pathname, hostname } = new URL(address()), name = `${decodeURIComponent(pathname.slice(1))} de ${hostname}`
  const client = new Client({ connectionString: directAddress(address()), connectionTimeoutMillis: 15_000 })
  await client.connect().catch((error: Error) => { throw new Error(`No se pudo entrar a la base ${name}: ${error.message || (error as NodeJS.ErrnoException).code}`) })
  try { await work(client) } finally { await client.end() }
  return name
}

/** Que la base conteste */
export const checkDatabase = () => connected((client) => client.query("select 1"))

/** Aplica las migraciones que falten. Si se pide dos veces a la vez, la segunda espera y no encuentra nada por hacer. */
export const migrateDatabase = () => connected(async (client) => {
  await client.query("select pg_advisory_lock(20261227)")
  await migrate(drizzle(client), { migrationsFolder: "drizzle" })
})

/** Deja lista la base para crear una junta. La de esta misma computadora la crea y la pone al día; a una de afuera, como la de Neon, solo le arma las tablas si está vacía. */
export async function prepareDatabase() {
  const local = isLocal()
  if (local) await createDatabase(address())
  let empty = false
  const name = await connected(async (client) => { empty = (await client.query("select to_regclass('settings') is null as empty")).rows[0].empty })
  if (local || empty) await migrateDatabase()
  return name
}
