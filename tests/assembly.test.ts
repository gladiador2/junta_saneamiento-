import { describe, expect, it } from "vitest"
import { assemblyWarnings, hourAfter, itemsIn, ordinaryAgenda, quorumOf, readAssembly, type Assembly } from "@/lib/domain/assembly"

const ordinary: Assembly = { kind: "ordinaria", on: "2027-02-20", time: "08:00", place: "Escuela San Carlos", agenda: ordinaryAgenda, posts: ["Presidente", "Tesorero"] }
const warnings = (more: Partial<Assembly> = {}, today = "2027-01-10") => assemblyWarnings({ ...ordinary, ...more }, today)

describe("lo que el estatuto modelo pide para convocar una asamblea", () => {
  it("una ordinaria con todo en regla no avisa nada", () => {
    expect(warnings()).toEqual([])
    expect(warnings({}, "2027-01-21")).toEqual([])
  })
  it("se convoca con treinta días, y con ese plazo se les avisa a los organismos (arts. 20 a 22)", () => {
    expect(warnings({}, "2027-01-22")).toEqual([expect.stringMatching(/faltan 29 días.*30.*SENASA.*Juzgado Electoral.*Municipalidad/i)])
    expect(warnings({ on: "2027-01-11" })).toEqual([expect.stringMatching(/falta 1 día/i)])
  })
  it("la ordinaria se hace dentro de los sesenta días del cierre del ejercicio (arts. 11 y 20)", () => {
    expect(warnings({ on: "2027-03-01" })).toEqual([])
    expect(warnings({ on: "2027-03-02" })).toEqual([expect.stringContaining("1 de marzo de 2027")])
    expect(warnings({ on: "2028-03-01" })).toEqual([expect.stringContaining("29 de febrero de 2028")])
    expect(warnings({ kind: "extraordinaria", on: "2027-07-10" })).toEqual([])
  })
  it("sin orden del día no hay qué tratar (arts. 20 y 30)", () => {
    expect(warnings({ agenda: [] })).toEqual([expect.stringContaining("orden del día")])
    expect(warnings({ kind: "extraordinaria", agenda: [] })).toEqual([expect.stringContaining("solo se trata")])
  })
  it("si se eligen autoridades, dice qué cargos (art. 20)", () => {
    expect(warnings({ posts: [] })).toEqual([expect.stringContaining("cargos")])
    expect(warnings({ posts: [], agenda: ["Arreglo de la bomba"] })).toEqual([])
  })
  it("una fecha que ya pasó, o que todavía no se eligió", () => {
    expect(warnings({ on: "2027-01-09" })).toEqual([expect.stringContaining("ya pasó")])
    expect(warnings({ on: "" })).toEqual([expect.stringContaining("fecha")])
  })
})

describe("lo que se escribe para convocar", () => {
  const read = (values: Record<string, string>) => readAssembly((key) => values[key] ?? "")

  it("un punto por renglón, con número o sin número", () => {
    expect(itemsIn(" 1. Memoria y balance\r\n\n2) Elección \n- Varios\n3 asambleístas firman el acta")).toEqual(["Memoria y balance", "Elección", "Varios", "3 asambleístas firman el acta"])
    expect(itemsIn("")).toEqual([])
  })
  it("se lee de la dirección, y lo que no sirve queda para completar a mano", () => {
    expect(read({ tipo: "extraordinaria", fecha: "2027-05-08", hora: "09:30", lugar: " Capilla ", orden: "Pozo nuevo", cargos: "Vocal\nSíndico" })).toEqual({ kind: "extraordinaria", on: "2027-05-08", time: "09:30", place: "Capilla", agenda: ["Pozo nuevo"], posts: ["Vocal", "Síndico"] })
    expect(read({ tipo: "otra", fecha: "2027-02-31", hora: "25:00" })).toEqual({ kind: "ordinaria", on: "", time: "", place: "", agenda: [], posts: [] })
  })
  it("si no hay quórum, empieza una hora después (art. 32)", () => {
    expect(hourAfter("08:30")).toBe("09:30")
    expect(hourAfter("23:15")).toBe("00:15")
  })
  it("el quórum es la mitad más uno de los habilitados", () => {
    expect([1, 2, 10, 11, 240].map(quorumOf)).toEqual([1, 2, 6, 6, 121])
  })
})
