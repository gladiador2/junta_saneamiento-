import { describe, expect, it } from "vitest"
import { z } from "zod"
import { AppError, ConfirmError } from "@/lib/errors"
import { failure } from "@/lib/run-action"
import { money, number, text } from "@/lib/validation"

const errorOf = (parse: () => unknown) => { try { parse(); return null } catch (error) { return error } }

describe("lo que se le muestra a la persona cuando algo falla", () => {
  it("un dato mal escrito dice en qué casillero está, una sola vez", () => {
    const schema = z.object({ name: text(3, 80), amount: number(money), zone: z.object({ id: z.int() }) })
    expect(failure(errorOf(() => schema.parse({ name: "", amount: "mil", zone: { id: "x" } })))).toEqual({ ok: false, error: "Revisá los datos ingresados", fields: ["name", "amount", "zone"] })
  })
  it("un mensaje propio va tal cual y una advertencia se puede confirmar", () => {
    expect(failure(new AppError("Esa cuenta ya existe"))).toEqual({ ok: false, error: "Esa cuenta ya existe" })
    expect(failure(new ConfirmError("Es raro"))).toEqual({ ok: false, error: "Es raro", confirm: true })
  })
})
