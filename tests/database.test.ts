import { readdir, readFile } from "node:fs/promises"
import { sql } from "drizzle-orm"
import { Client, type PoolConfig } from "pg"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { connectionConfig, getDb } from "@/lib/db"
import { amplifyMigrations } from "@/lib/db/amplify"
import { accounts, fees, journalEntries, journalLines, periods, settings } from "@/lib/db/schema"
import { hasWords } from "@/lib/db/search"
import { clear, migrated } from "./helpers"

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** Lo que Amplify le deja al servidor en las variables. Las claves son inventadas. */
function onAmplify() {
  const values = {
    AMPLIFY_BACKEND_BRANCH_ARN: "arn:aws:amplifygen3:us-east-1:111122223333:app/junta-saneamiento/environment/production/branch/production",
    AMPLIFY_DATABASE_HOST: "base.ejemplo.aws", AMPLIFY_DATABASE_PORT: "5432", AMPLIFY_DATABASE_NAME: "junta",
    AWS_ACCESS_KEY_ID: "PRUEBA", AWS_SECRET_ACCESS_KEY: "prueba",
  }
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value)
}
const password = (config: PoolConfig) => (config.password as () => Promise<string>)()

describe("conexión a la base", () => {
  it("en un servidor propio usa DATABASE_URL, y sin ella explica qué falta", () => {
    expect(connectionConfig()).toMatchObject({ connectionString: process.env.DATABASE_URL })
    vi.stubEnv("DATABASE_URL", "")
    expect(() => connectionConfig()).toThrow(".env.example")
  })
  it("entiende la dirección que imprime AWS para entrar desde otra computadora", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://amplify_admin:permiso%2F1@base.ejemplo.aws:5432/junta?sslrootcert=system")
    const client = new Client(connectionConfig())
    expect(client).toMatchObject({ host: "base.ejemplo.aws", user: "amplify_admin", password: "permiso/1", database: "junta" })
    // Siempre cifrada y controlando el certificado, que es lo que pide «system»
    expect((client as unknown as { ssl: unknown }).ssl).toEqual({})
  })
  it("en Amplify entra con un permiso de corta duración, siempre por una conexión cifrada", async () => {
    onAmplify()
    const clock = vi.spyOn(Date, "now"), asked: string[] = []
    vi.stubGlobal("fetch", async (url: string | URL | Request) => {
      asked.push(String(url instanceof Request ? url.url : url))
      return Response.json({ access_token: `permiso-${asked.length}`, expires_in: 900 })
    })
    const config = connectionConfig()
    // Con la del archivo también cargada, manda la de Amplify
    expect(config).toMatchObject({ host: "base.ejemplo.aws", port: 5432, database: "junta", user: "amplify_admin", ssl: { rejectUnauthorized: true } })
    expect(config.connectionString).toBeUndefined()
    expect([await password(config), await password(config)]).toEqual(["permiso-1", "permiso-1"])
    expect(asked).toEqual([expect.stringContaining("us-east-1")])
    // Vencido, pide otro
    clock.mockReturnValue(Date.now() + 3_600_000)
    expect(await password(config)).toBe("permiso-2")
  })
  it("si falta un dato de la base de Amplify lo dice, en vez de intentar con otra", () => {
    onAmplify(); vi.stubEnv("AMPLIFY_DATABASE_HOST", "")
    expect(() => connectionConfig()).toThrow("AMPLIFY_DATABASE_HOST")
  })
  it("si la base corta las conexiones libres, el servidor sigue andando", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {})
    const other = new Client({ connectionString: process.env.DATABASE_URL })
    await getDb().execute(sql`select 1`)
    await other.connect()
    await other.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()")
    await other.end()
    await vi.waitFor(() => expect(report).toHaveBeenCalled())
    expect((await getDb().execute(sql`select 1 as uno`)).rows).toEqual([{ uno: 1 }])
  })
})

describe("migraciones para Amplify", () => {
  it("la carpeta que lee Amplify tiene las mismas que usa el sistema, en el mismo orden", async () => {
    const expected = await amplifyMigrations()
    const names = (await readdir("migrations")).sort()
    expect(names).toEqual(expected.map((row) => row.name))
    expect(names[0]).toMatch(/^\d{14}_inicial\.sql$/)
    for (const { name, text } of expected) expect(await readFile(`migrations/${name}`, "utf8"), name).toBe(text)
  })
  it("ninguna se aplica dos veces por llevar otra firma: siempre con el mismo fin de línea", async () => {
    for (const name of await readdir("migrations")) expect(await readFile(`migrations/${name}`, "utf8"), name).not.toContain("\r")
    expect(await readFile(".gitattributes", "utf8")).toMatch(/^migrations\/\*\.sql text eol=lf$/m)
  })
})

describe("buscar por palabras", () => {
  // «C» es la forma más pobre en que se puede haber creado una base: `lower` ahí no toca las letras con acento
  const finds = async (name: string, text: string) => (await getDb().execute(sql`select 1 from (select ${name}::text collate "C" as name) v where ${hasWords(sql`v.name`, text)}`)).rowCount === 1

  it("sin importar los acentos, las mayúsculas ni el orden", async () => {
    for (const text of ["nandu maria", "MARÍA", "ñandú", "Mar"]) expect(await finds("MARÍA ELENA ÑANDÚ", text), text).toBe(true)
    expect(await finds("MARÍA ELENA ÑANDÚ", "maria perez")).toBe(false)
  })
  it("tampoco las tildes del guaraní, ni las letras que llegan separadas de su acento", async () => {
    for (const [name, text] of [["Ykua Satĩ", "satĩ"], ["YKUA SATĨ", "sati"], ["Mitã'ỹ Tẽ", "mita'y te"], ["Ñaneag\u0303a", "naneaga"], ["Jose\u0301 Beni\u0301tez", "josé benítez"]]) expect(await finds(name, text), `${name} con ${text}`).toBe(true)
  })
})

describe("lo que la base no deja pasar", () => {
  beforeAll(migrated)
  beforeEach(clear)
  const db = () => getDb()
  const refused = async (query: PromiseLike<unknown>, name: string) => {
    const error = await Promise.resolve(query).then(() => null, (problem) => problem)
    expect(error?.cause?.constraint ?? error?.constraint).toBe(name)
  }

  it("hay una sola junta", async () => {
    const junta = { name: "Junta", legalName: "Junta", ruc: "80012345", dv: 1 }
    await db().insert(settings).values(junta)
    await refused(db().insert(settings).values({ ...junta, id: 2 }), "settings_single")
  })
  it("hay un solo período abierto a la vez", async () => {
    await db().insert(periods).values({ period: "2026-11", startsOn: "2026-11-01", endsOn: "2026-11-30" })
    await refused(db().insert(periods).values({ period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" }), "periods_open")
    await db().update(periods).set({ closedAt: new Date() })
    await db().insert(periods).values({ period: "2026-12", startsOn: "2026-12-01", endsOn: "2026-12-31" })
    await refused(db().insert(periods).values({ period: "2026-13", startsOn: "2026-12-01", endsOn: "2026-12-31", closedAt: new Date() }), "periods_period")
  })
  it("una multa no se puede cargar en la factura mensual ni en la base de la tasa", async () => {
    await refused(db().insert(fees).values({ name: "Multa", amount: 100_000, fine: true, billing: "mensual" }), "fees_fine")
    await refused(db().insert(fees).values({ name: "Multa", amount: 100_000, fine: true, billing: "aparte", erssan: true }), "fees_fine")
  })
  it("una línea de asiento va al debe o al haber, nunca a los dos ni a ninguno", async () => {
    const [account] = await db().insert(accounts).values({ code: "1", name: "Caja", kind: "activo" }).returning()
    const [entry] = await db().insert(journalEntries).values({ date: "2026-12-26", kind: "manual", concept: "Prueba" }).returning()
    const line = { entryId: entry.id, accountId: account.id }
    await refused(db().insert(journalLines).values({ ...line, debit: 1, credit: 1 }), "journal_lines_side")
    await refused(db().insert(journalLines).values(line), "journal_lines_side")
    await db().insert(journalLines).values({ ...line, debit: 1 })
  })
})
