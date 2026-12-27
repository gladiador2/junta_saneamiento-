import { FileText, PartyPopper } from "lucide-react"
import Link from "@/components/link"
import { EmptyTable, ModuleStats, Pager, PersonCell, TableHeading } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { formatDay } from "@/lib/domain/dates"
import { accountCode, documentTitle } from "@/lib/domain/labels"
import { formatGs, percentOf } from "@/lib/domain/money"
import { aging, salesBook } from "@/lib/services/reports"
import { getSettings } from "@/lib/services/settings"
import { booksHref, CsvLink, RangeFilter, RangeLinks, type Range } from "./parts"

const PAGE = 50

export async function SalesSection({ range, page }: { range: Range; page: number }) {
  const { rows, totals } = await salesBook(range), shown = rows.slice((page - 1) * PAGE, page * PAGE)
  return <div className="view">
    <ModuleStats items={[{ label: "Total de ventas", value: formatGs(totals.total), unit: "Gs." }, { label: "Gravado, sin IVA", value: formatGs(totals.base), unit: "Gs." }, { label: "IVA 10 %", value: formatGs(totals.vat), unit: "Gs." }, { label: "Exonerado y exento", value: formatGs(totals.exonerated + totals.exempt), unit: "Gs." }]} />
    <Card className="table-card">
      <TableHeading title="Facturas y notas emitidas" detail={<RangeLinks section="ventas" />}><RangeFilter section="ventas" range={range} /></TableHeading>
      <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th className="phone-hidden">Fecha</th><th>Comprobante</th><th>Cliente</th><th className="number-head phone-hidden">Gravado</th><th className="number-head phone-hidden">IVA</th><th className="number-head phone-hidden">Exonerado</th><th className="number-head phone-hidden">Exento</th><th className="number-head phone-hidden">Redondeo</th><th className="number-head">Total</th></tr></thead><tbody>
        {shown.map((row) => <tr key={row.documentId} className={row.voided ? "row-muted" : undefined}><td className="mono-cell phone-hidden">{formatDay(row.day)}</td><td className="mono-cell link-cell"><Link href={`/comprobantes/${row.documentId}`}>{row.number}</Link><small className="cell-detail">{documentTitle(row.documentType)}{row.voided && " · sin efecto"}</small><small className="cell-detail phone-only">{formatDay(row.day)}</small></td><td className="invoice-client">{row.customer}<small className="cell-detail">{row.document}</small></td>{[row.base, row.vat, row.exonerated, row.exempt, -row.rounding].map((amount, at) => <td key={at} className="money-cell phone-hidden">{formatGs(amount)}</td>)}<td className="money-cell total-money">{formatGs(row.total)}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={3} className="phone-hidden">Totales de esas fechas</td><td colSpan={2} className="phone-only">Total de esas fechas</td>{[totals.base, totals.vat, totals.exonerated, totals.exempt, -totals.rounding].map((amount, at) => <td key={at} className="money-cell phone-hidden">{formatGs(amount)}</td>)}<td className="money-cell">{formatGs(totals.total)}</td></tr></tfoot></table> : <EmptyTable icon={FileText} title="No se emitió nada en esas fechas" />}</div>
      <Pager page={page} shown={shown.length} hasMore={rows.length > page * PAGE} size={PAGE} link={(pagina) => booksHref("ventas", { desde: range.fromText, hasta: range.toText, pagina })} noun="comprobantes" />
    </Card>
  </div>
}

export async function AgingSection({ page }: { page: number }) {
  const [{ rows, totals }, { accountPrefix }] = await Promise.all([aging(), getSettings()]), shown = rows.slice((page - 1) * PAGE, page * PAGE), late = totals.total - totals.current
  return <div className="view">
    <ModuleStats items={[{ label: "Por cobrar", value: formatGs(totals.total), unit: "Gs." }, { label: "Sin vencer", value: formatGs(totals.current), unit: "Gs." }, { label: "Vencido", value: formatGs(late), unit: `Gs. · ${percentOf(late, totals.total)}`, ...(late > 0 && { tone: "warning" as const }) }, { label: "Hace más de 90 días", value: formatGs(totals.older), unit: "Gs.", ...(totals.older > 0 && { tone: "warning" as const }) }]} />
    <Card className="table-card">
      <TableHeading title="Lo que debe cada cuenta, a hoy" detail="Según cuántos días pasaron desde el vencimiento"><CsvLink section="antiguedad" /></TableHeading>
      <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th>Socio</th><th className="phone-hidden">Zona</th>{["Sin vencer", "1 a 30 días", "31 a 60", "61 a 90", "Más de 90"].map((name) => <th key={name} className="number-head phone-hidden">{name}</th>)}<th className="number-head phone-only">Vencido</th><th className="number-head">Total</th></tr></thead><tbody>
        {shown.map((row) => <tr key={row.connectionId}><td><PersonCell name={row.customer} detail={accountCode(accountPrefix, row.number)} href={`/socios/${row.connectionId}`} /></td><td className="phone-hidden">{row.zone}</td>{[row.current, row.days30, row.days60, row.days90, row.older].map((amount, at) => <td key={at} className={`money-cell phone-hidden ${at && amount ? "has-balance" : ""}`}>{amount ? formatGs(amount) : ""}</td>)}<td className="money-cell has-balance phone-only">{row.total > row.current ? formatGs(row.total - row.current) : ""}</td><td className="money-cell total-money">{formatGs(row.total)}</td></tr>)}
      </tbody><tfoot><tr><td colSpan={2} className="phone-hidden">Totales</td><td className="phone-only">Totales</td>{[totals.current, totals.days30, totals.days60, totals.days90, totals.older].map((amount, at) => <td key={at} className="money-cell phone-hidden">{formatGs(amount)}</td>)}<td className="money-cell phone-only">{formatGs(late)}</td><td className="money-cell">{formatGs(totals.total)}</td></tr></tfoot></table> : <EmptyTable icon={PartyPopper} title="Nadie debe nada" />}</div>
      <Pager page={page} shown={shown.length} hasMore={rows.length > page * PAGE} size={PAGE} link={(pagina) => booksHref("antiguedad", { pagina })} noun="cuentas con deuda" />
    </Card>
  </div>
}
