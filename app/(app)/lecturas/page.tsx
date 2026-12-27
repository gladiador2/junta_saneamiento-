import { CalendarDays } from "lucide-react"
import type { Metadata } from "next"
import { PageHeading, SectionCard, SectionTabs } from "@/components/page-parts"
import { requirePage } from "@/lib/auth"
import { allRoles, readers, staff, viewers } from "@/lib/domain/labels"
import { daysRange, periodName } from "@/lib/domain/periods"
import { choiceParam, pageParam, periodParam, type SearchParams } from "@/lib/search-params"
import { listPeriods } from "@/lib/services/periods"
import { readingProgress } from "@/lib/services/readings"
import { getSettings } from "@/lib/services/settings"
import { filtersOf } from "./filters"
import { IssueSection } from "./issue-section"
import { FirstPeriod, PeriodsSection } from "./periods-section"
import { ReadingsSection } from "./readings-section"

export const metadata: Metadata = { title: "Lecturas y facturación" }
const steps = ["lecturas", "emitir", "periodos"] as const

export default async function ReadingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(allRoles), params = await searchParams
  const [junta, periods] = await Promise.all([getSettings(), listPeriods()]), current = periods.find((row) => !row.closedAt)
  // Quien solo lee medidores no ve importes ni emite
  const amounts = viewers.includes(user.role), step = amounts ? choiceParam(params.paso, steps) ?? "lecturas" : "lecturas"
  const heading = <PageHeading title="Lecturas y facturación" description={current ? `${periodName(current.period)}, ${daysRange(current.startsOn, current.endsOn)}. Primero las lecturas, después las facturas.` : "Cargá las lecturas de cada mes y emití las facturas."} />
  if (!current) return <>{heading}<div className="view"><SectionCard icon={CalendarDays} title="Todavía no hay un período abierto" detail="Abrí el primer mes para cargar lecturas y facturar. Los siguientes se abren desde acá, de a uno.">{staff.includes(user.role) ? <FirstPeriod /> : <p className="card-note">Lo abre quien administra o atiende la junta.</p>}</SectionCard></div></>

  const progress = await readingProgress(current.period), page = pageParam(params.pagina), filter = filtersOf(params), chosen = periodParam(params.periodo)
  const canIssue = staff.includes(user.role)
  return <>
    {heading}
    {amounts && <SectionTabs label="Pasos" current={step} items={[{ key: "lecturas", label: "1. Lecturas", href: "/lecturas", count: progress.total - progress.read }, { key: "emitir", label: "2. Emitir facturas", href: "/lecturas?paso=emitir" }, { key: "periodos", label: "Períodos", href: "/lecturas?paso=periodos" }]} />}
    <div className="view">
      {step === "lecturas" && <ReadingsSection junta={junta} period={current} progress={progress} filter={{ ...filter, page }} amounts={amounts} canEdit={readers.includes(user.role)} />}
      {step === "emitir" && <IssueSection junta={junta} periods={periods} period={periods.some((row) => row.period === chosen) ? chosen! : current.period} zoneId={filter.zoneId} page={page} canEdit={canIssue} />}
      {step === "periodos" && <PeriodsSection periods={periods} canEdit={canIssue} />}
    </div>
  </>
}
