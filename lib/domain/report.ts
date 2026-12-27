import type { Cell } from "./csv"
import { formatDateTime, formatDay, type parseRange } from "./dates"
import { accountCode, viewers, type Role } from "./labels"
import { formatGs } from "./money"
import { monthDays, periodName, periodsBetween, shiftPeriod } from "./periods"

export const reportGroups = { socios: "Socios", consumo: "Consumo de agua", facturacion: "Facturación", deuda: "Deudas", cobranza: "Cobranza", cortes: "Avisos y cortes", medidores: "Medidores", caja: "Caja y contabilidad", erssan: "ERSSAN", asamblea: "Asamblea", actividad: "Actividad" }
export type ReportGroup = keyof typeof reportGroups

/** Lo que se elige antes de verlo. `doce`: los doce meses que terminan en uno. `dia`: a qué fecha. */
export type ReportFilter = "periodo" | "mes" | "doce" | "rango" | "dia" | "zona"
/** Lo elegido, ya completo. En `dia` cuenta solo el final del rango. `prefix`: las letras de las cuentas. */
export type ReportParams = { today: string; period: string; month: string; range: ReturnType<typeof parseRange>; zoneId: number | null; prefix: string }
/** Los doce meses que terminan en uno */
export const yearTo = (month: string) => periodsBetween(shiftPeriod(month, -11), month)

/** `account`: el número de una cuenta. `code`: lo que una planilla no tiene que tocar. `number`: se suma al pie. `percent`: ya escrito. `blank`: para completar a mano. */
export type ColumnKind = "text" | "account" | "code" | "day" | "time" | "number" | "percent" | "blank"
type Value = string | number | Date | null | undefined
/** Título, clase, de dónde sale y, si al pie no va la suma, qué va: nada, o lo que se calcule con todas las filas */
export type Column<T> = [label: string, kind: ColumnKind, of?: (row: T) => Value, foot?: false | ((rows: T[]) => Value)]
/** `title`: encabeza lo que sigue. `total`: lo cierra. `muted`: no cuenta, como algo anulado. */
export type RowStyle = "title" | "total" | "muted"

export type Sheet = { columns: { label: string; kind: ColumnKind }[]; rows: { cells: Cell[]; href?: string; style?: RowStyle }[]; totals: Cell[] | null; note: string | null }

type About = {
  key: string; title: string; detail: string; roles?: Role[]; filters?: ReportFilter[]
  /** En qué mes arranca, si no se elige: el que está abierto, o el anterior a este. Si no, el último facturado, o este. */
  start?: "open" | "previous"
  /** No entra en una hoja vertical */
  wide?: boolean
  /** Quiénes lo firman, impreso */
  signatures?: string[]
}
/** Qué es una fila lo dice solo `rows`. Si usa lo elegido, tiene que llevar escrito el tipo: `({ range }: ReportParams)`. */
type Definition<T> = About & {
  rows: (params: ReportParams) => Promise<T[]>
  columns: Column<NoInfer<T>>[] | ((params: ReportParams) => Column<NoInfer<T>>[])
  /** A dónde lleva la primera columna */
  href?: (row: NoInfer<T>) => string | null | undefined
  style?: (row: NoInfer<T>) => RowStyle | undefined
  /** `false`: las filas ya traen sus totales */
  footer?: false
  note?: string | ((rows: NoInfer<T>[], params: ReportParams) => string | null)
}
export type Report = Omit<About, "roles" | "filters"> & { group: ReportGroup; roles: Role[]; filters: ReportFilter[]; run: (params: ReportParams) => Promise<Sheet> }

function written(kind: ColumnKind, value: Value, prefix: string): Cell {
  if (value === null || value === undefined || value === "") return null
  if (kind === "account") return { exact: accountCode(prefix, value as number) }
  if (kind === "code") return { exact: String(value) }
  return kind === "day" ? formatDay(value as string) : value instanceof Date ? formatDateTime(value) : value
}

function footOf<T>(columns: Column<T>[], rows: T[], prefix: string) {
  const cells = columns.map(([, kind, of, foot]): Cell => (foot === false ? null : foot ? written(kind, foot(rows), prefix) : kind === "number" ? rows.reduce((sum, row) => sum + Number(of!(row) ?? 0), 0) : null))
  return rows.length && cells.some((cell) => cell !== null) ? cells.with(0, cells[0] ?? "Totales") : null
}

/** Los reportes de un tema. Lo ve quien consulta la administración, salvo que el tema o el reporte digan otra cosa. */
export const reportsOf = (group: ReportGroup, byDefault = viewers) => <T>({ rows, columns, href, style, footer, note, roles = byDefault, filters = [], ...about }: Definition<T>): Report => ({
  ...about, group, roles, filters,
  run: async (params) => {
    const found = await rows(params), shown = typeof columns === "function" ? columns(params) : columns
    return {
      columns: shown.map(([label, kind]) => ({ label, kind })),
      rows: found.map((row) => ({ cells: shown.map(([, kind, of]) => written(kind, of?.(row), params.prefix)), href: href?.(row) ?? undefined, style: style?.(row) })),
      totals: footer === false ? null : footOf(shown, found, params.prefix), note: (typeof note === "function" ? note(found, params) : note) ?? null,
    }
  },
})

/** Lo que se eligió, como va en la dirección: solo lo que el reporte usa */
export function queryOf({ filters }: Pick<Report, "filters">, { period, month, range, zoneId }: ReportParams) {
  const uses = (...any: ReportFilter[]) => any.some((filter) => filters.includes(filter))
  return { ...(uses("periodo") && { periodo: period }), ...(uses("mes", "doce") && { mes: month }), ...(uses("rango") && { desde: range.fromText }), ...(uses("rango", "dia") && { hasta: range.toText }), ...(uses("zona") && { zona: zoneId }) }
}

/** Un mes o un año enteros van con su nombre */
function daysText({ fromText: from, toText: to }: ReportParams["range"]) {
  const month = from.slice(0, 7), year = from.slice(0, 4), whole = monthDays(month)
  if (from === whole.from && to === whole.to) return periodName(month)
  if (from === `${year}-01-01` && to === `${year}-12-31`) return `Año ${year}`
  return from === to ? `El ${formatDay(from)}` : `Del ${formatDay(from)} al ${formatDay(to)}`
}
/** Lo mismo, como se lee en el papel */
export const choiceText = ({ filters }: Pick<Report, "filters">, { period, month, range, zoneId }: ReportParams, zones: { id: number; name: string }[]) => filters.map((filter) => {
  switch (filter) {
    case "periodo": return periodName(period)
    case "mes": return periodName(month)
    case "doce": return `De ${periodName(yearTo(month)[0]).toLowerCase()} a ${periodName(month).toLowerCase()}`
    case "rango": return daysText(range)
    case "dia": return `Al ${formatDay(range.toText)}`
    case "zona": return zones.find((zone) => zone.id === zoneId)?.name ?? "Todas las zonas"
  }
}).join(" · ")

/** Una celda como se lee en la pantalla o en el papel */
export const cellText = (cell: Cell) => (cell === null ? "" : typeof cell === "number" ? formatGs(cell) : typeof cell === "string" ? cell : cell.exact)
/** Lo mismo, para llevar a una planilla */
export const sheetRows = ({ columns, rows, totals }: Sheet): Cell[][] => [columns.map((column) => column.label), ...rows.map((row) => row.cells), ...(totals ? [totals] : [])]
