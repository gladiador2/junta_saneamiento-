import { ArrowLeft, Banknote, BookOpenText, Coins } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { DetailRow, EmptyTable, linkButton, Notice, PageHeading, Pager, SectionCard, StatusBadge, TableHeading } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { gapText, moveLines } from "@/lib/domain/cash"
import { formatDateTime } from "@/lib/domain/dates"
import { viewers } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs, gs } from "@/lib/domain/money"
import { pageParam, type SearchParams } from "@/lib/search-params"
import { cashStatus, listCounts } from "@/lib/services/cash"
import { CountForm } from "./count-form"

export const metadata: Metadata = { title: "Arqueo de caja" }

export default async function CashPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePage(viewers)
  const page = pageParam((await searchParams).pagina), [{ balance, last, opening, moves, limit }, { rows, hasMore }] = await Promise.all([cashStatus(), listCounts(page)])
  return <>
    <PageHeading title="Arqueo de caja" description="Contar el efectivo y ver si es lo que dicen los libros."><Link href="/cobros" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Cobros</Link></PageHeading>
    <div className="view">
      <div className="side-grid">
        <SectionCard icon={Coins} title="Contar la caja" detail="Cuántos hay de cada billete y de cada moneda"><CountForm balance={balance} /></SectionCard>
        <div className="stack">
          <SectionCard icon={BookOpenText} blue title="Según los libros" detail={last ? `Desde el arqueo del ${formatDateTime(last.countedAt)}` : "Desde que se usa el sistema"}>
            <div className="card-details"><DetailRow label={last ? "Había" : "Al empezar"} mono>{gs(opening)}</DetailRow>
              {moveLines(moves).map(({ label, amount }) => <DetailRow key={`${label}${amount > 0}`} label={label} mono>{gs(amount)}</DetailRow>)}
              <DetailRow label="Tiene que haber" bold>{gs(balance)}</DetailRow></div>
            <p className="card-note">Es solo el efectivo: los cheques, las transferencias y las tarjetas van a Banco. Los gastos que se pagaron con la caja se cargan en Contabilidad, antes de contar.</p>
          </SectionCard>
          {limit > 0 && balance > limit && <Notice tone="warn" title="Hay mucho efectivo">El tope de la junta es {gs(limit)}: conviene llevar al banco lo demás.</Notice>}
          {balance < 0 && <Notice tone="warn" title="Los libros dan menos que cero">Se cargaron más gastos en efectivo que lo que entró. Suele ser un gasto que se pagó del banco, o la caja que ya había al empezar.</Notice>}
        </div>
      </div>
      <Card className="table-card">
        <TableHeading title="Arqueos hechos" detail="No se borran: si uno se contó mal, se hace otro" />
        <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th>Arqueo</th><th className="phone-hidden">Cuándo</th><th className="phone-hidden">Quién contó</th><th className="number-head phone-hidden">Según los libros</th><th className="number-head">Contado</th><th>Diferencia</th></tr></thead><tbody>
          {rows.map((row) => <tr key={row.id}><td className="mono-cell link-cell"><Link href={`/cobros/arqueo/${row.id}`} className="row-link">N.º {row.id}</Link><small className="cell-detail phone-only">{formatDateTime(row.countedAt)}</small></td><td className="phone-hidden">{formatDateTime(row.countedAt)}</td><td className="phone-hidden">{row.user ?? "—"}{row.note && <small className="cell-detail">{row.note}</small>}</td><td className="money-cell phone-hidden">{formatGs(row.expected)}</td><td className="money-cell total-money">{formatGs(row.counted)}</td>
            <td>{row.counted === row.expected ? <StatusBadge tone="good">Sin diferencia</StatusBadge> : <StatusBadge tone="warn">{gapText(row.counted - row.expected)}</StatusBadge>}</td></tr>)}
        </tbody></table> : <EmptyTable icon={Banknote} title="Todavía no se contó la caja">El primero puede dar una diferencia: el efectivo que ya había antes de usar el sistema.</EmptyTable>}</div>
        <Pager page={page} shown={rows.length} hasMore={hasMore} link={(pagina) => hrefWith("/cobros/arqueo", { pagina: pagina > 1 ? pagina : null })} noun="arqueos" />
      </Card>
    </div>
  </>
}
