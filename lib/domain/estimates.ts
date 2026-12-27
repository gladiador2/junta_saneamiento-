/** Reparte los m³ entre tantos períodos; los que no se pueden dividir van a los últimos. */
export function spread(total: number, periods: number) {
  const base = Math.floor(total / periods), extra = total % periods
  return Array.from({ length: periods }, (_, at) => base + (at >= periods - extra ? 1 : 0))
}

export const averageM3 = (values: number[]) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null)

/** Con consumos chicos, dos o tres m³ ya son un 60 %: pedir que se revisen haría que nadie mire los avisos. */
const TOLERANCE_M3 = 5
/** El consumo que supera en más de 60 % al promedio: puede ser una pérdida o una lectura mal copiada. */
export const isUnusual = (m3: number, average: number | null) => average !== null && m3 > average * 1.6 && m3 > average + TOLERANCE_M3
