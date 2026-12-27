import { ArrowLeft, Download, FileSearch } from "lucide-react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Fragment } from "react"
import { DateFilter, FilterForm, SelectFilter } from "@/components/filters"
import Link from "@/components/link"
import { EmptyTable, linkButton, Notice, PageHeading, RangePresets, TableHeading } from "@/components/page-parts"
import { PaperTop, Signatures } from "@/components/paper"
import { ReportTable } from "@/components/report-table"
import { PrintButton } from "@/components/small-buttons"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { formatDateTime } from "@/lib/domain/dates"
import { counted } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { cellText, choiceText, queryOf, reportGroups, type ReportFilter } from "@/lib/domain/report"
import { chosenFor, findReport } from "@/lib/reports"
import type { SearchParams } from "@/lib/search-params"
import { getSettings } from "@/lib/services/settings"

type Props = { params: Promise<{ clave: string }>; searchParams: SearchParams }

export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: findReport((await params).clave)?.title ?? "Reportes" })

/** Con más, el navegador se pone lento. La planilla los trae a todos, y los totales siempre cuentan a todos. */
const MAX_ROWS = 3_000

/** La hoja en que sale impreso. Los números de página van en el margen: los pone el navegador. */
const sheetStyle = (title: string, wide?: boolean) => `@page { size: A4${wide ? " landscape" : ""}; margin: 11mm 11mm 13mm; @bottom-left { content: "${title}"; color: #5f6d74; font: 8pt sans-serif; } @bottom-right { content: "Página " counter(page) " de " counter(pages); color: #5f6d74; font: 8pt sans-serif; } }`

export default async function ReportPage({ params, searchParams }: Props) {
  const report = findReport((await params).clave)
  if (!report) notFound()
  await requirePage(report.roles)
  const [{ params: chosen, periods, months, zones }, junta] = await Promise.all([chosenFor(report, await searchParams), getSettings()])
  const { columns, rows, totals, note } = await report.run(chosen), choice = choiceText(report, chosen, zones), here = `/reportes/${report.key}`, query = queryOf(report, chosen)
  const written = rows.slice(0, MAX_ROWS).map((row) => ({ ...row, cells: row.cells.map(cellText) })), named = (options: string[], before = "") => options.map((option): [string, string] => [option, before ? `${before} ${periodName(option).toLowerCase()}` : periodName(option)])
  // Un estado de cuentas no se cuenta por renglones: lleva títulos y totales
  const howMany = !rows.some((row) => row.style === "title") && counted(rows.length, "renglón", "renglones"), presets = report.filters.includes("rango") && <RangePresets today={chosen.today} link={(range) => hrefWith(here, { ...query, ...range })} />
  const controls: Record<ReportFilter, React.ReactNode> = {
    periodo: periods.length > 0 && <SelectFilter name="periodo" label="Mes" options={named(periods)} value={chosen.period} />,
    mes: <SelectFilter name="mes" label="Mes" options={named(months)} value={chosen.month} />,
    doce: <SelectFilter name="mes" label="Los doce meses que terminan en" options={named(months, "Hasta")} value={chosen.month} />,
    rango: <><DateFilter name="desde" label="Desde" value={chosen.range.fromText} /><DateFilter name="hasta" label="Hasta" value={chosen.range.toText} /></>,
    dia: <DateFilter name="hasta" label="Al día" value={chosen.range.toText} />,
    zona: <SelectFilter name="zona" label="Zona" all="Todas las zonas" options={zones.map(({ id, name }) => [id, name])} value={chosen.zoneId} />,
  }
  return <>
    <style>{sheetStyle(report.title, report.wide)}</style>
    <PageHeading eyebrow={reportGroups[report.group]} title={report.title} description={`${report.detail}.`}>
      <Link href="/reportes" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Reportes</Link>
      <a href={hrefWith(`${here}/csv`, query)} download className={linkButton()}><Download data-icon="inline-start" /> CSV</a>
      <PrintButton />
    </PageHeading>
    <Card className="table-card report-card">
      <div className="print-only"><PaperTop junta={junta} title={report.title} number={choice}><span>Impreso el {formatDateTime(new Date())}</span></PaperTop></div>
      <div className="no-print"><TableHeading title={choice || "Al día de hoy"} detail={(howMany || presets) && <>{howMany}{howMany && presets && " · "}{presets}</>}>
        {report.filters.length > 0 && <FilterForm><div className="filter-controls">{report.filters.map((filter) => <Fragment key={filter}>{controls[filter]}</Fragment>)}</div></FilterForm>}
      </TableHeading></div>
      {rows.length > MAX_ROWS && <Notice tone="warn" title={`Se ven los primeros ${formatGs(MAX_ROWS)} renglones de ${formatGs(rows.length)}`}>Los totales cuentan a todos, y la planilla los trae a todos. Para verlos acá, elegí menos.</Notice>}
      {rows.length ? <div className="table-scroll"><ReportTable columns={columns} rows={written} totals={totals && totals.map(cellText)} /></div> : <EmptyTable icon={FileSearch} title="No hay nada para mostrar">{report.filters.length ? "Probá con otra fecha o con otra zona." : "Todavía no pasó nada de esto en la junta."}</EmptyTable>}
      {note && <p className="table-note">{note}</p>}
      {report.signatures && <div className="print-only"><Signatures names={report.signatures} /></div>}
    </Card>
  </>
}
