import { config } from "dotenv"
import type { TestProject } from "vitest/node"
import { createDatabase } from "../lib/db/prepare"

/** Base de cada proceso de pruebas: la primera es la de TEST_DATABASE_URL y las demás llevan número. */
export function testDatabaseUrl(worker: number) {
  config({ path: ".env.local", quiet: true })
  const url = new URL(process.env.TEST_DATABASE_URL ?? "postgresql://sin-configurar")
  if (!url.pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL debe apuntar a una base terminada en _test: las pruebas la vacían")
  if (worker > 1) url.pathname += `_${worker}`
  // Si se corta la luz se pierde la última prueba, que no importa; a cambio no espera al disco en cada una
  url.searchParams.set("options", "-c synchronous_commit=off")
  return url
}

/** Así crea Neon las suyas: con un orden que deja la Ñ y los acentos después de la Z. En las pruebas conviene la más exigente. */
const LIKE_NEON = "template template0 encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8' lc_collate 'C' lc_ctype 'C'"

/** Crea las bases que falten. Las migraciones las aplica cada archivo de pruebas. */
export default async function createDatabases({ config: { maxWorkers } }: TestProject) {
  for (let worker = 1; worker <= Number(maxWorkers); worker++) await createDatabase(testDatabaseUrl(worker).href, LIKE_NEON)
}
