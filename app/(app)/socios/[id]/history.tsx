import { History, ReceiptText, Waves } from "lucide-react"
import Link from "@/components/link"
import { voidOpeningAction, voidPaymentAction } from "@/app/actions/members"
import { MonthBars } from "@/components/month-bars"
import { ModalButton } from "@/components/overlays"
import { EmptyTable, SectionCard } from "@/components/page-parts"
import { QuickForm, type SaveAction } from "@/components/quick-form"
import { formatDay } from "@/lib/domain/dates"
import { serviceEventLabels, stageLabels } from "@/lib/domain/labels"
import { formatGs, formatM3, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import type { Account } from "@/lib/services/customers"
import type { StatementRow } from "@/lib/services/payments"
import type { readingHistory } from "@/lib/services/readings"
import { consumptionBars } from "../drawer"

const SHOWN = 20
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
const signed = (amount: number) => `${amount < 0 ? "−" : "+"} ${formatGs(Math.abs(amount))}`
const balanceText = (balance: number) => (balance < 0 ? `${formatGs(-balance)} a favor` : formatGs(balance))

function Movement({ row }: { row: StatementRow }) {
  const href = row.documentId ? `/comprobantes/${row.documentId}` : row.paymentId && row.reference ? `/cobros/${row.paymentId}` : null
  const name = `${row.kind === "cobro" ? "Recibo" : capital(row.kind)} ${row.reference}`.trim(), detail = [row.period && periodName(row.period), row.fine && "multa por falta de pago", row.stage !== "normal" && stageLabels[row.stage].toLowerCase(), row.dueOn && `vencía el ${formatDay(row.dueOn)}`, row.voided && "sin efecto"].filter(Boolean).join(" · ")
  return <>{href ? <Link href={href} className="text-link">{name}</Link> : <strong>{name}</strong>}<small className="cell-detail"><span className="phone-only">{formatDay(row.day)}{detail && " · "}</span>{detail}</small></>
}

/** Lo que se cargó de antes del sistema se puede quitar desde acá; una factura o un cobro, desde su pantalla */
const voidOf = (row: StatementRow): SaveAction | null => (row.voided ? null : row.receivableId ? voidOpeningAction.bind(null, row.receivableId) : row.kind === "saldo a favor anterior" ? voidPaymentAction.bind(null, row.paymentId!) : null)

export function StatementCard({ id, rows, whole, admin }: { id: number; rows: StatementRow[]; whole: boolean; admin: boolean }) {
  const shown = (whole ? rows : rows.slice(0, SHOWN)).map((row) => ({ row, undo: admin ? voidOf(row) : null })), undoable = shown.some(({ undo }) => undo)
  return <SectionCard icon={ReceiptText} title="Estado de cuenta" detail="Facturas, notas y cobros, del último al primero" className="table-card" action={rows.length > SHOWN && <Link href={whole ? `/socios/${id}` : `/socios/${id}?cuenta=completa`} scroll={false} className="text-link">{whole ? "Ver lo último" : `Ver los ${rows.length}`}</Link>}>
    {!rows.length ? <EmptyTable icon={ReceiptText} title="Sin movimientos">Cuando se le facture o se le cobre algo, aparece acá.</EmptyTable>
      : <div className="table-scroll"><table className="data-table table-fit"><thead><tr><th className="phone-hidden">Fecha</th><th>Movimiento</th><th className="number-head">Importe</th><th className="number-head">Debe</th>{undoable && <th><span className="sr-only">Acciones</span></th>}</tr></thead><tbody>
        {shown.map(({ row, undo }, at) => <tr key={at} className={row.voided ? "row-muted" : undefined}><td className="phone-hidden">{formatDay(row.day)}</td><td><Movement row={row} /></td><td className="money-cell">{signed(row.amount)}</td><td className="number-cell mono-cell">{balanceText(row.balance)}</td>
            {undoable && <td><div className="row-actions">{undo && <ModalButton variant="text" label="Anular" title={`Anular el ${row.kind} de ${gs(Math.abs(row.amount))}${row.dueOn ? `, vencido el ${formatDay(row.dueOn)}` : ""}`}><QuickForm button="Anular" saved="Saldo anulado" onSave={undo} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}</div></td>}</tr>)}
      </tbody></table></div>}
  </SectionCard>
}

type PastReadings = Awaited<ReturnType<typeof readingHistory>>
const readText = (row: PastReadings[number]) => (row.estimateReason ? <>Estimado: {row.estimateReason}{row.m3 !== row.billedM3 && <small className="cell-detail">Se había facturado {formatM3(row.billedM3)}</small>}</> : row.readOn && formatDay(row.readOn))

export function ConsumptionCard({ history }: { history: PastReadings }) {
  if (!history.length) return null
  return <SectionCard icon={Waves} blue title="Consumo de los últimos 12 meses" detail="En metros cúbicos, por período facturado">
    <MonthBars label="Consumo de los últimos 12 meses" data={consumptionBars(history, 12)} />
    <details className="more-details"><summary>Ver las lecturas</summary><div className="table-scroll"><table className="data-table table-fit"><thead><tr><th>Período</th><th className="number-head">Anterior</th><th className="number-head">Actual</th><th className="number-head">Consumo</th><th className="phone-hidden">Leído</th></tr></thead><tbody>
      {history.map((row) => <tr key={row.period}><td>{periodName(row.period)}<small className="cell-detail phone-only">{readText(row)}</small></td><td className="number-cell">{formatGs(row.previous)}</td><td className="number-cell">{row.current === null ? "—" : formatGs(row.current)}</td><td className="number-cell">{formatM3(row.m3)}</td><td className="phone-hidden">{readText(row)}</td></tr>)}
    </tbody></table></div></details>
  </SectionCard>
}

export function EventsCard({ account: { events } }: { account: Account }) {
  return <SectionCard icon={History} title="Historia de la conexión">
    <ol className="event-list">{events.map((event) => <li key={event.id}><time>{formatDay(event.happenedOn)}</time><span><strong>{serviceEventLabels[event.kind]}</strong>{event.note && <small>{event.note}</small>}</span><em>{event.user}</em></li>)}</ol>
  </SectionCard>
}
