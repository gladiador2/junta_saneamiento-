import { BookOpenText, ChevronRight, Droplets, Gauge, HandCoins, History, Landmark, ReceiptText, Scissors, SearchX, Users, Vote, Wallet, type LucideIcon } from "lucide-react"
import type { Metadata } from "next"
import { FilterForm, SearchBox } from "@/components/filters"
import Link from "@/components/link"
import { EmptyTable, PageHeading, SectionCard } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { counted, viewers } from "@/lib/domain/labels"
import type { ReportGroup } from "@/lib/domain/report"
import { reportMenu } from "@/lib/reports"
import { textParam, type SearchParams } from "@/lib/search-params"

export const metadata: Metadata = { title: "Reportes" }

const icons: Record<ReportGroup, LucideIcon> = { socios: Users, consumo: Droplets, facturacion: ReceiptText, deuda: HandCoins, cobranza: Wallet, cortes: Scissors, medidores: Gauge, caja: BookOpenText, erssan: Landmark, asamblea: Vote, actividad: History }

export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const { role } = await requirePage(viewers), search = textParam((await searchParams).buscar), groups = reportMenu(role, search)
  return <>
    <PageHeading title="Reportes" description="Se ven acá, se imprimen con el membrete de la junta y se bajan a una planilla."><FilterForm className="report-search"><SearchBox placeholder="Buscar un reporte" value={search} /></FilterForm></PageHeading>
    {groups.length ? <div className="report-menu">{groups.map(({ group, label, items }) => <SectionCard key={group} id={group} icon={icons[group]} title={label} detail={counted(items.length, "reporte", "reportes")}>
      <ul className="report-links">{items.map(({ title, detail, href }) => <li key={href}><Link href={href}><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={15} /></Link></li>)}</ul>
    </SectionCard>)}</div> : <Card className="table-card"><EmptyTable icon={SearchX} title="Ningún reporte tiene esas palabras">Probá con una sola, como «deuda», «consumo» o «caja».</EmptyTable></Card>}
  </>
}
