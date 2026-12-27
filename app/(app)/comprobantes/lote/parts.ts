import { onAmplify } from "@/lib/db"
import { hrefWith } from "@/lib/domain/links"
import { fileParts, type PrintChoice } from "@/lib/domain/print"
import { choiceParam, idParam, textParam, type ParamValue } from "@/lib/search-params"
import { stages } from "../filters"

/** AWS corta un pedido a los 60 segundos: ahí salen de a tantas. En una computadora de la junta van todas en un solo archivo. */
const AWS_FILE = 100
export const fileLimit = () => (onAmplify() ? AWS_FILE : null)

/** Cuáles se eligieron en la dirección: lo comparten la pantalla y los archivos */
export const choiceOf = (params: Record<string, ParamValue>) => ({ zoneId: idParam(params.zona), stage: choiceParam(params.clase, stages), inactive: textParam(params.inactivos) === "1", fines: textParam(params.multas) !== "0" })

const paramsOf = ({ zoneId, stage, inactive, fines = true }: PrintChoice) => ({ zona: zoneId, clase: stage, inactivos: inactive ? 1 : null, multas: fines ? null : 0 })
export const choiceHref = (period: string, choice: PrintChoice) => hrefWith("/comprobantes/lote", { periodo: period, ...paramsOf(choice) })

/** Los archivos en que sale un grupo de facturas */
export const filesOf = (period: string, choice: PrintChoice, count: number) => fileParts(count, fileLimit()).map(({ part, from, to }, _, all) => ({
  label: all.length === 1 ? "Imprimir" : `${from} a ${to}`, href: hrefWith("/comprobantes/lote/pdf", { periodo: period, ...paramsOf(choice), parte: part > 1 ? part : null }),
}))
