import { generator } from "./generator"

/** Una ciudad con los tres códigos que lleva la factura */
export type City = { cityCode: number; cityName: string; districtCode: number; district: string; departmentCode: number; department: string }

/** El catálogo abrevia; quien busca escribe el nombre completo */
const abbreviations: Record<string, string> = {
  CNEL: "CORONEL", GRAL: "GENERAL", CAP: "CAPITAN", TTE: "TENIENTE", MCAL: "MARISCAL", PTE: "PRESIDENTE", DR: "DOCTOR", STA: "SANTA", STO: "SANTO", PTO: "PUERTO", COL: "COLONIA", CIA: "COMPANIA", ASENT: "ASENTAMIENTO",
  "1RO": "PRIMERO", "1RA": "PRIMERA", "2DA": "SEGUNDA", "3RA": "TERCERA",
}
const wordsOf = (text: string) => (text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().match(/[A-Z0-9]+/g) ?? []).map((word) => abbreviations[word] ?? word)
/** «SAN LORENZO (MUNICIPIO)» es la misma ciudad que «SAN LORENZO», con otro código */
const bare = (text: string) => text.replace(/\s*\((MUNICIPIO|DISTRITO|PLANTA URBANA)\)$/, "")

type Entry = { city: City; name: string; words: string[]; where: string[]; /** La que le da nombre a su distrito */ head: boolean }
let catalog: Promise<Entry[]> | undefined

async function load(): Promise<Entry[]> {
  const rows: { codigo: number; descripcion: string; distrito: number }[] = await generator.consultarCiudades(null)
  return rows.map(({ codigo, descripcion, distrito }) => {
    const found = generator.getDistrito(distrito), district = found?.descripcion ?? "", department = generator.getDepartamento(found?.departamento)?.descripcion ?? ""
    const words = wordsOf(bare(descripcion)), name = words.join(" ")
    return { city: { cityCode: codigo, cityName: descripcion, districtCode: distrito, district, departmentCode: Number(found?.departamento), department }, name, words, where: wordsOf(`${bare(district)} ${department}`), head: name === wordsOf(bare(district)).join(" ") }
  })
}
const entries = () => (catalog ??= load())

const RESULTS = 8

/** Por el comienzo de sus palabras. Se puede agregar el distrito o el departamento para distinguir las que se llaman igual. */
export async function searchCities(text: string): Promise<City[]> {
  const asked = wordsOf(text)
  if (asked.join("").length < 2) return []
  const matches = (list: string[], word: string) => list.some((other) => other.startsWith(word))
  const found = (await entries()).filter((row) => matches(row.words, asked[0]) && asked.every((word) => matches(row.words, word) || matches(row.where, word)))
  // Primero las que tienen todo en el nombre y, de esas, las cabeceras de distrito: quien escribe «San Pedro» busca la ciudad, y hay una decena de parajes que se llaman así
  const rank = (row: Entry) => (asked.every((word) => matches(row.words, word)) ? 0 : 2) + (row.head ? 0 : 1)
  const sorted = found.map((row) => ({ ...row, rank: rank(row) })).sort((a, b) => a.rank - b.rank || a.words.length - b.words.length || a.city.department.localeCompare(b.city.department) || a.city.cityName.length - b.city.cityName.length)
  const seen = new Set<string>()
  return sorted.filter(({ name, city }) => { const key = `${name}|${city.district}|${city.department}`; return !seen.has(key) && seen.add(key) }).slice(0, RESULTS).map(({ city }) => city)
}

export const cityOf = async (code: number): Promise<City | null> => (await entries()).find(({ city }) => city.cityCode === code)?.city ?? null
