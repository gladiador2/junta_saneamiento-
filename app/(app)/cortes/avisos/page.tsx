import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { notFound } from "next/navigation"
import { linkButton, PageHeading } from "@/components/page-parts"
import { PaperTop } from "@/components/paper"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import type { Cost } from "@/lib/domain/bill"
import { waterGuarantee, waterPlace } from "@/lib/domain/contract"
import { formatDay } from "@/lib/domain/dates"
import { accountCode, counted, overdueText, viewers } from "@/lib/domain/labels"
import { costText, formatGs, gs } from "@/lib/domain/money"
import { textParam, type SearchParams } from "@/lib/search-params"
import { getNotices } from "@/lib/services/cutoffs"
import { cutCosts } from "@/lib/services/notices"
import { getSettings } from "@/lib/services/settings"

export const metadata: Metadata = { title: "Avisos de corte" }

/** Los números que vienen separados por comas */
const idsIn = (text: string) => text.split(",").filter((part) => /^[1-9]\d{0,8}$/.test(part)).map(Number).slice(0, 500)
const costs = (list: Cost[]) => list.map(costText).join(" · ") || "Sin costo"

export default async function NoticesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePage(viewers)
  const [notices, junta, { corte, reconexion }] = await Promise.all([getNotices(idsIn(textParam((await searchParams).ids))), getSettings(), cutCosts()])
  if (!notices.length) notFound()
  return <>
    <PageHeading title={notices.length === 1 ? "Aviso de corte" : `${notices.length} avisos de corte`} description="Entregá uno a cada socio y guardá el talón firmado: el plazo se cuenta desde que lo recibe.">
      <Link href="/cortes" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Avisos y cortes</Link><PrintButton />
    </PageHeading>
    <div className="view notice-sheets">{notices.map(({ notice, ...account }) => <article key={notice.id} className="kude-paper receipt-paper notice-paper">
      <PaperTop junta={junta} title="AVISO DE CORTE" number={`N.º ${String(notice.id).padStart(6, "0")}`}><span>Fecha: {formatDay(notice.issuedOn)}</span></PaperTop>
      <div className="kude-info-grid receipt-info"><div><span>SOCIO</span><strong>{account.customer}</strong></div><div><span>CUENTA</span><strong>{accountCode(junta.accountPrefix, account.number)}{account.meterNumber && ` · Medidor ${account.meterNumber}`}</strong></div><div><span>DIRECCIÓN</span><strong>{[account.address, account.reference, account.zone].filter(Boolean).join(", ")}</strong></div></div>
      <p className="notice-text">Su cuenta tiene <strong>{overdueText(notice.invoices, notice.others)}</strong>. Le pedimos que pague el total de su deuda dentro de los <strong>{counted(junta.cutNoticeDays, "día", "días")}</strong> de recibir este aviso. Si no lo hace, desde el <strong>{formatDay(notice.cutOn)}</strong> la junta podrá cortar el servicio (artículo 81 del Reglamento de Calidad de ERSSAN).</p>
      <table className="kude-table"><tbody>
        <tr><td>Facturas vencidas</td><td>{formatGs(notice.debt)}</td></tr><tr><td>Recargo por mora al {formatDay(notice.issuedOn)}</td><td>{formatGs(notice.late)}</td></tr>
        {notice.others > 0 && <tr><td>Multas y otros cargos vencidos (no cuentan para el corte)</td><td>{formatGs(notice.others)}</td></tr>}
      </tbody><tfoot><tr><td>TOTAL ADEUDADO</td><td>{gs(notice.debt + notice.late + notice.others)}</td></tr></tfoot></table>
      <p className="notice-text">Si se corta el servicio, además se cobran la desconexión (<strong>{costs(corte)}</strong>) y la reconexión (<strong>{costs(reconexion)}</strong>).</p>
      <p className="notice-text">{waterGuarantee(waterPlace(junta))}</p>
      <p className="notice-text notice-small">{junta.paymentPlaces && <>Para pagar: {junta.paymentPlaces}. </>}Si el atraso se debe a una causa de la junta, avísenos dentro de las 24 horas de recibir este aviso{junta.claims && <>: {junta.claims}</>}.{junta.erssanContact && <> También puede acudir al ente regulador. {junta.erssanContact}.</>} Si ya pagó, no tenga en cuenta este aviso.</p>
      <div className="notice-signature"><span>Recibido por (firma y aclaración)</span><span>C.I. N.º</span><span>Fecha</span></div>
    </article>)}</div>
  </>
}
