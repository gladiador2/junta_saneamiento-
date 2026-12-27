import { documentStatusLabels, documentTypes, stageLabels, type BillStage, type DocumentStatus } from "@/lib/domain/labels"
import { choiceParam, periodParam, textParam, type ParamValue } from "@/lib/search-params"

export const statuses = Object.keys(documentStatusLabels) as DocumentStatus[]
export const stages = Object.keys(stageLabels) as BillStage[]

/** Los filtros que se escribieron en la dirección: los comparten la lista y su planilla */
export function filtersOf(params: Record<string, ParamValue>) {
  const type = Number(textParam(params.tipo))
  return { text: textParam(params.buscar).slice(0, 100), type: documentTypes.includes(type) ? type : null, status: choiceParam(params.estado, statuses), stage: choiceParam(params.clase, stages), period: periodParam(params.periodo) }
}
