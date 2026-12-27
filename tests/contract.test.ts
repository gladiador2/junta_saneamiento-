import { describe, expect, it } from "vitest"
import { BLANK, blanksIn, CONTRACT, contractBlocks, contractFields, contractProblem, waterGuarantee, type Block, type ContractValues } from "@/lib/domain/contract"

const plain = (block: Block) => (block.kind === "list" ? block.items : [block.runs]).map((runs) => runs.map((run) => run.text).join("")).join("\n")
/** El contrato como queda impreso, sin llenar nada */
const text = contractBlocks(CONTRACT, {}).map(plain).join("\n")

describe("el contrato que trae el sistema", () => {
  /** Reglamento del Usuario (Ley 1614/2000), art. 5: lo que el contrato define como mínimo */
  it.each<[string, RegExp[]]>([
    ["las características técnicas y operacionales del servicio", [/presión mínima/, /veinticuatro horas/, /media pulgada/, /apta para el consumo humano/, /cuarenta y ocho horas de anticipación/]],
    ["los derechos y obligaciones del usuario", [/Derechos del Socio/, /Obligaciones del Socio/, /Libro de Quejas/, /bombas de succión/, /otro predio/]],
    ["los procedimientos para solicitudes y reclamos", [/número de registro/, /doce meses/, /quince días de recibida la factura/, /reconsideración/]],
    ["la apelación ante el ERSSAN", [/apelar ante el ERSSAN/, /quince días de notificada/, /sesenta días/]],
    ["la medición, la facturación y el pago", [/lectura/, /diez días de anticipación al vencimiento/, /interés/, /redondea/, /factura aparte/]],
  ])("define %s", (_, parts) => {
    for (const part of parts) expect(text).toMatch(part)
  })
  it("es un contrato de adhesión con sus normas a la vista (Ley 1334/98 y Ley 1614/2000)", () => {
    for (const law of ["1334/98", "1614/2000", "18.880/2002", "3239/2007", "7593/2025"]) expect(text).toContain(law)
  })
  it("dice los derechos de ser parte de la junta: asistir a las rendiciones de cuentas y ser candidato cuando se convoque a elecciones", () => {
    expect(text).toMatch(/asistir a las rendiciones de cuentas/)
    expect(text).toMatch(/ser candidato/)
    expect(text).toMatch(/un solo voto/)
    // El estatuto de cada junta manda sobre lo que acá se copió del modelo
    expect(text).toMatch(/rige el Estatuto/)
  })
  it("garantiza el agua aunque se corte: lo que se cobra es el transporte y el tratamiento", () => {
    expect(text).toMatch(/Lo que la Junta cobra es el transporte y el tratamiento/)
    expect(text).toMatch(/no se queda sin agua: puede retirar sin cargo toda la que quiera en _+/)
    expect(waterGuarantee("la oficina")).toMatch(/no se queda sin agua.*transporte y el tratamiento.*sin cargo.*la oficina/)
  })
  it("no pide lo que un prestador tiene prohibido (Reglamento del Usuario, art. 14)", () => {
    expect(text).toMatch(/no puede[^.]*pedir garantías/)
    expect(text).not.toMatch(/renuncia a/i)
  })
  it("solo usa campos que se pueden llenar, y usa todos", () => {
    expect(contractProblem(CONTRACT)).toBeNull()
    expect(Object.keys(contractFields).filter((field) => !CONTRACT.includes(`{{${field}}}`))).toEqual([])
  })
  it("numera las cláusulas en orden", () => {
    const numbers = contractBlocks(CONTRACT, {}).flatMap((block) => (block.kind === "clause" ? [block.number] : []))
    expect(numbers.length).toBeGreaterThan(20)
    expect(numbers).toEqual(numbers.map((_, at) => at + 1))
  })
})

describe("cómo se escribe un contrato propio", () => {
  const blocks = (template: string, values: ContractValues = {}) => contractBlocks(template, values)

  it("cada renglón es un párrafo; # es un título, ## una cláusula y - un punto de una lista", () => {
    expect(blocks("# Parte\r\n\r\n## Primera\nUno.\nDos.\n- a\n\n- b\n## Segunda\nTres.")).toEqual([
      { kind: "part", runs: [{ text: "Parte" }] }, { kind: "clause", number: 1, runs: [{ text: "Primera" }] }, { kind: "text", runs: [{ text: "Uno." }] }, { kind: "text", runs: [{ text: "Dos." }] },
      { kind: "list", items: [[{ text: "a" }], [{ text: "b" }]] }, { kind: "clause", number: 2, runs: [{ text: "Segunda" }] }, { kind: "text", runs: [{ text: "Tres." }] },
    ])
  })
  it("** pone en negrita, y si quedó sin cerrar se ve tal cual", () => {
    expect(blocks("Paga **todos** los meses")).toEqual([{ kind: "text", runs: [{ text: "Paga " }, { text: "todos", strong: true }, { text: " los meses" }] }])
    expect(blocks("Paga **todos los meses")).toEqual([{ kind: "text", runs: [{ text: "Paga **todos los meses" }] }])
  })
  it("llena los campos, y deja un renglón para lo que no se sabe", () => {
    expect(blocks("{{socio}}, con {{ Documento }}", { socio: "Ana Benítez", documento: "" })).toEqual([{ kind: "text", runs: [{ text: `Ana Benítez, con ${BLANK}` }] }])
  })
  it("lo que diga un campo no cambia la forma del contrato", () => {
    expect(blocks("{{socio}}", { socio: "# **X** {{ruc_junta}} $&" })).toEqual([{ kind: "text", runs: [{ text: "# **X** {{ruc_junta}} $&" }] }])
  })
  it("avisa los campos que no existen y las llaves mal cerradas", () => {
    expect(contractProblem("{{socio}} y {{ MULTA }}")).toBeNull()
    expect(blanksIn("Entre {{junta}} y {{socio}}, {{ Socio }}. Reclamos: {{erssan}}", { junta: "San Carlos", erssan: "" })).toEqual(["Nombre del socio", "Contacto del ERSSAN"])
    expect(contractProblem("{{socio}}, {{apodo}} y {{edad}}")).toMatch(/apodo.*edad/)
    expect(contractProblem("Hola {{socio}")).toMatch(/llaves/)
    expect(contractProblem("Hola {socio}}")).toMatch(/llaves/)
  })
})
