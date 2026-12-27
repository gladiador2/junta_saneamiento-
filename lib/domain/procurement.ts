import { isCompany, type Identified } from "./identity"
import type { CustomerKind } from "./labels"
import { plainText } from "./words"

/** Con qué reconoce la DNCP a una contratación: SIFEN lo pide en cada factura al Estado (grupo E020). */
export type Procurement = { code: string; modality: string; entity: string; year: string; sequence: string }

/** «LP-23019-17-152345»: modalidad, entidad, año y número. Null si está mal escrito. */
export function readProcurement(text: string): Procurement | null {
  const [, modality, entity, year, number] = /^([A-Z]{2})[\s-]+(\d{5})[\s-]+(\d{2})[\s-]+(\d{1,7})$/.exec(text.trim().toUpperCase()) ?? []
  if (!modality || [entity, year, number].some((part) => !Number(part))) return null
  return { code: [modality, entity, year, number].join("-"), modality, entity, year, sequence: number.padStart(7, "0") }
}

/** «83101501-001»: los dos niveles con que el catálogo de la DNCP nombra lo que se vende */
export function catalogCode(text: string) {
  const [, general, specific] = /^(\d{8})-(\d{3,4})$/.exec(text) ?? []
  return general ? { general, specific } : null
}

/** De quién es un RUC, mientras nadie diga que es del Estado */
export const kindOf = (ruc: string | null): CustomerKind => (isCompany(ruc) ? "juridica" : "fisica")

/** Lo que la DNIT rechaza siempre */
export function kindProblem(kind: CustomerKind, { ruc }: Identified) {
  if (kind === "estado" && !ruc) return "A una entidad del Estado se le factura con su RUC: sin él, la DNIT rechaza las facturas"
  if (kind === "fisica" && isCompany(ruc)) return "Ese RUC es de una empresa o institución: cambiá el tipo de socio"
  return null
}

const state = /\b(ministerio|municipalidad|gobernacion|escuela|colegio nacional|instituto nacional|universidad nacional|(centro|puesto|unidad) (de )?salud|hospital (distrital|regional|general|nacional)|comisaria|policia|juzgado|fiscalia|poder judicial|registro civil|justicia electoral|secretaria nacional|direccion (nacional|general)|penitenciaria|ejercito|ande|essap|copaco|petropar|senasa|indert|instituto de prevision)\b/
export const looksPublic = (name: string) => state.test(plainText(name))

/** Lo que puede estar bien, pero conviene mirar dos veces */
export function kindWarning(kind: CustomerKind, { ruc }: Identified, name: string) {
  if (kind !== "estado" && looksPublic(name)) return `Por el nombre, ${name} parece una entidad del Estado. Si lo es, elegí ese tipo de socio: con otro, la DNIT rechaza sus facturas.`
  if (kind !== "fisica" && ruc && !isCompany(ruc)) return "Los RUC de empresas e instituciones empiezan en 80 millones, y este parece de una persona: la DNIT puede rechazar sus facturas."
  return null
}
