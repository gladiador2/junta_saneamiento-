import { ArrowRight, BookOpenText, Check, CircleDashed, Clock3, FileCheck2, FileText, Gauge, Landmark, Scissors, Settings2, SlidersHorizontal, Sparkles, Users, Wallet, type LucideIcon } from "lucide-react"
import Link from "@/components/link"
import { ChartLegend, IncomeChart } from "@/components/income-chart"
import { linkButton } from "@/components/page-parts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { AuditGroup } from "@/lib/domain/audit"
import { agoText, formatDateTime } from "@/lib/domain/dates"
import { counted, staff, type Role } from "@/lib/domain/labels"
import { formatGs, gs, percentOf } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import type { Activity } from "@/lib/services/activity"
import type { Step } from "@/lib/services/alerts"
import type { Dashboard } from "@/lib/services/reports"

const Header = ({ title, detail, children }: { title: string; detail: string; children?: React.ReactNode }) => <CardHeader className="section-card-header"><div><CardTitle>{title}</CardTitle><p>{detail}</p></div>{children}</CardHeader>

export const ChartCard = ({ data, month }: { data: Dashboard; month: string }) => <Card className="chart-card">
  <Header title="Facturado y recaudado" detail="Por mes, en guaraníes"><span className="chart-period">Últimos {data.months.length} meses</span></Header>
  <CardContent>
    <ChartLegend><span className="chart-total">{gs(data.collected.amount)} <small>recaudado en {month}</small></span></ChartLegend>
    <IncomeChart months={data.months} />
    <details className="more-details"><summary>Ver los números</summary><div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Mes</th><th className="number-head">Facturado</th><th className="number-head">Recaudado</th></tr></thead><tbody>
      {data.months.map((row) => <tr key={row.period}><td>{periodName(row.period)}</td><td className="money-cell">{row.billed === null ? "Sin emitir" : formatGs(row.billed)}</td><td className="money-cell">{formatGs(row.collected)}</td></tr>)}
    </tbody></table></div></details>
  </CardContent>
</Card>

/** En qué quedaron las facturas de un mes, a hoy */
export function CollectionCard({ bills, period }: { bills: Dashboard["period"]; period: string }) {
  const parts = [{ key: "paid", label: "Pagado", amount: bills.paid }, { key: "pending", label: "Sin vencer", amount: bills.pending }, { key: "late", label: "Vencido", amount: bills.late }]
  return <Card className="collection-card">
    <Header title="Estado de cobros" detail={`Facturas mensuales de ${periodName(period).toLowerCase()}`} />
    <CardContent>
      <div className="collection-amount">{gs(bills.total)}</div><div className="collection-caption">Total facturado <span>·</span> {counted(bills.count, "factura", "facturas")}</div>
      <div className="collection-bar" role="img" aria-label={parts.map(({ label, amount }) => `${label}: ${percentOf(amount, bills.total)}`).join(", ")}>{parts.map(({ key, label, amount }) => amount > 0 && <span key={key} className={`bar-${key}`} style={{ flexGrow: amount }} title={`${label}: ${gs(amount)}`} />)}</div>
      <div className="collection-legend">{parts.map(({ key, label, amount }) => <div key={key}><i className={`dot-${key}`} /><span>{label}</span><small>{gs(amount)}</small><strong>{percentOf(amount, bills.total)}</strong></div>)}</div>
      <div className="collection-note"><span><Clock3 size={15} /> Falta cobrar</span><strong>{gs(bills.pending + bills.late)}</strong></div>
      <Link href={`/comprobantes?periodo=${period}`} className={`${linkButton()} full-width-button`}>Ver comprobantes <ArrowRight data-icon="inline-end" /></Link>
    </CardContent>
  </Card>
}

const groupLooks: Record<AuditGroup, [icon: LucideIcon, tone: "mint" | "sky" | "gold"]> = {
  socios: [Users, "sky"], lecturas: [Gauge, "sky"], facturacion: [FileCheck2, "mint"], cobros: [Wallet, "mint"], contabilidad: [BookOpenText, "sky"], aranceles: [SlidersHorizontal, "gold"], acceso: [Settings2, "gold"],
}
export const ActivityCard = ({ items, admin }: { items: Activity[]; admin: boolean }) => <Card className="activity-card">
  <Header title="Actividad reciente" detail="Lo que sucede en tu junta">{admin && <Link href="/ajustes?seccion=auditoria" className="text-action">Ver todo <ArrowRight size={14} /></Link>}</Header>
  <CardContent>{items.length ? items.map((item) => {
    const [groupIcon, groupTone] = groupLooks[item.group ?? "acceso"], isCut = item.title.startsWith("Corte") || item.title.startsWith("Aviso de corte"), Icon = isCut ? Scissors : groupIcon
    return <div className="activity-item" key={item.key}><div className={`activity-icon ${isCut ? "gold" : groupTone}`}><Icon size={16} /></div><div className="activity-copy"><strong>{item.href ? <Link href={item.href}>{item.title}</Link> : item.title}</strong><span>{item.detail}</span></div><time dateTime={item.at.toISOString()} title={formatDateTime(item.at)}>{agoText(item.at)}</time></div>
  }) : <p className="card-note">Todavía no pasó nada: acá se ven los cobros, las facturas y los cambios.</p>}</CardContent>
</Card>

type Shortcut = [icon: LucideIcon, look: "teal" | "blue" | "slate", title: string, detail: string, href: string]
export function QuickCard({ role, active, reading }: { role: Role; active: number; reading: string }) {
  const shortcuts: Shortcut[] = staff.includes(role) ? [
    [Gauge, "teal", "Cargar lecturas", reading, "/lecturas"],
    [Wallet, "blue", "Registrar un cobro", "Con su recibo para imprimir", "/cobros"],
    [Users, "blue", "Administrar socios", counted(active, "conexión activa", "conexiones activas"), "/socios"],
    [SlidersHorizontal, "slate", role === "administrador" ? "Configurar aranceles" : "Ver aranceles", "Planes, mínimo y servicios", "/aranceles"],
  ] : [
    [Landmark, "teal", "Tasa ERSSAN", "Lo cobrado, depositado y pendiente", "/contabilidad?seccion=erssan"],
    [BookOpenText, "blue", "Libro diario", "Asientos automáticos y manuales", "/contabilidad?seccion=diario"],
    [FileText, "slate", "Libro de ventas", "Facturas y notas del mes", "/contabilidad?seccion=ventas"],
  ]
  return <Card className="quick-card">
    <Header title="Acciones rápidas" detail="Atajos para tu jornada"><Sparkles size={16} className="muted-icon" /></Header>
    <CardContent>{shortcuts.map(([Icon, look, title, detail, href]) => <Link key={href} href={href}><span className={`quick-icon ${look}-icon`}><Icon size={17} /></span><span><strong>{title}</strong><small>{detail}</small></span><ArrowRight size={15} /></Link>)}</CardContent>
  </Card>
}

/** Lo que falta para empezar. Se va solo cuando sale la primera factura. */
export function StepsCard({ steps }: { steps: Step[] }) {
  const done = steps.filter((step) => step.done).length
  return <Card className="activity-card steps-card">
    <Header title="Primeros pasos" detail="Para emitir las primeras facturas del mes"><span className="chart-period">{done} de {steps.length} listos</span></Header>
    <CardContent><ol>{steps.map((step) => <li key={step.title} className="activity-item"><div className={`activity-icon ${step.done ? "mint" : "gold"}`}>{step.done ? <Check size={16} aria-label="Listo" /> : <CircleDashed size={16} aria-label="Pendiente" />}</div><div className="activity-copy"><strong>{step.title}</strong><span>{step.detail}</span></div>{step.href && <Link href={step.href} className="text-action">{step.done ? "Revisar" : "Ir"} <ArrowRight size={14} /></Link>}</li>)}</ol></CardContent>
  </Card>
}
