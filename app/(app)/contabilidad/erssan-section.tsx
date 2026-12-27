import { CircleCheck, Landmark, Receipt } from "lucide-react"
import Link from "@/components/link"
import { registerDepositAction, voidDepositAction } from "@/app/actions/books"
import { ModalButton } from "@/components/overlays"
import { DetailRow, EmptyTable, ModuleStats, Notice, SectionCard, StatusBadge, TableHeading } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { formatDay } from "@/lib/domain/dates"
import { formatGs, formatPercent, gs } from "@/lib/domain/money"
import { periodName, shiftPeriod } from "@/lib/domain/periods"
import { erssanMonths, erssanStatement } from "@/lib/services/erssan"
import { getSettings } from "@/lib/services/settings"
import { booksHref, CsvLink } from "./parts"

const MONTHS_SHOWN = 12

export async function ErssanSection({ month, first, today }: { month: string; first: string; today: string }) {
  const thisMonth = today.slice(0, 7), oldest = shiftPeriod(thisMonth, 1 - MONTHS_SHOWN)
  const [junta, data, months] = await Promise.all([getSettings(), erssanStatement(month), erssanMonths(first > oldest ? first : oldest, thisMonth)])
  const left = data.pending + data.previous, late = left > 0 && today > data.dueOn, name = periodName(month).toLowerCase()
  return <div className="view">
    {late && <Notice tone="bad" title={`Venció el ${formatDay(data.dueOn)}`}>La tasa de {name} se depositaba antes del día 10 del mes siguiente. Faltan {gs(left)}.</Notice>}
    <ModuleStats items={[
      { label: `Facturas cobradas en ${name}`, value: formatGs(data.collected), unit: "Gs." }, { label: "Tasa que se cobró", value: formatGs(data.fee), unit: "Gs." }, { label: "Depositado de ese mes", value: formatGs(data.deposited), unit: "Gs." },
      { label: "Falta depositar", value: formatGs(Math.max(0, left)), unit: "Gs.", ...(left > 0 && { tone: "warning" as const }) },
    ]} />
    <div className="split-grid">
      <SectionCard icon={Landmark} title={`Tasa de ${name}`} detail={`${formatPercent(junta.erssanRate)} del servicio facturado, y se debe cuando el socio paga`}>
        <div className="card-details">
          <DetailRow label="Tasa incluida en los cobros del mes" mono>{gs(data.fee)}</DetailRow>
          {data.previous !== 0 && <DetailRow label={data.previous > 0 ? "Quedó de meses anteriores" : "Depositado de más antes"} mono>{gs(data.previous)}</DetailRow>}
          <DetailRow label="Depositado" mono>{gs(-data.deposited)}</DetailRow>
          <DetailRow label={left < 0 ? "Depositado de más" : "Falta depositar"} bold>{gs(Math.abs(left))}</DetailRow>
        </div>
        <p className="card-note">{left > 0 && !late ? `Se deposita hasta el ${formatDay(data.dueOn)}. ` : ""}En las facturas de {name} van {gs(data.billed)} de tasa: se suman acá a medida que se cobran. Lo que un socio paga por adelantado cuenta recién cuando cubre una factura.</p>
      </SectionCard>
      <SectionCard icon={left > 0 ? Receipt : CircleCheck} blue title={left > 0 ? "Registrar el depósito" : "No falta depositar nada"} detail={left > 0 ? "Queda asentado en la contabilidad" : `De ${name} está todo depositado`}>
        {left > 0 ? <QuickForm key={`${month}-${data.deposits.length}-${data.deposited}`} button="Registrar depósito" saved="Depósito registrado" onSave={registerDepositAction.bind(null, month)} fields={[
          { name: "amount", label: "Importe", type: "number", unit: "Gs.", value: left }, { name: "depositedOn", label: "Fecha del depósito", type: "date", value: today, max: today },
          { name: "from", label: "Salió de", options: [["banco", "Banco"], ["caja", "Caja"]] }, { name: "reference", label: "N.º de la boleta", optional: true },
        ]} /> : <p className="card-note">Cuando entren cobros con tasa, acá aparece cuánto depositar y hasta cuándo.</p>}
      </SectionCard>
    </div>
    <Card className="table-card">
      <TableHeading title={`Depósitos de ${name}`} detail="Los que se registraron como tasa de ese mes" />
      <div className="table-scroll">{data.deposits.length ? <table className="data-table table-phone"><thead><tr><th className="phone-hidden">Fecha</th><th>Boleta</th><th className="phone-hidden">Lo registró</th><th className="number-head">Importe</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
        {data.deposits.map((row) => <tr key={row.id} className={row.voidedAt ? "row-muted" : undefined}><td className="mono-cell phone-hidden">{formatDay(row.depositedOn)}</td><td>{row.reference || "—"}<small className="cell-detail phone-only">{formatDay(row.depositedOn)}</small></td><td className="phone-hidden">{row.user ?? "—"}</td><td className="money-cell total-money">{gs(row.amount)}</td>
          <td><div className="row-actions">{row.voidedAt ? <StatusBadge tone="neutral">Anulado</StatusBadge> : <ModalButton variant="text" label="Anular" title="Anular el depósito"><QuickForm button="Anular el depósito" saved="Depósito anulado" onSave={voidDepositAction.bind(null, row.id)} intro={<p className="modal-text">{gs(row.amount)} vuelven a figurar como pendientes, y se hace el asiento contrario.</p>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}</div></td></tr>)}
      </tbody></table> : <EmptyTable icon={Receipt} title="Todavía no hay depósitos de ese mes" />}</div>
    </Card>
    <Card className="table-card">
      <TableHeading title="Mes por mes" detail="Para ver de un vistazo si quedó alguno sin depositar"><CsvLink section="erssan" query={{ desde: `${first}-01`, hasta: today }} /></TableHeading>
      <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Mes</th><th className="number-head phone-hidden">Facturas cobradas</th><th className="number-head">Tasa</th><th className="number-head">Depositado</th><th className="number-head">Falta</th></tr></thead><tbody>
        {[...months].reverse().map((row) => <tr key={row.month} aria-current={row.month === month || undefined}><td className="link-cell"><Link href={booksHref("erssan", { mes: row.month })} scroll={false}>{periodName(row.month)}</Link></td><td className="money-cell phone-hidden">{formatGs(row.collected)}</td><td className="money-cell">{formatGs(row.fee)}</td><td className="money-cell">{formatGs(row.deposited)}</td><td className={`money-cell ${row.left > 0 ? "has-balance" : ""}`}>{formatGs(row.left)}</td></tr>)}
      </tbody></table></div>
    </Card>
  </div>
}
