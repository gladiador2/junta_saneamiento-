import { Download, Wallet } from "lucide-react"
import type { Metadata } from "next"
import { DateFilter, FilterForm, SearchBox, SelectFilter } from "@/components/filters"
import { EmptyTable, linkButton, PageHeading, Pager, PersonCell, StatusBadge } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { formatDateTime, localDate, parseRange } from "@/lib/domain/dates"
import { accountCode, counted, paymentLabels, paymentMethods, staff, viewers } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { gs } from "@/lib/domain/money"
import { choiceParam, dayParam, idParam, pageParam, textParam, type SearchParams } from "@/lib/search-params"
import { getAccount } from "@/lib/services/customers"
import { listPayments, paymentTotals } from "@/lib/services/payments"
import { getSettings } from "@/lib/services/settings"
import { CashCard, CollectCard } from "./collect"

export const metadata: Metadata = { title: "Cobros" }

export default async function PaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), params = await searchParams, canCollect = staff.includes(user.role), today = localDate(new Date())
  const text = textParam(params.buscar).slice(0, 100), from = dayParam(params.desde), to = dayParam(params.hasta), method = choiceParam(params.forma, paymentMethods), page = pageParam(params.pagina), accountId = canCollect ? idParam(params.cuenta) : null
  const range = from || to ? parseRange(from ?? "2000-01-01", to ?? today) : undefined
  const [junta, account, { rows, hasMore }, totals] = await Promise.all([getSettings(), accountId ? getAccount(accountId) : null, listPayments({ text, range, method, page }), range && !text && !method ? paymentTotals(range) : []])
  const link = (pagina: number) => hrefWith("/cobros", { buscar: text, desde: from, hasta: to, forma: method, cuenta: accountId, pagina: pagina > 1 ? pagina : null })
  const inRange = totals.reduce((sum, row) => ({ amount: sum.amount + row.amount, count: sum.count + row.count }), { amount: 0, count: 0 })
  return <>
    <PageHeading title="Cobros" description="Lo que entra a la caja y al banco, con su recibo." />
    <div className="view">
      <div className={canCollect ? "side-grid" : undefined}>
        {canCollect && <CollectCard account={account} prefix={junta.accountPrefix} today={today} />}
        <CashCard day={parseRange(today, today)} month={parseRange(undefined, today)} />
      </div>
      <Card className="table-card" id="cobros">
        <div className="table-toolbar"><FilterForm keep={accountId ? { cuenta: String(accountId) } : {}}>
          <SearchBox placeholder="Socio, cuenta o N.º de recibo…" value={text} />
          <div className="filter-controls">
            <DateFilter name="desde" label="Desde" value={from} /><DateFilter name="hasta" label="Hasta" value={to} />
            <SelectFilter name="forma" label="Forma de pago" all="Todas las formas" options={paymentMethods.map((option) => [option, paymentLabels[option]])} value={method} />
            <a href={hrefWith("/cobros/csv", { desde: range?.fromText, hasta: range?.toText })} download className={linkButton()} title={range ? undefined : "Los de este mes: elegí las fechas para bajar otros"}><Download data-icon="inline-start" /> CSV</a>
          </div>
        </FilterForm></div>
        {inRange.count > 0 && <p className="table-note"><strong>{gs(inRange.amount)}</strong> en {counted(inRange.count, "cobro", "cobros")}: {totals.map((row) => `${paymentLabels[row.method].toLowerCase()} ${gs(row.amount)}`).join(" · ")}</p>}
        <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th>Recibo</th><th>Socio</th><th className="phone-hidden">Fecha</th><th className="phone-hidden">Forma de pago</th><th className="phone-hidden">Cobró</th><th className="number-head">Importe</th></tr></thead><tbody>
          {rows.map((row) => <tr key={row.id} className={row.voidedAt ? "row-muted" : undefined}>
            <td className="mono-cell">{row.receipt}</td><td><PersonCell name={row.customer} detail={<>{accountCode(junta.accountPrefix, row.number)}<span className="phone-only"> · {formatDateTime(row.paidAt)}</span></>} href={`/cobros/${row.id}`} /></td>
            <td className="phone-hidden">{formatDateTime(row.paidAt)}</td><td className="phone-hidden">{paymentLabels[row.method]}{row.reference && <small className="cell-detail">{row.reference}</small>}</td><td className="phone-hidden">{row.user ?? "—"}</td>
            <td className="money-cell total-money">{gs(row.amount)}{row.voidedAt && <small className="cell-detail"><StatusBadge tone="neutral">Anulado</StatusBadge></small>}</td>
          </tr>)}
        </tbody></table> : <EmptyTable icon={Wallet} title="No hay cobros para mostrar">{text || range || method ? "Probá cambiando los filtros de búsqueda." : "Cuando se cobre algo, aparece acá."}</EmptyTable>}</div>
        <Pager page={page} shown={rows.length} hasMore={hasMore} link={link} noun="cobros" />
      </Card>
    </div>
  </>
}
