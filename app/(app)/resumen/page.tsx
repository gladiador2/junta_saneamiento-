import { Activity, Droplets, FileCheck2, ShieldCheck, Wallet } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { FilterForm, PeriodFilter } from "@/components/filters"
import { KpiCard, Notice, PageHeading } from "@/components/page-parts"
import { requirePage } from "@/lib/auth"
import { formatDateTime, formatDay, localDate } from "@/lib/domain/dates"
import { counted, readingsLeft, viewers } from "@/lib/domain/labels"
import { formatM3, gs, percentOf } from "@/lib/domain/money"
import { periodName, shiftPeriod } from "@/lib/domain/periods"
import { periodParam, type SearchParams } from "@/lib/search-params"
import { recentActivity } from "@/lib/services/activity"
import { firstSteps } from "@/lib/services/alerts"
import { listPeriods } from "@/lib/services/periods"
import { readingProgress } from "@/lib/services/readings"
import { dashboard } from "@/lib/services/reports"
import { getSettings, storedCertificate } from "@/lib/services/settings"
import { lastAnswer, pendingSummary } from "@/lib/services/transmission"
import { ActivityCard, ChartCard, CollectionCard, QuickCard, StepsCard } from "./cards"

export const metadata: Metadata = { title: "Resumen" }

const monthOf = (period: string) => periodName(period).split(" ")[0].toLowerCase()
/** Cuánto cambió contra el mes anterior. Sin nada con qué comparar, no dice nada. */
function trend(amount: number, previous: number, better: "more" | "neither") {
  if (!previous) return undefined
  const change = amount - previous
  return { text: percentOf(Math.abs(change), previous), down: change < 0, tone: better === "neither" || !change ? "neutral" as const : change > 0 ? "good" as const : "warn" as const }
}

/** Un certificado que vence deja a la junta sin facturar: se avisa un mes antes, a quien puede cambiarlo */
async function CertificateNotice() {
  const certificate = await storedCertificate(), action = <Link href="/ajustes?seccion=sifen" className="text-link">Ir a Ajustes</Link>
  if (!certificate) return null
  if ("error" in certificate) return <Notice tone="bad" title="No se puede leer el certificado de firma" action={action}>{certificate.error}</Notice>
  if (certificate.daysLeft > 30) return null
  const expired = certificate.daysLeft < 0
  return <Notice tone={expired ? "bad" : "warn"} title={expired ? "El certificado de firma venció" : `El certificado de firma vence en ${counted(certificate.daysLeft, "día", "días")}`} action={action}>{expired ? "No se pueden enviar comprobantes hasta cargar uno nuevo." : `El ${formatDay(localDate(certificate.until))}. Pedí el nuevo con tiempo: sin él no se puede facturar.`}</Notice>
}

export default async function OverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), chosen = periodParam((await searchParams).periodo), today = localDate(new Date()), thisMonth = today.slice(0, 7)
  const periods = await listPeriods(), lastBilled = periods.find((row) => row.documents > 0)?.period
  // Lo facturado de un mes se cobra en el siguiente: al día de hoy van juntos lo último que se facturó y lo que se está cobrando
  const period = chosen ?? lastBilled ?? periods[0]?.period ?? thisMonth, month = chosen ?? thisMonth
  const open = periods.find((row) => !row.closedAt)
  const [junta, data, steps, items, waiting, answer, progress] = await Promise.all([getSettings(), dashboard(period, month, today), firstSteps(user.role), recentActivity(user.role), pendingSummary(), lastAnswer(), open ? readingProgress(open.period) : null])
  const { billed, collected, overdue, water, connections } = data, inUse = connections.active + connections.cut, admin = user.role === "administrador", hasMoney = billed.amount > 0 || collected.amount > 0
  const options = [...new Set([thisMonth, ...periods.map((row) => row.period)])].sort().reverse()
  const before = `vs. ${monthOf(shiftPeriod(period, -1))}`, monthBefore = `vs. ${month === thisMonth ? `el ${Number(today.slice(8))} de ` : ""}${monthOf(shiftPeriod(month, -1))}`
  return <>
    <PageHeading title="Resumen operativo" description="Todo lo importante de tu junta, en un solo lugar."><FilterForm><PeriodFilter options={[["", "Al día de hoy"], ...options.map((option): [string, string] => [option, periodName(option)])]} value={chosen ?? ""} /></FilterForm></PageHeading>
    <div className="view">
      {admin && <CertificateNotice />}
      {(!steps.length || hasMoney) && <div className="kpi-grid">
        <KpiCard label={`Recaudado en ${monthOf(month)}`} value={gs(collected.amount)} icon={Wallet} tone="teal" trend={trend(collected.amount, collected.previous, "more")} detail={collected.previous ? monthBefore : "con recibo"} />
        <KpiCard label={`Facturado en ${monthOf(period)}`} value={gs(billed.amount)} icon={FileCheck2} tone="blue" trend={trend(billed.amount, billed.previous, "neither")} detail={billed.previous ? before : counted(billed.documents, "comprobante", "comprobantes")} />
        <KpiCard label="Morosidad a hoy" value={percentOf(overdue.connections, inUse)} icon={Activity} tone="amber" detail={overdue.connections ? `${gs(overdue.amount)} en ${counted(overdue.connections, "cuenta", "cuentas")}` : "Nadie debe nada vencido"} />
        <KpiCard label={`Agua de ${monthOf(period)}`} value={formatM3(water.m3)} icon={Droplets} tone="slate" trend={trend(water.m3, water.previous, "neither")} detail={water.previous ? before : "según los medidores"} />
      </div>}
      {steps.length > 0 ? <div className="activity-row"><StepsCard steps={steps} /><QuickCard role={user.role} active={connections.active} reading={open ? `${periodName(open.period)}, abierto` : "Primero, abrir el mes"} /></div> : <>
        <div className="dashboard-grid"><ChartCard data={data} month={monthOf(month)} /><CollectionCard bills={data.period} period={period} /></div>
        <div className="activity-row"><ActivityCard items={items} admin={admin} /><QuickCard role={user.role} active={connections.active} reading={progress ? readingsLeft(progress) : "Primero, abrir el mes"} /></div>
      </>}
      <div className="dashboard-bottom-note"><span><ShieldCheck size={14} /> {junta.sifenSending ? `Conectado con SIFEN · ambiente de ${junta.sifenProduction ? "producción" : "prueba"}` : "Envío a la DNIT apagado"}</span><span>{[answer && `Última respuesta: ${formatDateTime(answer)}`, waiting.count > 0 && `${counted(waiting.count, "comprobante espera", "comprobantes esperan")} su envío`].filter(Boolean).join(" · ")}</span></div>
    </div>
  </>
}
