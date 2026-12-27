import { describe, expect, it } from "vitest"
import { cityOf, searchCities } from "@/lib/sifen/cities"

const named = async (text: string) => (await searchCities(text)).map((row) => `${row.cityName}, ${row.district}, ${row.department}`)

describe("ciudades del catálogo de la DNIT", () => {
  it.each([["Ñemby", 5975], ["nemby", 5975], ["Capiatá", 3568], ["Asunción", 1], ["San Lorenzo", 6010], ["Coronel Oviedo", 2886], ["encarnacion", 2226], ["Ciudad del Este", 3383], ["Eusebio Ayala", 1839], ["1ro de marzo", 880], ["Primero de Marzo", 880]])("primero aparece la que se busca casi siempre: %s", async (text, code) => {
    expect((await searchCities(text))[0]).toMatchObject({ cityCode: code })
  })
  it("las que se llaman igual se distinguen por el distrito o el departamento", async () => {
    expect((await named("san lorenzo")).slice(0, 2)).toEqual(["SAN LORENZO, SAN LORENZO, CENTRAL", "SAN LORENZO, CONCEPCION (MUNICIPIO), CONCEPCION"])
    expect(await named("san lorenzo quiindy")).toEqual(["SAN LORENZO, QUIINDY, PARAGUARI"])
    expect((await named("san lorenzo itapua")).every((row) => row.endsWith("ITAPUA"))).toBe(true)
  })
  it("primero las ciudades y después los parajes, aunque un paraje se llame exactamente así", async () => {
    const found = await named("san juan"), cities = found.slice(0, 4), places = found.slice(4)
    expect(cities.map((row) => row.split(",")[0]).sort()).toEqual(["SAN JUAN BAUTISTA", "SAN JUAN DE ÑEEMBUCU", "SAN JUAN DEL PARANA", "SAN JUAN NEPOMUCENO"])
    expect(places.every((row) => row.startsWith("SAN JUAN, "))).toBe(true)
  })
  it("no muestra dos veces la misma, que el catálogo repite con otro código", async () => {
    expect(await named("encarnacion")).toEqual(["ENCARNACION, ENCARNACION, ITAPUA"])
    const found = await named("oviedo")
    expect(found.filter((row) => row.startsWith("CNEL. OVIEDO"))).toHaveLength(1)
    expect(new Set(found).size).toBe(found.length)
  })
  it("alcanza con el comienzo de cada palabra, desde dos letras y con pocos resultados", async () => {
    expect(await named("itaug")).toContain("ITAUGUA, ITAUGUA, CENTRAL")
    expect(await searchCities("s")).toEqual([])
    expect((await searchCities("san")).length).toBe(8)
    expect(await searchCities("Montevideo")).toEqual([])
  })
  it("de un código salen todos los que lleva la factura", async () => {
    expect(await cityOf(6106)).toEqual({ cityCode: 6106, cityName: "LAMBARE", districtCode: 169, district: "LAMBARE", departmentCode: 12, department: "CENTRAL" })
    expect(await cityOf(999_999)).toBeNull()
  })
})
