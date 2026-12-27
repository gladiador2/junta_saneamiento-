import { sql } from "drizzle-orm"
import { Client } from "pg"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { connectionConfig, getDb } from "@/lib/db"
import { directAddress, migrateDatabase, prepareDatabase } from "@/lib/db/prepare"
import { accounts, fees, journalEntries, journalLines, periods, settings, zones } from "@/lib/db/schema"
import { hasWords } from "@/lib/db/search"
import { listZones } from "@/lib/services/catalog"
import { clear, migrated } from "./helpers"

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

/** Como la muestra Neon, con una clave inventada */
const NEON = "postgresql://junta_owner:una%2Fclave@ep-rio-claro-123456-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"

describe("conexión a la base", () => {
  it("usa DATABASE_URL, y sin ella explica dónde ponerla", () => {
    expect(connectionConfig()).toMatchObject({ connectionString: process.env.DATABASE_URL })
    vi.stubEnv("DATABASE_URL", "")
    expect(() => connectionConfig()).toThrow(/\.env\.example.*Amplify/)
  })
  it("toma la dirección tal como la da Neon, siempre cifrada y controlando el certificado", () => {
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {})
    for (const address of [NEON, ` ${NEON}\n`, NEON.replace("sslmode=require", "sslmode=verify-full&sslrootcert=system")]) {
      vi.stubEnv("DATABASE_URL", address)
      const client = new Client(connectionConfig())
      expect(client).toMatchObject({ host: "ep-rio-claro-123456-pooler.us-east-1.aws.neon.tech", user: "junta_owner", password: "una/clave", database: "neondb" })
      // Sin ninguna excepción: el certificado se controla
      expect((client as unknown as { ssl: unknown }).ssl).toEqual({})
    }
    expect(warned).not.toHaveBeenCalled()
  })
  it("si se pegó el comando entero en lugar de la dirección, lo dice", () => {
    vi.stubEnv("DATABASE_URL", `psql '${NEON}'`)
    expect(() => connectionConfig()).toThrow("desde postgresql://")
  })
  it("en AWS, después de una pausa, no usa las conexiones de antes: Neon las corta y el servidor congelado no se entera", async () => {
    const start = Date.now(), clock = vi.spyOn(Date, "now"), at = (seconds: number) => clock.mockReturnValue(start + seconds * 1000)
    const pid = async (db = getDb()) => (await db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0].pid
    at(0)
    const first = await pid()
    // En una computadora de la junta el servidor no se congela: el mismo pool alcanza
    at(60); expect(await pid()).toBe(first)
    vi.stubEnv("EN_AWS", "1")
    at(65); expect(await pid()).toBe(first)
    const running = getDb()
    at(80); expect(await pid()).not.toBe(first)
    // Lo que ya estaba trabajando con las de antes sigue sin error
    expect(await pid(running)).toBe(first)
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

describe("poner al día la base", () => {
  /** Hace algo con una base recién creada y vacía, que después se borra */
  async function withNewDatabase(work: (address: URL, tables: () => Promise<number>) => Promise<void>) {
    const url = new URL(process.env.DATABASE_URL!), name = `${url.pathname.slice(1)}_nueva`, server = new Client({ connectionString: url.href })
    url.pathname = `/${name}`
    await server.connect()
    await server.query(`drop database if exists ${name} with (force)`); await server.query(`create database ${name}`)
    const tables = async () => {
      const client = new Client({ connectionString: url.href })
      await client.connect()
      try { return (await client.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'")).rows[0].n } finally { await client.end() }
    }
    try { await work(url, tables) } finally { await server.query(`drop database ${name} with (force)`); await server.end() }
  }

  it("en Neon va por la conexión directa: la que agrupa conexiones no es para cambiar tablas", () => {
    expect(directAddress(NEON)).toBe(NEON.replace("-pooler", ""))
    const own = "postgresql://postgres:clave@localhost:5432/junta-pooler.2"
    expect(directAddress(own)).toBe(own)
  })
  it("arma las tablas de una base vacía, y dos publicaciones a la vez no se pisan", () => withNewDatabase(async (url, tables) => {
    vi.stubEnv("DATABASE_URL", url.href)
    await Promise.all([migrateDatabase(), migrateDatabase()])
    expect(await tables()).toBeGreaterThan(20)
  }))
  it("para crear la junta arma una base vacía aunque esté afuera, pero a una en uso no la toca", () => withNewDatabase(async (url, tables) => {
    // Esta misma computadora, escrita de una forma que el sistema no reconoce como propia
    url.hostname = "LOCALHOST"
    vi.stubEnv("DATABASE_URL", url.href)
    expect(await prepareDatabase()).toBe(`${url.pathname.slice(1)} de LOCALHOST`)
    const built = await tables(), client = new Client({ connectionString: url.href })
    expect(built).toBeGreaterThan(20)
    // Como si le faltara una migración: eso lo hace la publicación, no quien vuelve a correr db:init
    await client.connect()
    await client.query("delete from drizzle.__drizzle_migrations"); await client.end()
    await prepareDatabase()
    expect(await tables()).toBe(built)
  }))
})

describe("orden alfabético", () => {
  beforeAll(migrated)
  beforeEach(clear)

  it("es el del español aunque la base se haya creado con otro, como las de Neon", async () => {
    const names = ["Ávalos", "Benítez", "Núñez", "Ñandú", "ocampos", "Óscar", "Zárate"]
    await getDb().insert(zones).values(names.toReversed().map((name) => ({ name })))
    expect((await listZones()).map((zone) => zone.name)).toEqual(names)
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
