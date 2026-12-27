import { spawnSync } from "node:child_process"
import { afterEach, describe, expect, it, vi } from "vitest"
import { filesOf } from "@/app/(app)/comprobantes/lote/parts"
import { onAws } from "@/lib/aws"

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

describe("el sistema en AWS", () => {
  it("sabe que está ahí porque lo compiló su adaptador, sin que nadie lo configure", async () => {
    const flag = async (adapter: string) => {
      vi.stubEnv("NEXT_ADAPTER_PATH", adapter); vi.resetModules()
      return (await import("../next.config.mjs")).default.env
    }
    expect(await flag("/tmp/adaptador.mjs")).toEqual({ EN_AWS: "1" })
    expect(await flag("")).toEqual({ EN_AWS: "" })
    expect(onAws()).toBe(false)
    vi.stubEnv("EN_AWS", "1")
    expect(onAws()).toBe(true)
  })
  it("parte de a 100 las facturas para imprimir; en una computadora de la junta van en un solo archivo", () => {
    const choice = { zoneId: null, stage: null, inactive: false, fines: true }
    expect(filesOf("2026-12", choice, 230).map((file) => file.label)).toEqual(["Imprimir"])
    vi.stubEnv("EN_AWS", "1")
    expect(filesOf("2026-12", choice, 230).map((file) => file.label)).toEqual(["1 a 100", "101 a 200", "201 a 230"])
  })
})

describe("publicar en AWS", () => {
  /** Corre lo mismo que Amplify, hasta donde lo dejan estas variables */
  const publish = (values: Record<string, string>) => {
    const { DATABASE_URL: _address, CLAVE_SECRETOS: _key, ...rest } = process.env
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", "tsx", "scripts/aws.ts"], { env: { ...rest, ...values }, encoding: "utf8" })
    return { status, said: stdout + stderr }
  }
  const key = Buffer.alloc(32).toString("base64")

  it("sin las variables se detiene antes de compilar, y dice cuáles faltan y dónde van", () => {
    const { status, said } = publish({})
    expect(status).toBe(1)
    expect(said).toContain("DATABASE_URL y CLAVE_SECRETOS")
    expect(said).toContain("Environment variables")
    expect(said).toContain("solo para production")
    expect(publish({ DATABASE_URL: "postgresql://localhost/x" }).said).toContain("Falta CLAVE_SECRETOS")
  })
  it("con una clave mal copiada o una base que no contesta, tampoco compila", () => {
    const wrong = publish({ DATABASE_URL: "postgresql://localhost/x", CLAVE_SECRETOS: "corta" })
    expect([wrong.status, wrong.said]).toEqual([1, expect.stringContaining("32 bytes")])
    // En el puerto 1 no atiende nadie
    const closed = publish({ DATABASE_URL: "postgresql://junta:secreta@127.0.0.1:1/junta", CLAVE_SECRETOS: key })
    expect([closed.status, closed.said]).toEqual([1, expect.stringContaining("junta de 127.0.0.1")])
    expect(closed.said).not.toContain("secreta")
  })
})
