import { formatDay } from "./dates"

const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"]
const PERIOD = /^2\d{3}-(0[1-9]|1[0-2])$/

export const isPeriod = (text: string | undefined): text is string => PERIOD.test(text ?? "")
/** «Diciembre 2026» */
export const periodName = (period: string) => `${months[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`
/** «dic. 26», para los ejes de un gráfico */
export const shortPeriod = (period: string) => `${months[Number(period.slice(5)) - 1].slice(0, 3).toLowerCase()} ${period.slice(2, 4)}`

const index = (period: string) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5)) - 1
/** El período de tantos meses después; negativo hacia atrás */
export function shiftPeriod(period: string, months: number) {
  const at = index(period) + months
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`
}
/** Desde qué mes vale lo que se carga: el que está abierto o, antes de abrir el primero, el más viejo con el que se puede empezar. */
export const startingPeriod = (open: string | undefined, today: string) => open ?? shiftPeriod(today.slice(0, 7), -1)
/** Cuántos meses hay de un período a otro */
export const monthsBetween = (from: string, to: string) => index(to) - index(from)
/** Todos, incluso los de las puntas */
export const periodsBetween = (from: string, to: string) => Array.from({ length: Math.max(0, monthsBetween(from, to) + 1) }, (_, at) => shiftPeriod(from, at))

/** Primer y último día del mes */
export const monthDays = (period: string) => ({ from: `${period}-01`, to: new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0)).toISOString().slice(0, 10) })
/** El que sigue, con los mismos días de corte: el mes entero, o del 21 al 20 */
export function followingPeriod({ period, endsOn }: { period: string; endsOn: string }) {
  const month = endsOn.slice(0, 7), next = shiftPeriod(month, 1), last = monthDays(next).to, sameDay = `${next}-${endsOn.slice(8)}`
  return { period: shiftPeriod(period, 1), startsOn: new Date(Date.parse(endsOn) + 86_400_000).toISOString().slice(0, 10), endsOn: endsOn === monthDays(month).to || sameDay > last ? last : sameDay }
}
/** «del 01/12/2026 al 31/12/2026» */
export const daysRange = (from: string, to: string) => `del ${formatDay(from)} al ${formatDay(to)}`
