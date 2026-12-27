import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Client } from "pg"
import { connectionConfig, getDb, onAmplify } from "."

/** Crea la base de una dirección si todavía no existe. */
export async function createDatabase(address: string) {
  const url = new URL(address), name = decodeURIComponent(url.pathname.slice(1))
  url.pathname = "/postgres"
  const client = new Client({ connectionString: url.href })
  await client.connect()
  try {
    if (!(await client.query("select 1 from pg_database where datname = $1", [name])).rowCount) await client.query(`create database ${client.escapeIdentifier(name)}`)
  } finally {
    await client.end()
  }
}

/** Deja lista la base de esta misma computadora: la crea si falta y le arma o actualiza las tablas. A una que está en otra parte no la toca. */
export async function prepareDatabase() {
  const url = onAmplify() ? null : new URL(connectionConfig().connectionString!), local = url !== null && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (local) {
    await createDatabase(url.href)
    await migrate(getDb(), { migrationsFolder: "drizzle" })
  }
  return { local, name: url ? `${decodeURIComponent(url.pathname.slice(1))} de ${url.hostname}` : "de Amplify" }
}
