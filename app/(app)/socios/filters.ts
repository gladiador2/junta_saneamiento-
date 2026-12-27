import { connectionLabels, type ConnectionStatus } from "@/lib/domain/labels"
import { choiceParam, idParam, textParam, type ParamValue } from "@/lib/search-params"

const statuses = Object.keys(connectionLabels) as ConnectionStatus[]
const debts = ["con deuda", "vencida"] as const

/** Los filtros que se escribieron en la dirección: los comparten el padrón y su planilla. En «Estado» se elige también por lo que deben. */
export const filtersOf = (params: Record<string, ParamValue>) => ({
  text: textParam(params.buscar).slice(0, 100), zoneId: idParam(params.zona), planId: idParam(params.plan), status: choiceParam(params.estado, statuses), debt: choiceParam(params.estado, debts),
})
