import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { validateXML } from "xmllint-wasm"

const folder = path.join(import.meta.dirname, "xsd")
/** Esquemas oficiales, con las referencias apuntando a la copia local. Uno trae «dEntCont » con un espacio de más: la norma de XSD manda ignorarlo, y este validador no lo hace. */
const schemas = readdirSync(folder).map((fileName) => ({ fileName, contents: readFileSync(path.join(folder, fileName), "utf8").replace(/schemaLocation\s*=\s*"[^"]*\//g, 'schemaLocation="').replace(/ name="(\w+) +"/g, ' name="$1"') }))

/** Lo que el esquema oficial de SIFEN le encuentra a un documento firmado; vacío si cumple. */
export async function schemaErrors(xml: string) {
  const result = await validateXML({ xml: { fileName: "documento.xml", contents: xml }, schema: schemas.filter((file) => file.fileName === "siRecepDE_v150.xsd"), preload: schemas.filter((file) => file.fileName !== "siRecepDE_v150.xsd") })
  return result.errors.map((error) => error.message)
}
