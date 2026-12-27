import { validDay } from "@/lib/domain/dates"
import { isPeriod } from "@/lib/domain/periods"

export type ParamValue = string | string[] | undefined
export type SearchParams = Promise<Record<string, ParamValue>>

/** El primer valor de un parámetro de la dirección, o vacío. */
export const textParam = (value: ParamValue) => (Array.isArray(value) ? value[0] : value) ?? ""

export const pageParam = (value: ParamValue) => Math.min(100_000, Math.max(1, Math.trunc(Number(textParam(value))) || 1))

/** El número interno de un registro, o nada si no lo es */
export const idParam = (value: ParamValue) => (/^[1-9]\d{0,8}$/.test(textParam(value)) ? Number(textParam(value)) : null)

export const periodParam = (value: ParamValue) => (isPeriod(textParam(value)) ? textParam(value) : null)
export const dayParam = (value: ParamValue) => validDay(textParam(value)) ?? null
/** Uno de los valores admitidos, o nada */
export const choiceParam = <T extends string>(value: ParamValue, choices: readonly T[]) => choices.find((choice) => choice === textParam(value)) ?? null
