/** Zona fija: evita depender de la versión de datos horarios del servidor. */
export const TIME_ZONE = "Etc/GMT+3"

/** Cada formato se arma una sola vez: cuesta cincuenta veces más que usarlo, y una pantalla escribe cientos de fechas. */
const formatter = (options: Intl.DateTimeFormatOptions, locale = "es-PY"): ((date: Date) => string) => new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, ...options }).format

export const formatDateTime = formatter({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

export const formatTime = formatter({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** dd/mm, para listas del último tiempo */
export const formatShortDay = formatter({ day: "2-digit", month: "2-digit" })

export const formatLongDate = formatter({ weekday: "long", day: "numeric", month: "long" })

/** Fecha local AAAA-MM-DD, independiente de la zona horaria del servidor. */
export const localDate = formatter({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA")

/** De AAAA-MM-DD a dd/mm/aaaa */
export const formatDay = (day: string) => day.split("-").reverse().join("/")

const inWords = formatter({ day: "numeric", month: "long", year: "numeric" })
/** De AAAA-MM-DD a «1 de marzo de 2027», para un papel que se firma */
export const dayInWords = (day: string) => inWords(new Date(`${day}T12:00:00-03:00`))
const weekday = formatter({ weekday: "long" })
export const weekdayInWords = (day: string) => weekday(new Date(`${day}T12:00:00-03:00`))

/** «Hace 8 min», «Ayer», «24/12»: para lo que acaba de pasar */
export function agoText(date: Date, now = new Date()) {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000), day = localDate(date), today = localDate(now)
  if (minutes < 60) return minutes < 1 ? "Recién" : `Hace ${minutes} min`
  if (day === today) return `Hace ${Math.floor(minutes / 60)} h`
  return day === addDays(-1, now) ? "Ayer" : day.slice(0, 4) === today.slice(0, 4) ? formatShortDay(date) : formatDay(day)
}

/** Fecha local dentro de tantos días; negativo hacia atrás. */
export const addDays = (days: number, from = new Date()) => localDate(new Date(from.getTime() + days * 86_400_000))

/** De una fecha AAAA-MM-DD a la de tantos días después; negativo hacia atrás */
export const daysAfter = (day: string, days: number) => addDays(days, new Date(`${day}T12:00:00-03:00`))

/** AAAA-MM-DDThh:mm:ss en hora de Paraguay, el formato de SIFEN. */
export const localDateTime = (date: Date) => new Date(date.getTime() - 3 * 3_600_000).toISOString().slice(0, 19)

/** Paraguay usa UTC-3 todo el año desde octubre de 2024. */
export const startOfLocalDay = (date: Date) => new Date(`${localDate(date)}T00:00:00-03:00`)

export const startOfLocalMonth = (date: Date) => new Date(`${localDate(date).slice(0, 8)}01T00:00:00-03:00`)

/** Último día del mes, AAAA-MM-DD */
export function endOfLocalMonth(date: Date) {
  const [year, month] = localDate(date).split("-").map(Number)
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

/** Días entre dos fechas AAAA-MM-DD */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** Meses completos entre dos fechas AAAA-MM-DD */
export function fullMonths(from: string, to: string) {
  const [[year, month, day], [toYear, toMonth, toDay]] = [from, to].map((date) => date.split("-").map(Number))
  return (toYear - year) * 12 + toMonth - month - (toDay < day ? 1 : 0)
}

/** La misma fecha AAAA-MM-DD, o nada si no está en el calendario: JavaScript toma el 31 de febrero como 3 de marzo y PostgreSQL lo rechaza. */
export function validDay(text: string | undefined) {
  const time = text && /^[12]\d{3}-\d{2}-\d{2}$/.test(text) ? Date.parse(text) : NaN
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text!) ? text : undefined
}

/** Período de días completos en hora de Paraguay. Valores inválidos vuelven al mes en curso. */
export function parseRange(from: string | undefined, to: string | undefined, now = new Date()) {
  const today = localDate(now)
  const end = validDay(to) ?? today
  const start = validDay(from) ?? `${today.slice(0, 8)}01`
  const first = start <= end ? start : end
  return { fromText: first, toText: end, from: new Date(`${first}T00:00:00-03:00`), to: new Date(new Date(`${end}T00:00:00-03:00`).getTime() + 86_400_000) }
}
