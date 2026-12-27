import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react"
import Link from "@/components/link"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { connectionLabels, documentStatusLabels, stageLabels, type BillStage, type ConnectionStatus, type DocumentStatus } from "@/lib/domain/labels"
import { monthDays, shiftPeriod } from "@/lib/domain/periods"
import { cn } from "@/lib/utils"

export function PageHeading({ eyebrow = "Junta de saneamiento · Paraguay", title, description, children }: { eyebrow?: string; title: string; description?: string; children?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-pulse" /> {eyebrow.toUpperCase()}</div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children && <div className="heading-actions">{children}</div>}</div>
}

/** Un enlace con cara de botón */
export const linkButton = (variant: "primary" | "outline" = "outline") => cn(buttonVariants({ variant: variant === "primary" ? "default" : "outline" }), variant === "primary" ? "primary-action" : "outline-action")

export type Tone = "good" | "warn" | "bad" | "neutral"
export const StatusBadge = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => <Badge variant="outline" className={`status-badge status-${tone}`}><span className="status-dot" />{children}</Badge>

const connectionTones: Record<ConnectionStatus, Tone> = { solicitada: "neutral", activa: "good", cortada: "bad", suspendida: "warn", baja: "neutral" }
/** Una activa con facturas vencidas se muestra «En mora» */
export const ConnectionBadge = ({ status, overdue = 0 }: { status: ConnectionStatus; overdue?: number }) =>
  status === "activa" && overdue > 0 ? <StatusBadge tone="warn">En mora</StatusBadge> : <StatusBadge tone={connectionTones[status]}>{connectionLabels[status]}</StatusBadge>

const documentTones: Record<DocumentStatus, Tone> = { pendiente: "warn", enviado: "warn", aprobado: "good", rechazado: "bad", cancelado: "neutral", inutilizado: "neutral" }
const shortStatus: Partial<Record<DocumentStatus, string>> = { pendiente: "Pendiente", enviado: "En proceso", inutilizado: "Inutilizado" }
export const DocumentBadge = ({ status }: { status: DocumentStatus }) => <StatusBadge tone={documentTones[status]}>{shortStatus[status] ?? documentStatusLabels[status]}</StatusBadge>

/** La clase de una factura del mes, si le avisa algo al socio */
export const StageBadge = ({ stage }: { stage: BillStage }) => (stage === "normal" ? null : <StatusBadge tone={stage === "desconexion" ? "bad" : "warn"}>{stageLabels[stage]}</StatusBadge>)

const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, "").split(" ").filter(Boolean).map((word) => word[0]).slice(0, 2).join("").toUpperCase()
export const Avatar = ({ name, blue, className = "person-avatar" }: { name: string; blue?: boolean; className?: string }) => <span className={`${className} ${blue ? "person-blue" : ""}`} aria-hidden>{initials(name)}</span>

/** Nombre y una línea debajo, con las iniciales al lado. Con `href`, toda la fila lleva a esa dirección. */
export function PersonCell({ name, detail, href, blue }: { name: string; detail: React.ReactNode; href?: string; blue?: boolean }) {
  return <div className="person-cell"><Avatar name={name} blue={blue} /><span><strong>{href ? <Link href={href} scroll={false} className="row-link">{name}</Link> : name}</strong><small>{detail}</small></span></div>
}

type Trend = { text: string; tone?: Tone; down?: boolean }
export function KpiCard({ label, value, icon: Icon, tone, trend, detail }: { label: string; value: string; icon: LucideIcon; tone: "teal" | "blue" | "amber" | "slate"; trend?: Trend; detail: string }) {
  const Arrow = trend?.down ? ArrowDownRight : ArrowUpRight
  return <Card className="kpi-card"><CardContent><div className="kpi-top"><span>{label}</span><span className={`kpi-icon ${tone}`}><Icon size={17} /></span></div><div className="kpi-value">{value}</div><div className="kpi-bottom">{trend && <Badge variant="outline" className={`trend-badge trend-${trend.tone ?? "good"}`}><Arrow size={12} />{trend.text}</Badge>}<span>{detail}</span></div></CardContent></Card>
}

/** Los números de arriba de una lista */
export function ModuleStats({ items }: { items: { label: string; value: string; unit?: string; tone?: "warning" }[] }) {
  return <div className="module-stats">{items.map(({ label, value, unit, tone }) => <div key={label}><span>{label}</span><strong className={tone ? "warning-number" : undefined}>{value} {unit && <small>{unit}</small>}</strong></div>)}</div>
}

/** Tarjeta con el encabezado de la plantilla: ícono, título, explicación y algo a la derecha. */
export function SectionCard({ icon: Icon, blue, title, detail, action, id, className, children }: { icon?: LucideIcon; blue?: boolean; title: string; detail?: React.ReactNode; action?: React.ReactNode; id?: string; className?: string; children: React.ReactNode }) {
  return <Card className={cn("tariff-card", className)} id={id}><CardHeader className="tariff-card-header"><div>{Icon && <span className={`tariff-section-icon ${blue ? "subscription-icon" : ""}`}><Icon size={17} /></span>}<div><CardTitle>{title}</CardTitle>{detail && <p>{detail}</p>}</div></div>{action && <div className="card-actions">{action}</div>}</CardHeader><CardContent>{children}</CardContent></Card>
}

/** Encabezado de una tabla: título y explicación a la izquierda, filtros o botones a la derecha */
export const TableHeading = ({ title, detail, children }: { title: string; detail?: React.ReactNode; children?: React.ReactNode }) =>
  <div className="table-toolbar billing-toolbar"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{children && <div className="billing-tools">{children}</div>}</div>

type Days = { desde: string; hasta: string }
/** Las fechas que más se piden, de un toque */
export function RangePresets({ today, link }: { today: string; link: (range: Days) => string }) {
  const month = today.slice(0, 7), year = Number(today.slice(0, 4)), days = (period: string): Days => { const { from, to } = monthDays(period); return { desde: from, hasta: to } }, whole = (one: number): Days => ({ desde: `${one}-01-01`, hasta: `${one}-12-31` })
  const presets: [string, Days][] = [["Este mes", days(month)], ["Mes anterior", days(shiftPeriod(month, -1))], ["Este año", whole(year)], ["Año anterior", whole(year - 1)]]
  return <span className="link-actions">{presets.map(([label, range]) => <Link key={label} href={link(range)} scroll={false} className="text-link">{label}</Link>)}</span>
}

/** Pie de una lista larga: qué filas se ven y cómo seguir */
export function Pager({ page, shown, hasMore, link, size = 50, noun }: { page: number; shown: number; hasMore: boolean; link: (page: number) => string; size?: number; noun: string }) {
  const first = (page - 1) * size
  const arrow = (to: number, label: string, Icon: LucideIcon, enabled: boolean) => (enabled ? <Link href={link(to)} scroll={false} aria-label={label}><Icon size={15} /></Link> : <span aria-disabled="true"><Icon size={15} /></span>)
  return <div className="table-footer"><span>Mostrando <strong>{shown ? `${first + 1}–${first + shown}` : "0"}</strong>{hasMore ? " y hay más" : page > 1 ? "" : ` ${noun}`}</span><div>{arrow(page - 1, "Página anterior", ChevronLeft, page > 1)}<span className="current-page">{page}</span>{arrow(page + 1, "Página siguiente", ChevronRight, hasMore)}</div></div>
}

export const EmptyTable = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) => <div className="empty-table"><Icon size={20} /><strong>{title}</strong>{children && <span>{children}</span>}</div>

export const DetailRow = ({ label, children, mono, bold }: { label: string; children: React.ReactNode; mono?: boolean; bold?: boolean }) => <div className="detail-row"><span>{label}</span><strong className={cn(mono && "mono-cell", bold && "bold-detail")}>{children}</strong></div>

const noticeIcons: Record<Tone, LucideIcon> = { good: CircleCheck, warn: TriangleAlert, bad: CircleAlert, neutral: Info }
/** Un aviso dentro de la página */
export function Notice({ tone = "neutral", title, action, children }: { tone?: Tone; title?: string; action?: React.ReactNode; children?: React.ReactNode }) {
  const Icon = noticeIcons[tone]
  return <div className={`sifen-info notice-${tone}`}><Icon size={17} /><span>{title && <strong>{title}</strong>}{title && children && " · "}{children}</span>{action && <span className="notice-action">{action}</span>}</div>
}

/** Pestañas de una pantalla: cada una es una dirección */
export const SectionTabs = ({ label, items, current }: { label: string; items: { key: string; label: string; href: string; count?: number }[]; current: string }) =>
  <nav className="section-tabs" aria-label={label}>{items.map((item) => <Link key={item.key} href={item.href} scroll={false} aria-current={item.key === current ? "page" : undefined}>{item.label}{Boolean(item.count) && <span className="nav-count">{item.count}</span>}</Link>)}</nav>
