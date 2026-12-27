import { spawn } from "node:child_process"
import { text } from "node:stream/consumers"
import { Client } from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { DEMO_PASSWORD } from "@/lib/db/seed"

// Una base que no existe: la tiene que crear el comando
const url = new URL(process.env.DATABASE_URL!), name = `${url.pathname.slice(1)}_nueva`
const query = async (sql: string, database = "postgres") => {
  const client = new Client({ connectionString: Object.assign(new URL(url), { pathname: `/${database}` }).href })
  await client.connect()
  try { return (await client.query(sql)).rows } finally { await client.end() }
}
const drop = () => query(`drop database if exists "${name}"`)

/** Corre un comando de los que se usan al instalar, en otro proceso */
async function command(script: string, answers: string[] = [], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", script], { env: { ...process.env, NODE_OPTIONS: "", DATABASE_URL: Object.assign(new URL(url), { pathname: `/${name}` }).href, ...env } })
  child.stdin.end(answers.join("\n"))
  const [output, error] = await Promise.all([text(child.stdout), text(child.stderr)])
  return { output, error, code: child.exitCode ?? await new Promise((resolve) => child.once("exit", resolve)) }
}
const answers = ["Junta Ybú", "JUNTA DE SANEAMIENTO YBÚ", "80012345-9", "80012345-0", "Ruta 8 km 172", "Rosa Duarte", " Gerencia "]

describe("los comandos para instalar", () => {
  beforeAll(drop)
  afterAll(drop)

  it("cortado por la mitad no deja una junta a medias", async () => {
    expect(await command("scripts/init.ts", answers.slice(0, 5))).toMatchObject({ code: 1, error: expect.stringContaining("no se creó nada") })
    expect(await query("select * from settings", name)).toEqual([])
  })
  it("crea la base, repite la pregunta mal contestada y da una contraseña provisoria", async () => {
    await drop()
    const { code, output, error } = await command("scripts/init.ts", answers)
    expect([code, error]).toEqual([0, ""])
    expect(output.match(/dígito verificador no corresponde/g)).toHaveLength(1)
    expect(/provisoria: (\S+)/.exec(output)?.[1]).toMatch(/^[a-z2-9]{12}$/)
    expect(await query("select name, legal_name, ruc, dv, address, account_prefix from settings", name)).toEqual([{ name: "Junta Ybú", legal_name: "JUNTA DE SANEAMIENTO YBÚ", ruc: "80012345", dv: 0, address: "Ruta 8 km 172", account_prefix: "" }])
    expect(await query("select username, name, role from users", name)).toEqual([{ username: "gerencia", name: "Rosa Duarte", role: "administrador" }])
  })
  it("ninguno de los dos toca una base que ya tiene una junta", async () => {
    expect(await command("scripts/init.ts", answers)).toMatchObject({ code: 1, error: expect.stringContaining("ya tiene una junta") })
    const { code, output } = await command("scripts/seed.ts")
    expect([code, output]).toEqual([0, expect.stringContaining("no se modificó nada")])
    expect(await query("select name from settings", name)).toEqual([{ name: "Junta Ybú" }])
  })
  it("los datos de ejemplo no se cargan en una base que está en otra parte", async () => {
    const { code, error, output } = await command("scripts/seed.ts", [], { DATABASE_URL: "postgresql://postgres:x@base.ejemplo.aws:5432/junta" })
    expect([code, error]).toEqual([1, expect.stringContaining("base local")])
    expect(output).not.toContain(DEMO_PASSWORD)
  })
  it("db:migrate arma las tablas que faltan y no crea ninguna junta", async () => {
    await drop()
    await query(`create database "${name}"`)
    expect(await command("scripts/migrate.ts")).toEqual({ code: 0, error: "", output: expect.stringContaining("está al día") })
    expect(await query("select * from settings", name)).toEqual([])
  })
}, 60_000)
