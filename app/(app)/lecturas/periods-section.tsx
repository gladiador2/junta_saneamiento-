import { CalendarPlus } from "lucide-react"
import Link from "@/components/link"
import { openPeriodAction, undoPeriodAction, updatePeriodDaysAction } from "@/app/actions/billing"
import { ActionButton } from "@/components/action-button"
import { ModalButton } from "@/components/overlays"
import { StatusBadge, TableHeading } from "@/components/page-parts"
import { QuickForm, type Field } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { daysRange, followingPeriod, monthDays, periodName, shiftPeriod } from "@/lib/domain/periods"
import { formatGs } from "@/lib/domain/money"
import { localDate } from "@/lib/domain/dates"
import { counted } from "@/lib/domain/labels"
import type { listPeriods } from "@/lib/services/periods"

const days = (startsOn: string, endsOn: string): Field[] => [{ name: "startsOn", label: "Desde", type: "date", value: startsOn }, { name: "endsOn", label: "Hasta", type: "date", value: endsOn }]

/** El primer mes: se elige cuál. Los demás van en orden. */
export function FirstPeriod() {
  const month = localDate(new Date()).slice(0, 7), options = [-1, 0, 1].map((by) => shiftPeriod(month, by))
  return <QuickForm button="Abrir período" saved="Período abierto" onSave={openPeriodAction} fields={[
    { name: "period", label: "Primer mes a facturar", options: options.map((period) => [period, periodName(period)]), value: month, wide: true },
    // Los días siguen al mes elegido, salvo que ya los hayan cambiado
    ...options.flatMap((period) => { const { from, to } = monthDays(period); return days(from, to).map((field): Field => ({ ...field, when: ["period", period] })) }),
  ]} />
}

type Periods = Awaited<ReturnType<typeof listPeriods>>
export function NextPeriodButton({ last }: { last: Periods[number] }) {
  const next = followingPeriod(last), name = periodName(next.period)
  return <ModalButton variant="primary" label={<><CalendarPlus data-icon="inline-start" /> Abrir {name.toLowerCase()}</>} title={`Abrir ${name.toLowerCase()}`}>
    <QuickForm button="Abrir período" saved={`${name} abierto`} onSave={openPeriodAction} intro={<p className="modal-text">{periodName(last.period)} se cierra: sus lecturas ya no se van a poder cambiar.</p>} fields={[{ name: "period", label: "Período", type: "hidden", value: next.period }, ...days(next.startsOn, next.endsOn)]} />
  </ModalButton>
}

export function PeriodsSection({ periods, canEdit }: { periods: Periods; canEdit: boolean }) {
  return <Card className="table-card">
    <TableHeading title="Períodos" detail="Se factura de a un mes. Los días son los que salen en la factura.">{canEdit && <NextPeriodButton last={periods[0]} />}</TableHeading>
    <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Período</th><th className="phone-hidden">Días</th><th className="phone-hidden">Estado</th><th className="number-head phone-hidden">Facturas</th><th className="number-head">Facturado (Gs.)</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
      {periods.map((row) => <tr key={row.period}><td><strong>{periodName(row.period)}</strong>{row.documents > 0 && <small className="cell-detail phone-only"><Link href={`/comprobantes?periodo=${row.period}`} className="text-link">{counted(row.documents, "factura", "facturas")}</Link></small>}</td><td className="phone-hidden">{daysRange(row.startsOn, row.endsOn)}</td><td className="phone-hidden"><StatusBadge tone={row.closedAt ? "neutral" : "good"}>{row.closedAt ? "Cerrado" : "Abierto"}</StatusBadge></td><td className="number-cell phone-hidden">{row.documents ? <Link href={`/comprobantes?periodo=${row.period}`} className="text-link">{row.documents}</Link> : "—"}</td><td className="money-cell">{row.total ? formatGs(row.total) : "—"}</td>
        <td><div className="row-actions">{canEdit && !row.closedAt && !row.documents && <>
          <ModalButton variant="text" label="Cambiar días" title={`Días de ${periodName(row.period).toLowerCase()}`}><QuickForm button="Guardar" onSave={updatePeriodDaysAction} fields={days(row.startsOn, row.endsOn)} /></ModalButton>
          <ActionButton variant="text" action={undoPeriodAction} ask={`Se quita ${periodName(row.period).toLowerCase()} y vuelve a quedar abierto el anterior. Solo se puede si todavía no tiene lecturas.`} done="Período quitado">Deshacer</ActionButton>
        </>}</div></td></tr>)}
    </tbody></table></div>
  </Card>
}
