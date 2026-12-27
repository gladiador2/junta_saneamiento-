import { describe, expect, it } from "vitest"
import { identify, RUC } from "@/lib/domain/identity"
import { catalogCode, kindProblem, kindWarning, readProcurement } from "@/lib/domain/procurement"

describe("el código de contratación de la DNCP", () => {
  it("se separa en modalidad, entidad, año y secuencia, con las cifras que pide SIFEN", () => {
    expect(readProcurement("LP-23019-17-152345")).toEqual({ code: "LP-23019-17-152345", modality: "LP", entity: "23019", year: "17", sequence: "0152345" })
    expect(readProcurement(" co 12006 18 1601401 ")).toMatchObject({ code: "CO-12006-18-1601401", sequence: "1601401" })
  })
  it.each(["", "152345", "LP-23019-17", "L-23019-17-152345", "LP-2301-17-152345", "LP-23019-2017-152345", "LP-23019-17-15234567", "LP-00000-17-152345", "LP-23019-00-152345", "LP-23019-17-0"])("«%s» no lo es", (text) => {
    expect(readProcurement(text)).toBeNull()
  })
  it("el código de catálogo lleva sus dos niveles", () => {
    expect(catalogCode("83101501-001")).toEqual({ general: "83101501", specific: "001" })
    expect(catalogCode("83101501-9999")).toEqual({ general: "83101501", specific: "9999" })
    for (const text of ["83101501", "8310150-001", "83101501-01", "83101501-00001"]) expect(catalogCode(text), text).toBeNull()
  })
})

describe("el tipo de socio", () => {
  const company = identify(RUC, "80012345-0")!, person = identify(RUC, "1234567-9")!, cedula = identify(1, "1234567")!, nobody = identify(-1, "")!

  it("al Estado se le factura con su RUC, y el RUC de una empresa no es de una persona", () => {
    expect(kindProblem("estado", cedula)).toMatch(/RUC/)
    expect(kindProblem("estado", nobody)).toMatch(/RUC/)
    expect(kindProblem("fisica", company)).toMatch(/empresa o institución/)
    for (const [kind, document] of [["estado", company], ["juridica", company], ["juridica", nobody], ["fisica", person], ["fisica", cedula], ["fisica", nobody]] as const) expect(kindProblem(kind, document), kind).toBeNull()
  })
  it.each(["Escuela Básica N.º 214", "ESCUELA GRADUADA 45", "Municipalidad de Itá", "Ministerio de Salud", "Gobernación de Central", "Puesto de Salud San Miguel", "Comisaría 5.ª", "Colegio Nacional San José", "Centro de Salud de Itá", "Juzgado de Paz"])("«%s» parece del Estado", (name) => {
    expect(kindWarning("juridica", company, name)).toMatch(/entidad del Estado/)
    expect(kindWarning("fisica", nobody, name)).toMatch(/entidad del Estado/)
    expect(kindWarning("estado", company, name)).toBeNull()
  })
  it.each(["Ana Benítez", "Despensa La Escuelita", "Almacén El Ministro", "Parroquia San José", "Comisión Vecinal San Miguel"])("«%s» no lo parece", (name) => {
    expect(kindWarning("juridica", company, name)).toBeNull()
  })
  it("un RUC de persona cargado como empresa o como Estado se avisa: la DNIT puede rechazarlo", () => {
    expect(kindWarning("juridica", person, "Ferretería Itá")).toMatch(/80 millones/)
    expect(kindWarning("estado", person, "Escuela 214")).toMatch(/80 millones/)
    expect(kindWarning("fisica", person, "Ana Benítez")).toBeNull()
  })
})
