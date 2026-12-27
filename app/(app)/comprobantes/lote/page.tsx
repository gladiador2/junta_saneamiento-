import { ArrowLeft, Printer } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { notFound, redirect } from "next/navigation"
import { FilterForm, SelectFilter } from "@/components/filters"
import { EmptyTable, linkButton, Notice, PageHeading } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { counted, stageLabels, viewers } from "@/lib/domain/labels"
import { formatGs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { toHand, type MonthBill } from "@/lib/domain/print"
import { periodParam, textParam, type SearchParams } from "@/lib/search-params"
import { monthBills } from "@/lib/services/document-queries"
import { stages } from "../filters"
import { choiceHref, choiceOf, filesOf } from "./parts"

export const metadata: Metadata = { title: "Imprimir facturas" }

const count = (bills: MonthBill[], one: (bill: MonthBill) => boolean) => formatGs(bills.filter(one).length)

/** Todas las facturas del mes para imprimir y repartir, menos las de quienes ya no tienen servicio. Con `directo` se abre el archivo sin pasar por acá, si no hay nada que avisar. */
export default async function BatchPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePage(viewers)
  const params = await searchParams, period = periodParam(params.periodo)
  if (!period) notFound()
  const choice = choiceOf(params), { bills, rejected } = await monthBills(period), wide = { ...choice, zoneId: null }, chosen = toHand(bills, wide), all = filesOf(period, wide, chosen.length)
  if (textParam(params.directo) && all.length === 1 && !rejected) redirect(all[0].href)
  const without = toHand(bills, { ...wide, inactive: true }).length - toHand(bills, { ...wide, inactive: false }).length, fines = toHand(bills, { ...wide, fines: true }).filter((bill) => bill.fine).length
  const zones = [...new Map(chosen.map((bill) => [bill.zoneId, bill.zone]))].map(([zoneId, zone]) => ({ zone, rows: chosen.filter((bill) => bill.zoneId === zoneId), choice: { ...choice, zoneId } }))
  const groups = zones.length > 1 ? [{ zone: "Todas las zonas", rows: chosen, choice: wide }, ...zones] : zones
  const month = periodName(period), whole = !choice.stage
  return <>
    <PageHeading title={`Facturas de ${month}`} description="Una por hoja, en el orden en que se reparten: por zona y por número de cuenta.">
      <Link href={`/comprobantes?periodo=${period}`} className={linkButton()}><ArrowLeft data-icon="inline-start" /> Comprobantes</Link>
      {all.length === 1 && <a href={all[0].href} target="_blank" rel="noopener" className={linkButton("primary")}><Printer data-icon="inline-start" /> Imprimir {chosen.length === 1 ? "la factura" : `las ${formatGs(chosen.length)}`}</a>}
    </PageHeading>
    <div className="view">
      {rejected > 0 && <Notice tone="warn" title={`La DNIT rechazó ${counted(rejected, "factura", "facturas")} de este mes`} action={<Link href={`/comprobantes?periodo=${period}&estado=rechazado`} className={linkButton()}>Ver {rejected === 1 ? "la rechazada" : "las rechazadas"}</Link>}>{rejected === 1 ? "No sale acá: corregila y después imprimila." : "No salen acá: corregilas y después imprimilas."}</Notice>}
      <Card className="table-card">
        <div className="table-toolbar"><FilterForm keep={{ periodo: period }}><div className="filter-controls">
          <SelectFilter name="clase" label="Clase" all="Todas las clases" options={stages.map((stage) => [stage, stageLabels[stage]])} value={choice.stage} />
          {(fines > 0 || !choice.fines) && <label className="filter-check"><input type="checkbox" name="multas" value="0" defaultChecked={!choice.fines} /> Sin las multas</label>}
          {(without > 0 || choice.inactive) && <label className="filter-check"><input type="checkbox" name="inactivos" value="1" defaultChecked={choice.inactive} /> También las de quienes ya no tienen servicio</label>}
        </div></FilterForm></div>
        {chosen.length ? <div className="table-scroll"><table className="data-table table-fit"><thead><tr><th>Zona</th>{whole && stages.map((stage) => <th key={stage} className="number-head phone-hidden">{stageLabels[stage]}</th>)}<th className="number-head phone-hidden">Multas</th><th className="number-head">Facturas</th><th><span className="sr-only">Archivos</span></th></tr></thead><tbody>
          {groups.map(({ zone, rows, choice: own }) => <tr key={own.zoneId ?? "todas"}>
            <td><strong>{zone}</strong></td>{whole && stages.map((stage) => <td key={stage} className="number-cell phone-hidden">{count(rows, (bill) => bill.stage === stage && !bill.fine)}</td>)}<td className="number-cell phone-hidden">{count(rows, (bill) => bill.fine)}</td><td className="number-cell"><strong>{formatGs(rows.length)}</strong></td>
            <td><div className="row-actions">{filesOf(period, own, rows.length).map(({ label, href }) => <a key={href} href={href} target="_blank" rel="noopener" className={linkButton()} aria-label={`${zone}: ${label.toLowerCase()}`}><Printer data-icon="inline-start" /> {label}</a>)}</div></td>
          </tr>)}
        </tbody></table></div> : <EmptyTable icon={Printer} title="No hay facturas para imprimir">{bills.length ? "Con lo que elegiste arriba no queda ninguna." : rejected ? "Primero hay que corregir las que rechazó la DNIT." : `Primero hay que emitir las de ${month.toLowerCase()}.`}</EmptyTable>}
        {without > 0 && !choice.inactive && <p className="table-note">{without === 1 ? "No sale 1 de un socio" : `No salen ${without} de socios`} que ya no {without === 1 ? "tiene" : "tienen"} servicio: de baja, con el servicio cortado o suspendido. <Link href={choiceHref(period, { ...choice, inactive: true })} className="text-link">{without === 1 ? "Incluirla" : "Incluirlas"}</Link></p>}
      </Card>
    </div>
  </>
}
