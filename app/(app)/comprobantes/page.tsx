import { CheckCircle2, CircleX, Clock3, Download, FileText, MoreHorizontal, Printer, ShieldCheck } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { FilterForm, SearchBox, SelectFilter } from "@/components/filters"
import { KudePaper } from "@/components/kude-paper"
import { RouteModal } from "@/components/overlays"
import { DocumentBadge, EmptyTable, linkButton, Notice, PageHeading, Pager, StageBadge } from "@/components/page-parts"
import { SendButton } from "@/components/send-button"
import { CopyButton } from "@/components/small-buttons"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { formatDateTime, formatDay, localDate } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { accountCode, documentStatusLabels, documentTitle, documentTypes, INVOICE, staff, stageLabels, viewers, voidStatuses } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs, gs, percentOf } from "@/lib/domain/money"
import { periodName, shiftPeriod } from "@/lib/domain/periods"
import { idParam, pageParam, type SearchParams } from "@/lib/search-params"
import { documentStats, getDocument, listDocuments } from "@/lib/services/document-queries"
import { listPeriods } from "@/lib/services/periods"
import { debtOf } from "@/lib/services/receivables"
import { getSettings } from "@/lib/services/settings"
import { lastAnswer, pendingSummary } from "@/lib/services/transmission"
import { DocumentButtons } from "./buttons"
import { filtersOf, stages, statuses } from "./filters"

export const metadata: Metadata = { title: "Comprobantes" }

const monthOf = (period: string) => periodName(period).split(" ")[0].toLowerCase()

async function Preview({ id, closeHref }: { id: number; closeHref: string }) {
  const detail = await getDocument(id)
  if (!detail) return null
  const { owed } = await debtOf(detail.connection.id)
  return <RouteModal title="Vista previa · KuDE" wide closeHref={closeHref}><KudePaper detail={detail} /><div className="kude-actions"><DocumentButtons detail={detail} owed={owed} preview /></div></RouteModal>
}

export default async function DocumentsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), params = await searchParams, filter = filtersOf(params), page = pageParam(params.pagina), shown = idParam(params.ver), month = localDate(new Date()).slice(0, 7)
  const { text, type, status, stage, period } = filter, filtered = text || type || status || stage || period
  const [junta, { rows, hasMore }, stats, waiting, periods, answer] = await Promise.all([getSettings(), listDocuments({ ...filter, page }), documentStats(month), pendingSummary(), listPeriods(), lastAnswer()])
  const chosen = { buscar: text, tipo: type, clase: stage, estado: status, periodo: period }, link = (more: { pagina?: number; ver?: number }) => hrefWith("/comprobantes", { ...chosen, pagina: page > 1 ? page : null, ...more })
  return <>
    <PageHeading title="Comprobantes SIFEN" description="Facturas y notas electrónicas, y en qué quedó cada una con la DNIT.">
      {period && <a href={`/comprobantes/lote?periodo=${period}`} target="_blank" rel="noopener" className={linkButton()}><Printer data-icon="inline-start" /> Imprimir las del mes</a>}
      {staff.includes(user.role) && junta.sifenSending && waiting.count > 0 && <SendButton />}
    </PageHeading>
    <div className="view">
      <div className="invoice-kpis">
        <div><span>Emitidos este mes</span><strong>{formatGs(stats.issued)}</strong><small>{formatGs(stats.previous)} en {monthOf(shiftPeriod(month, -1))}</small></div>
        <div><span>Aprobados por la DNIT</span><strong>{formatGs(stats.approved)}</strong><small className={stats.approved ? "green-text" : undefined}><CheckCircle2 size={13} /> {stats.issued ? `${percentOf(stats.approved, stats.issued)} de los del mes` : "Nada emitido todavía"}</small></div>
        <div><span>Pendientes de envío</span><strong>{formatGs(waiting.count)}</strong><small className={waiting.count ? "amber-text" : undefined}><Clock3 size={13} /> {waiting.oldest ? `El más viejo es del ${formatDay(localDate(waiting.oldest))}` : "Nada en espera"}</small></div>
        <div><span>Rechazados</span><strong>{formatGs(waiting.rejected)}</strong><small className={waiting.rejected ? "red-text" : undefined}><CircleX size={13} /> {waiting.rejected ? "Requieren corrección" : "Ninguno"}</small></div>
      </div>
      <Card className="table-card">
        <div className="table-toolbar"><FilterForm>
          <SearchBox placeholder="Socio, cuenta, número o CDC…" value={text} />
          <div className="filter-controls">
            <SelectFilter name="tipo" label="Tipo" all="Facturas y notas" options={documentTypes.map((option) => [option, documentTitle(option)])} value={type} />
            <SelectFilter name="clase" label="Clase" all="Todas las clases" options={stages.map((option) => [option, stageLabels[option]])} value={stage} />
            <SelectFilter name="estado" label="Estado" all="Todos los estados" options={statuses.map((option) => [option, documentStatusLabels[option]])} value={status} />
            <SelectFilter name="periodo" label="Período facturado" all="Todos los períodos" options={periods.map((row) => [row.period, periodName(row.period)])} value={period} />
            <a href={hrefWith("/comprobantes/csv", chosen)} download className={linkButton()} title={period || text ? undefined : "Los emitidos este mes: elegí un período para bajar otros"}><Download data-icon="inline-start" /> Exportar</a>
          </div>
        </FilterForm></div>
        <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th className="phone-hidden">N.º de comprobante</th><th>Cliente</th><th className="phone-hidden">Fecha de emisión</th><th className="phone-hidden">CDC · Código de control</th><th className="phone-hidden">Estado SIFEN</th><th className="number-head">Importe total</th><th className="phone-hidden"><span className="sr-only">Ver</span></th></tr></thead><tbody>
          {rows.map((row) => <tr key={row.id} className={voidStatuses.includes(row.status) ? "row-muted" : undefined}>
            <td className="mono-cell phone-hidden">{numberOf(row)}<small className="cell-detail">{documentTitle(row.documentType)}{row.period && ` · ${periodName(row.period)}`}{row.withPeriod && ` · multa, con la de ${periodName(row.withPeriod).toLowerCase()}`}</small>{row.stage !== "normal" && <small className="cell-detail"><StageBadge stage={row.stage} /></small>}</td>
            <td className="invoice-client"><Link href={link({ ver: row.id })} scroll={false} className="row-link">{row.customer}</Link><small className="cell-detail">{accountCode(junta.accountPrefix, row.account)}<span className="phone-only"> · {row.documentType !== INVOICE && `${documentTitle(row.documentType)} `}{numberOf(row)}</span></small>{row.stage !== "normal" && <small className="cell-detail phone-only"><StageBadge stage={row.stage} /></small>}</td>
            <td className="phone-hidden">{formatDateTime(row.issuedAt)}</td>
            <td className="phone-hidden"><CopyButton value={row.cdc} shown={`${row.cdc.slice(0, 8)}…${row.cdc.slice(-6)}`} what="el CDC" /></td>
            <td className="phone-hidden"><DocumentBadge status={row.status} /></td>
            <td className="money-cell total-money">{gs(row.total)}<small className="cell-detail phone-only"><DocumentBadge status={row.status} /></small></td>
            <td className="phone-hidden"><Link href={`/comprobantes/${row.id}`} className="row-more" aria-label={`Abrir el ${numberOf(row)}`}><MoreHorizontal size={17} /></Link></td>
          </tr>)}
        </tbody></table> : <EmptyTable icon={FileText} title="No hay comprobantes">{filtered ? "Ninguno coincide con lo que elegiste." : "Cuando se emita una factura, aparece acá."}</EmptyTable>}</div>
        <Pager page={page} shown={rows.length} hasMore={hasMore} link={(pagina) => link({ pagina })} noun="comprobantes" />
      </Card>
      {junta.sifenSending ? <div className="sifen-info"><ShieldCheck size={16} /><span><strong>Conectado con SIFEN</strong> · Ambiente de {junta.sifenProduction ? "producción" : "prueba, sin validez fiscal"}{answer && ` · Última respuesta: ${formatDateTime(answer)}`}</span><span className="live-dot" /></div>
        : <Notice title="El envío a la DNIT está apagado" action={user.role === "administrador" && <Link href="/ajustes?seccion=sifen" className="text-link">Ir a Ajustes</Link>}>Los comprobantes se numeran y esperan. Salen cuando se prenda.</Notice>}
    </div>
    {shown && <Preview key={shown} id={shown} closeHref={link({})} />}
  </>
}
