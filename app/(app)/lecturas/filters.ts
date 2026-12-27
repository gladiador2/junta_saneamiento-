import { choiceParam, idParam, textParam, type ParamValue } from "@/lib/search-params"
import type { ReadingState } from "@/lib/services/readings"

export const readingStates: ReadingState[] = ["pendientes", "leidas", "revisar"]

/** Los filtros que se escribieron en la dirección: los comparten la lista y la hoja para salir a leer */
export const filtersOf = (params: Record<string, ParamValue>) => ({ text: textParam(params.buscar).slice(0, 100), zoneId: idParam(params.zona), state: choiceParam(params.ver, readingStates) })
