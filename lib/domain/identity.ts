import { parseRuc } from "./fiscal"
import { identityLabels } from "./labels"

/** Tipo de documento de un contribuyente; los demás son los códigos de `identityLabels`. */
export const RUC = 0
/** Un socio del padrón que todavía no trajo su documento */
export const NO_IDENTITY = -1
export const documentOptions: [number, string][] = [...Object.entries(identityLabels).map(([code, label]): [number, string] => [Number(code), label]), [RUC, "RUC"], [NO_IDENTITY, "Sin documento"]]

/** Los RUC de empresas e instituciones empiezan en 80 millones; los de personas son su cédula */
export const isCompany = (ruc: string | null) => Number(ruc?.split("-")[0]) >= 80_000_000

export type Identified = { ruc: string | null; dv: number | null; identityType: number | null; identity: string | null }
const nobody: Identified = { ruc: null, dv: null, identityType: null, identity: null }

/** Valida el documento de un socio y lo deja sin puntos ni espacios; null si está mal escrito. */
export function identify(type: number, text: string): Identified | null {
  if (type === NO_IDENTITY) return nobody
  if (type === RUC) {
    const ruc = parseRuc(text)
    return ruc && { ...nobody, ruc: ruc.number, dv: ruc.dv }
  }
  const identity = text.toUpperCase().replace(/[^0-9A-Z]/g, "")
  // La cédula paraguaya son solo números; los documentos extranjeros pueden llevar letras
  const valid = type === 1 ? /^\d{4,9}$/ : /^[0-9A-Z]{4,20}$/
  return type in identityLabels && valid.test(identity) ? { ...nobody, identityType: type, identity } : null
}

/** Cómo se escribe a una persona o empresa en un comprobante */
export const onDocument = (row: Identified & { name: string }) => ({ customerName: row.name, customerRuc: row.ruc ? `${row.ruc}-${row.dv}` : null, customerIdentityType: row.identityType, customerIdentity: row.identity })
export const identification = (row: Identified) => (row.ruc ? `RUC ${row.ruc}-${row.dv}` : row.identity ? `${identityLabels[row.identityType!]} ${row.identity}` : "Sin documento")
/** Con qué se identificó al comprador de un comprobante; null si salió sin nombre. */
export const buyerDocument = (row: { customerRuc: string | null; customerIdentityType: number | null; customerIdentity: string | null }): [string, string] | null =>
  row.customerRuc ? ["RUC", row.customerRuc] : row.customerIdentity ? [identityLabels[row.customerIdentityType!], row.customerIdentity] : null
/** Lo que se escribe en el formulario para volver a cargarlo */
export const identityFields = (row: Identified) => (row.ruc ? { type: RUC, number: `${row.ruc}-${row.dv}` } : row.identity ? { type: row.identityType!, number: row.identity } : { type: NO_IDENTITY, number: "" })
