import { FileText, MessageCircle } from "lucide-react"
import Link from "@/components/link"
import { MonthBars, type MonthBar } from "@/components/month-bars"
import { Drawer } from "@/components/overlays"
import { Avatar, ConnectionBadge, DetailRow, linkButton } from "@/components/page-parts"
import { identityLabels, accountCode } from "@/lib/domain/labels"
import { whatsapp } from "@/lib/domain/links"
import { formatGs, gs } from "@/lib/domain/money"
import { periodName, periodsBetween, shiftPeriod, shortPeriod } from "@/lib/domain/periods"
import { previewBills } from "@/lib/services/billing"
import { getAccount } from "@/lib/services/customers"
import { currentPeriod } from "@/lib/services/periods"
import { readingHistory } from "@/lib/services/readings"
import { debtOf, favorOf } from "@/lib/services/receivables"

type History = Awaited<ReturnType<typeof readingHistory>>
/** Los últimos meses seguidos: uno sin lectura queda vacío en vez de desaparecer */
export function consumptionBars(history: History, months: number): MonthBar[] {
  const last = history[0]?.period
  return last ? periodsBetween(shiftPeriod(last, 1 - months), last).map((period) => {
    const row = history.find((item) => item.period === period)
    return { key: period, label: shortPeriod(period).slice(0, 3), name: periodName(period), value: row?.m3 ?? null, note: row?.estimateReason && !row.settled ? "Estimado" : undefined }
  }) : []
}

export async function MemberDrawer({ id, prefix, closeHref }: { id: number; prefix: string; closeHref: string }) {
  const [account, debt, favor, history, open] = await Promise.all([getAccount(id), debtOf(id), favorOf(id), readingHistory(id, 6), currentPeriod()])
  if (!account) return null
  const { connection, customer, zone, plan, metered, category } = account, chat = whatsapp(customer.phone)
  const [next] = open ? (await previewBills({ period: open.period, connectionIds: [id] })).rows : []
  return <Drawer title="Detalle del socio" closeHref={closeHref}>
    <div className="drawer-profile"><Avatar name={customer.name} className="drawer-avatar" /><h2>{customer.name}</h2><span>{accountCode(prefix, connection.number)} · {category}</span><ConnectionBadge status={connection.status} overdue={debt.invoices} /></div>
    <div className="drawer-section"><h3>Datos fiscales y contacto</h3>
      {customer.ruc ? <DetailRow label="RUC" mono>{customer.ruc}-{customer.dv}</DetailRow> : <DetailRow label={customer.identity ? identityLabels[customer.identityType!] : "Documento"} mono={Boolean(customer.identity)}>{customer.identity ?? "Sin cargar"}</DetailRow>}
      <DetailRow label="Correo">{customer.email || "—"}</DetailRow><DetailRow label="Teléfono">{customer.phone || "—"}</DetailRow></div>
    <div className="drawer-section"><h3>Conexión de servicio</h3>
      {metered && <DetailRow label="Medidor" mono>{connection.meterNumber ?? "—"}</DetailRow>}<DetailRow label="Zona">{zone}</DetailRow><DetailRow label="Dirección">{connection.address}</DetailRow><DetailRow label="Plan">{plan}</DetailRow>
      <DetailRow label="Saldo pendiente" bold>{gs(debt.owed)}</DetailRow>{favor > 0 && <DetailRow label="A favor" bold>{gs(favor)}</DetailRow>}</div>
    {history.length > 0 && <div className="drawer-section"><div className="drawer-section-heading"><h3>Consumo · últimos 6 meses</h3><span>m³</span></div><MonthBars label="Consumo de los últimos 6 meses" data={consumptionBars(history, 6)} /></div>}
    {next?.lines.length ? <div className="drawer-invoice-box"><div><span>Próxima factura · {periodName(open!.period).split(" ")[0]}</span><strong>{gs(next.total)}</strong></div><small>Servicio {formatGs(next.water)}{next.others > 0 && ` + otros ${formatGs(next.others)}`}{next.late > 0 && ` + mora ${formatGs(next.late)}`} + ERSSAN {formatGs(next.erssan)}</small></div>
      : next?.skip && <div className="drawer-invoice-box"><small>Próxima factura: {next.skip.toLowerCase()}.</small></div>}
    <div className="drawer-actions">{chat && <a href={chat} target="_blank" rel="noopener noreferrer" className={linkButton()}><MessageCircle data-icon="inline-start" /> WhatsApp</a>}<Link href={`/socios/${id}`} className={linkButton("primary")}><FileText data-icon="inline-start" /> Ver cuenta</Link></div>
  </Drawer>
}
