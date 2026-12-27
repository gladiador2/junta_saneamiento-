import { BookOpenText, Scale } from "lucide-react"
import Link from "@/components/link"
import { voidEntryAction } from "@/app/actions/books"
import { SelectFilter } from "@/components/filters"
import { ModalButton } from "@/components/overlays"
import { EmptyTable, ModuleStats, Pager, TableHeading } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { formatDay } from "@/lib/domain/dates"
import { entryKindLabels, type AccountKind, type EntryKind } from "@/lib/domain/labels"
import { formatGs, gs } from "@/lib/domain/money"
import { accountLedger, listAccounts, listEntries, trialBalance, type EntryRow } from "@/lib/services/bookkeeping"
import { booksHref, RangeFilter, RangeLinks, type Range } from "./parts"

const PAGE = 50
/** Las cuentas cuyo saldo normal es acreedor se muestran en positivo */
const isCredit = (kind: AccountKind) => kind === "pasivo" || kind === "patrimonio" || kind === "ingreso"
const originOf = ({ documentId, paymentId, countId }: EntryRow) => (documentId ? `/comprobantes/${documentId}` : paymentId ? `/cobros/${paymentId}` : countId ? `/cobros/arqueo/${countId}` : null)
/** En blanco se lee mejor que un cero */
const side = (amount: number) => (amount ? formatGs(amount) : "")

export async function JournalSection({ range, kind, page }: { range: Range; kind: EntryKind | null; page: number }) {
  const { rows, hasMore } = await listEntries({ range, kind, page, size: PAGE }), query = { desde: range.fromText, hasta: range.toText, tipo: kind }
  return <div className="view"><Card className="table-card">
    <TableHeading title="Asientos" detail={<RangeLinks section="diario" query={{ tipo: kind }} />}><RangeFilter section="diario" range={range} query={{ tipo: kind }}><SelectFilter name="tipo" label="Tipo de asiento" all="Todos los asientos" options={Object.entries(entryKindLabels)} value={kind} /></RangeFilter></TableHeading>
    <div className="table-scroll">{rows.length ? <table className="data-table table-phone ledger-table"><thead><tr><th className="phone-hidden">Fecha</th><th>Concepto y cuentas</th><th className="number-head">Debe</th><th className="number-head">Haber</th></tr></thead>
      {rows.map((row) => { const href = originOf(row); return <tbody key={row.id}>
        <tr className="entry-title"><td className="mono-cell phone-hidden">{formatDay(row.date)}</td><td colSpan={2} className="wrap-cell link-cell"><strong>{href ? <Link href={href}>{row.concept}</Link> : row.concept}</strong><small className="cell-detail"><span className="phone-only">{formatDay(row.date)} · </span>Asiento {row.id} · {entryKindLabels[row.kind]}{row.user && ` · ${row.user}`}{row.reversedBy && ` · Anulado por el asiento ${row.reversedBy}`}</small></td>
          <td><div className="row-actions">{row.kind === "manual" && !row.reversedBy && <ModalButton variant="text" label="Anular" title={`Anular el asiento ${row.id}`}><QuickForm button="Anular el asiento" saved="Asiento anulado" onSave={voidEntryAction.bind(null, row.id)} intro={<p className="modal-text">Un asiento no se borra: se hace el contrario, con la fecha de hoy, y quedan los dos.</p>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}</div></td></tr>
        {row.lines.map((line, at) => <tr key={at}><td className="phone-hidden" /><td className={`wrap-cell ${line.credit ? "credit-side" : ""}`}><span className="account-code">{line.code}</span> {line.name}</td><td className="money-cell">{side(line.debit)}</td><td className="money-cell">{side(line.credit)}</td></tr>)}
      </tbody> })}
    </table> : <EmptyTable icon={BookOpenText} title="No hay asientos en esas fechas">Los de facturas, cobros, notas y depósitos se hacen solos.</EmptyTable>}</div>
    <Pager page={page} shown={rows.length} hasMore={hasMore} size={PAGE} link={(pagina) => booksHref("diario", { ...query, pagina })} noun="asientos" />
  </Card></div>
}

export async function BalanceSection({ range }: { range: Range }) {
  const { rows, totals, result } = await trialBalance(range), debtor = rows.reduce((sum, row) => sum + Math.max(0, row.closing), 0)
  return <div className="view">
    <ModuleStats items={[
      { label: "Ingresos del período", value: formatGs(result.income), unit: "Gs." }, { label: "Gastos del período", value: formatGs(result.expense), unit: "Gs." },
      { label: result.net < 0 ? "Resultado: faltó" : "Resultado: quedó", value: formatGs(Math.abs(result.net)), unit: "Gs.", ...(result.net < 0 && { tone: "warning" as const }) }, { label: "Cuentas con movimiento", value: formatGs(rows.length) },
    ]} />
    <Card className="table-card">
      <TableHeading title={`Del ${formatDay(range.fromText)} al ${formatDay(range.toText)}`} detail={<RangeLinks section="balance" />}><RangeFilter section="balance" range={range} /></TableHeading>
      <div className="table-scroll">{rows.length ? <table className="data-table"><thead><tr><th>Cuenta</th><th className="number-head">Saldo anterior</th><th className="number-head">Debe</th><th className="number-head">Haber</th><th className="number-head">Saldo deudor</th><th className="number-head">Saldo acreedor</th></tr></thead><tbody>
        {rows.map((row) => <tr key={row.accountId}><td className="link-cell"><span className="account-code">{row.code}</span> <Link href={booksHref("mayor", { cuenta: row.accountId, desde: range.fromText, hasta: range.toText })}>{row.name}</Link></td><td className="money-cell">{side(row.opening)}</td><td className="money-cell">{side(row.debit)}</td><td className="money-cell">{side(row.credit)}</td><td className="money-cell">{side(Math.max(0, row.closing))}</td><td className="money-cell">{side(Math.max(0, -row.closing))}</td></tr>)}
      </tbody><tfoot><tr><td>Totales</td><td /><td className="money-cell">{formatGs(totals.debit)}</td><td className="money-cell">{formatGs(totals.credit)}</td><td className="money-cell">{formatGs(debtor)}</td><td className="money-cell">{formatGs(debtor)}</td></tr></tfoot></table> : <EmptyTable icon={Scale} title="Todavía no hay movimientos" />}</div>
      {rows.length > 0 && <p className="table-note">En «Saldo anterior», un número negativo es un saldo acreedor. Al cerrar el año, el contador pasa ingresos y gastos a resultados con un asiento manual.</p>}
    </Card>
  </div>
}

export async function LedgerSection({ range, accountId, page }: { range: Range; accountId: number | null; page: number }) {
  const accounts = await listAccounts(), id = accountId ?? accounts.find((account) => account.key === "caja")!.id, book = await accountLedger(id, range)
  const sign = book && isCredit(book.account.kind) ? -1 : 1, shown = book?.rows.slice((page - 1) * PAGE, page * PAGE) ?? [], query = { cuenta: id, desde: range.fromText, hasta: range.toText }
  const add = (key: "debit" | "credit") => book?.rows.reduce((sum, row) => sum + row[key], 0) ?? 0
  return <div className="view"><Card className="table-card">
    <TableHeading title={book ? `${book.account.code} ${book.account.name}` : "Esa cuenta no existe"} detail={<RangeLinks section="mayor" query={{ cuenta: id }} />}><RangeFilter section="mayor" range={range} query={{ cuenta: id }}><SelectFilter name="cuenta" label="Cuenta" options={accounts.map((account) => [account.id, `${account.code} ${account.name}`])} value={id} /></RangeFilter></TableHeading>
    {book && <div className="table-scroll"><table className="data-table"><thead><tr><th>Fecha</th><th>Concepto</th><th className="number-head">Debe</th><th className="number-head">Haber</th><th className="number-head">Saldo</th></tr></thead><tbody>
      {page === 1 && <tr><td className="mono-cell">{formatDay(range.fromText)}</td><td>Saldo anterior</td><td /><td /><td className="money-cell">{formatGs(sign * book.opening)}</td></tr>}
      {shown.map((row, at) => <tr key={at}><td className="mono-cell">{formatDay(row.date)}</td><td className="wrap-cell">{row.concept}<small className="cell-detail">Asiento {row.entryId}</small></td><td className="money-cell">{side(row.debit)}</td><td className="money-cell">{side(row.credit)}</td><td className="money-cell">{formatGs(sign * row.balance)}</td></tr>)}
    </tbody><tfoot><tr><td>{formatDay(range.toText)}</td><td>Saldo al final</td><td className="money-cell">{formatGs(add("debit"))}</td><td className="money-cell">{formatGs(add("credit"))}</td><td className="money-cell">{gs(sign * book.closing)}</td></tr></tfoot></table></div>}
    {book && <Pager page={page} shown={shown.length} hasMore={book.rows.length > page * PAGE} size={PAGE} link={(pagina) => booksHref("mayor", { ...query, pagina })} noun="movimientos" />}
  </Card></div>
}
