import { CircleCheck, FileCheck2, Printer, ReceiptText, ShieldCheck } from "lucide-react"
import Link from "@/components/link"
import { BillLines } from "@/components/bill-lines"
import { FilterForm, PeriodFilter, SelectFilter } from "@/components/filters"
import { IssueBills } from "@/components/issue-bills"
import { ModalButton } from "@/components/overlays"
import { EmptyTable, linkButton, ModuleStats, Notice, Pager, PersonCell, StageBadge, TableHeading } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { addDays } from "@/lib/domain/dates"
import { NOTHING_DUE } from "@/lib/domain/draft"
import { accountCode, counted } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs, formatM3, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { countUnbilled, previewBills, type PreviewRow } from "@/lib/services/billing"
import { listZones } from "@/lib/services/catalog"
import type { listPeriods } from "@/lib/services/periods"
import type { Settings } from "@/lib/services/settings"

const SIZE = 50
const sumsOf = (row: PreviewRow, taxed: boolean): [string, number][] => [
  ...(taxed ? [["IVA incluido", row.vat] as [string, number]] : []), ...(row.rounding ? [["Redondeo (SEDECO)", -row.rounding] as [string, number]] : []), ["Total de la factura", row.total],
  ...(row.previousBalance ? [["Saldo anterior", row.previousBalance] as [string, number]] : []), ...(row.fines ? [["Multas por falta de pago", row.fines] as [string, number]] : []), ...(row.credit ? [["De su saldo a favor", -row.credit] as [string, number]] : []), ["A pagar", row.toPay],
]

/** Las que no salen, juntas por motivo */
function Blocked({ rows }: { rows: PreviewRow[] }) {
  const reasons = Map.groupBy(rows, (row) => row.skip!)
  return <>{[...reasons].map(([reason, group]) => <Notice key={reason} tone="warn" title={`${counted(group.length, "factura espera", "facturas esperan")}: ${reason[0].toLowerCase()}${reason.slice(1)}`} action={reason.startsWith("Falta la lectura") ? <Link href="/lecturas?ver=pendientes" className="text-link">Cargar lecturas</Link> : undefined}>
    {group.slice(0, 6).map((row, at) => <span key={row.connectionId}>{at > 0 && ", "}<Link href={`/socios/${row.connectionId}`} className="text-link">{row.customer}</Link></span>)}{group.length > 6 && ` y ${group.length - 6} más`}.
  </Notice>)}</>
}

type IssueProps = { junta: Settings; periods: Awaited<ReturnType<typeof listPeriods>>; period: string; zoneId: number | null; page: number; canEdit: boolean }
export async function IssueSection({ junta, periods, period, zoneId, page, canEdit }: IssueProps) {
  const at = periods.findIndex((row) => row.period === period), chosen = periods[at], previous = at === 0 ? periods[1] : undefined
  const [preview, zones, left] = await Promise.all([previewBills({ period, zoneId }), listZones(), previous ? countUnbilled(previous.period) : 0])
  const ready = preview.rows.filter((row) => !row.skip), blocked = preview.rows.filter((row) => row.skip && row.skip !== NOTHING_DUE), shown = ready.slice((page - 1) * SIZE, page * SIZE)
  const month = periodName(period), taxed = junta.vatRegime === "gravada", sending = junta.sifenSending, sum = (pick: (row: PreviewRow) => number) => ready.reduce((total, row) => total + pick(row), 0)
  const readyBill = (row: PreviewRow) => ({ id: row.connectionId, name: row.customer, total: row.total + row.fine }), dueOn = addDays(junta.dueDays), fined = ready.filter((row) => row.fine > 0)
  const [warned, cutting] = (["ultimo_aviso", "desconexion"] as const).map((stage) => ready.filter((row) => row.stage === stage).length)
  const link = (pagina: number) => hrefWith("/lecturas", { paso: "emitir", periodo: period, zona: zoneId, pagina })
  return <>
    {left > 0 && <Notice tone="warn" title={`${left === 1 ? "Queda 1 factura" : `Quedan ${left} facturas`} de ${periodName(previous!.period)} sin emitir`} action={<Link href={`/lecturas?paso=emitir&periodo=${previous!.period}`} className="text-link">Ver</Link>} />}
    <ModuleStats items={[
      { label: "Listas para emitir", value: formatGs(ready.length), unit: ready.length === 1 ? "factura" : "facturas" }, { label: "Total a facturar", value: formatGs(preview.total), unit: "Gs." },
      { label: "Tasa ERSSAN", value: formatGs(sum((row) => row.erssan)), unit: "Gs." }, { label: "Ya emitidas", value: formatGs(chosen.documents), unit: chosen.documents ? `· Gs. ${formatGs(chosen.total)}` : "facturas" },
    ]} />
    <Blocked rows={blocked} />
    {fined.length > 0 && <Notice title={`${counted(fined.length, "socio lleva", "socios llevan")} multa por falta de pago: ${gs(sum((row) => row.fine))}`}>Sale en su propia factura junto con la del mes, y ya está sumada en lo que tiene que pagar.</Notice>}
    {warned + cutting > 0 && <Notice title={[warned && `${counted(warned, "sale", "salen")} con último aviso`, cutting && `${warned ? cutting : counted(cutting, "sale", "salen")} con aviso de desconexión`].filter(Boolean).join(" y ")}>Se decide solo, por las facturas que cada uno tiene vencidas.{cutting > 0 && " Con la de desconexión empieza a correr el plazo para poder cortar."}</Notice>}
    <Card className="table-card">
      <TableHeading title={`Facturas de ${month.toLowerCase()}`} detail="Así van a salir. Los importes se vuelven a calcular al emitir."><FilterForm keep={{ paso: "emitir" }}><div className="filter-controls"><SelectFilter name="zona" label="Zona" all="Todas las zonas" options={zones.map((zone) => [zone.id, zone.name])} value={zoneId} /></div>{periods.length > 1 && <PeriodFilter options={periods.slice(0, 12).map((row) => [row.period, periodName(row.period)])} value={period} />}</FilterForm></TableHeading>
      {!ready.length ? <EmptyTable icon={chosen.documents ? CircleCheck : ReceiptText} title={blocked.length ? "Ninguna está lista todavía" : chosen.documents ? `Todo ${month.toLowerCase()} está facturado` : "No hay nada para facturar"}>{blocked.length ? "Arriba dice qué le falta a cada una." : chosen.documents ? "Para corregir una, abrila desde Comprobantes." : "Las conexiones activas aparecen acá cuando tienen su lectura."}</EmptyTable>
        : <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Socio</th><th className="number-head phone-hidden">Consumo</th><th className="number-head phone-hidden">Agua</th><th className="number-head phone-hidden">Otros</th><th className="number-head phone-hidden">ERSSAN</th><th className="number-head">Total</th><th className="number-head phone-hidden">Saldo anterior</th><th className="number-head phone-hidden">A pagar</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
          {shown.map((row) => <tr key={row.connectionId}>
            <td><PersonCell name={row.customer} detail={`${accountCode(junta.accountPrefix, row.number)} · ${row.plan}`} href={`/socios/${row.connectionId}`} blue={!row.metered} /></td>
            <td className="number-cell phone-hidden">{row.reading ? formatM3(row.reading.m3) : "—"}{row.reading?.estimated && <small className="cell-detail">Estimado</small>}</td>
            <td className="money-cell phone-hidden">{formatGs(row.water)}</td><td className="money-cell muted-money phone-hidden">{row.others + row.late ? formatGs(row.others + row.late) : "—"}</td><td className="money-cell muted-money phone-hidden">{formatGs(row.erssan)}</td><td className="money-cell total-money">{formatGs(row.total)}</td>
            <td className={`money-cell phone-hidden ${row.previousBalance ? "has-balance" : "muted-money"}`}>{row.previousBalance ? formatGs(row.previousBalance) : row.credit ? `− ${formatGs(row.credit)}` : "—"}{row.fines > 0 && <small className="cell-detail">+ {formatGs(row.fines)} de multa</small>}{row.stage !== "normal" && <small className="cell-detail"><StageBadge stage={row.stage} /></small>}</td><td className="money-cell total-money phone-hidden">{formatGs(row.toPay)}</td>
            <td><div className="row-actions"><ModalButton variant="text" label="Detalle" title={`${row.customer} · ${month}`} wide><BillLines lines={row.lines} sums={sumsOf(row, taxed)} />{row.byMeter > 0 && <p className="modal-text">Por su medidor serían Gs. {formatGs(row.byMeter)}. En los dos primeros meses con medidor se cobra lo que ya pagaba, si es menos, y la factura lo informa (Reglamento de Calidad, art. 69).</p>}{row.refund > 0 && <p className="modal-text">Antes sale una nota de crédito por Gs. {formatGs(row.refund)}: se había estimado de más.</p>}</ModalButton>
              {canEdit && <IssueBills variant="text" period={period} month={month} bills={[readyBill(row)]} dueOn={dueOn} sending={sending} />}</div></td>
          </tr>)}
        </tbody></table></div>}
      {ready.length > SIZE && <Pager page={page} shown={shown.length} hasMore={page * SIZE < ready.length} link={link} size={SIZE} noun="facturas" />}
    </Card>
    {(ready.length > 0 && canEdit) || chosen.documents > 0 ? <div className="billing-bottom"><div><span className="billing-lock">{ready.length ? <ShieldCheck size={16} /> : <FileCheck2 size={16} />}</span><span><strong>{ready.length ? "Revisá antes de emitir" : `${counted(chosen.documents, "factura emitida", "facturas emitidas")} en ${month.toLowerCase()}`}</strong><small>{ready.length ? "Una vez emitida, una factura se corrige cancelándola o con una nota, no editándola." : "Se imprimen todas juntas, ordenadas por zona. No salen las de quienes ya no tienen servicio."}</small></span></div>
      <div className="heading-actions">{chosen.documents > 0 && <a href={`/comprobantes/lote?periodo=${period}`} target="_blank" rel="noopener" className={linkButton()}><Printer data-icon="inline-start" /> Imprimir las emitidas</a>}{canEdit && ready.length > 0 && <IssueBills period={period} month={month} bills={ready.map(readyBill)} dueOn={dueOn} sending={sending} />}</div></div> : null}
  </>
}
