import { localDate, parseRange } from "@/lib/domain/dates"
import { periodsBetween, shiftPeriod } from "@/lib/domain/periods"
import { bookkeepers, viewers, type Role } from "@/lib/domain/labels"
import { reportGroups, type Report, type ReportGroup, type ReportParams } from "@/lib/domain/report"
import { plainText } from "@/lib/domain/words"
import { idParam, periodParam, textParam, type ParamValue } from "@/lib/search-params"
import { listZones } from "@/lib/services/catalog"
import { listPeriods } from "@/lib/services/periods"
import { getSettings } from "@/lib/services/settings"
import { activity } from "./activity"
import { assembly } from "./assembly"
import { billing } from "./billing"
import { books } from "./books"
import { collection } from "./collection"
import { cuts } from "./cuts"
import { debt } from "./debt"
import { erssan } from "./erssan"
import { members } from "./members"
import { meters } from "./meters"
import { prices } from "./prices"
import { water } from "./water"

export const reports: Report[] = [...members, ...water, ...billing, ...prices, ...debt, ...collection, ...cuts, ...meters, ...books, ...erssan, ...assembly, ...activity]
export const findReport = (key: string) => reports.find((report) => report.key === key)

/** Lo que se consulta igual que un reporte, pero tiene su propia pantalla */
const screens: { group: ReportGroup; title: string; detail: string; href: string; roles: Role[] }[] = [
  ...([["diario", "Libro diario", "Todos los asientos, con sus cuentas"], ["mayor", "Libro mayor", "Los movimientos de una cuenta, con el saldo que fue quedando"], ["balance", "Sumas y saldos", "Qué se movió en cada cuenta y cómo quedó"], ["ventas", "Libro de ventas", "Las facturas y notas emitidas, una por una, con su IVA"]] as const)
    .map(([section, title, detail]) => ({ group: "caja" as const, title, detail, href: `/contabilidad?seccion=${section}`, roles: bookkeepers })),
  { group: "asamblea", title: "Papeles de la asamblea", detail: "La convocatoria, el padrón, la planilla de asistencia, los candidatos y el acta", href: "/documentos?seccion=ordinaria", roles: viewers },
]

/** Los que puede ver un rol, por tema; con `search`, los que tienen todas esas palabras */
export function reportMenu(role: Role, search = "") {
  const words = plainText(search).split(/\s+/).filter(Boolean), all = [...reports.map((report) => ({ ...report, href: `/reportes/${report.key}` })), ...screens]
  return (Object.entries(reportGroups) as [ReportGroup, string][]).flatMap(([group, label]) => {
    const items = all.filter((item) => item.group === group && item.roles.includes(role) && words.every((word) => plainText(`${item.title} ${item.detail} ${label}`).includes(word)))
    return items.length ? [{ group, label, items: items.map(({ title, detail, href }) => ({ title, detail, href })) }] : []
  })
}

/** Lo que se eligió para un reporte, completo con lo que falte, y entre qué se puede elegir */
export async function chosenFor({ start }: Pick<Report, "start">, given: Record<string, ParamValue>) {
  const today = localDate(new Date()), thisMonth = today.slice(0, 7), [opened, zones, { accountPrefix }] = await Promise.all([listPeriods(), listZones(), getSettings()])
  const periods = opened.map((row) => row.period), last = periods[0] ?? thisMonth, previous = shiftPeriod(thisMonth, -1), months = periodsBetween([periods.at(-1) ?? previous, previous].sort()[0], last > thisMonth ? last : thisMonth).reverse()
  const one = (options: string[], value: ParamValue) => options.find((option) => option === periodParam(value)), zone = idParam(given.zona)
  const params: ReportParams = {
    today, period: one(periods, given.periodo) ?? (start === "open" ? opened.find((row) => !row.closedAt) : opened.find((row) => row.documents))?.period ?? last,
    month: one(months, given.mes) ?? (start === "previous" ? previous : thisMonth), range: parseRange(textParam(given.desde), textParam(given.hasta)),
    zoneId: zones.some(({ id }) => id === zone) ? zone : null, prefix: accountPrefix,
  }
  return { params, periods, months, zones }
}
