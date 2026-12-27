import { CircleCheck, MessageCircle } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { cancelNoticeAction } from "@/app/actions/cutoffs"
import { FilterForm, SelectFilter } from "@/components/filters"
import { CheckAll, IssueNotices } from "@/components/issue-notices"
import { ModalButton } from "@/components/overlays"
import { EmptyTable, PageHeading, PersonCell, SectionTabs, TableHeading } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { CutButton, ReconnectButton } from "@/components/service-buttons"
import { PrintButton } from "@/components/small-buttons"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { daysBetween, formatDay, localDate } from "@/lib/domain/dates"
import { accountCode, counted, overdueText, staff, viewers } from "@/lib/domain/labels"
import { hrefWith, whatsapp } from "@/lib/domain/links"
import { gs } from "@/lib/domain/money"
import { choiceParam, idParam, type SearchParams } from "@/lib/search-params"
import { listZones } from "@/lib/services/catalog"
import { listCutoffs, proposedFees, type CutoffRow, type CutStage } from "@/lib/services/cutoffs"
import { getSettings } from "@/lib/services/settings"

export const metadata: Metadata = { title: "Avisos y cortes" }

const steps = ["avisar", "plazo", "cortar", "cortadas"] as const
type Step = (typeof steps)[number]
const stageOf: Record<Step, CutStage> = { avisar: "avisar", plazo: "en plazo", cortar: "cortar", cortadas: "cortada" }
const tabs: Record<Step, string> = { avisar: "1. Para avisar", plazo: "2. Avisadas, en plazo", cortar: "3. Para cortar", cortadas: "Cortadas" }

export default async function CutoffsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), params = await searchParams, canEdit = staff.includes(user.role), admin = user.role === "administrador"
  const step = choiceParam(params.paso, steps) ?? "avisar", zoneId = idParam(params.zona), today = localDate(new Date())
  const [junta, zones, all, cutFees, reconnectFees] = await Promise.all([getSettings(), listZones(), listCutoffs({ zoneId }), proposedFees("corte"), proposedFees("reconexion")])
  const rows = all.filter((row) => row.stage === stageOf[step]), term = counted(junta.cutNoticeDays, "día", "días")
  const details: Record<Step, string> = {
    avisar: `Deben ${junta.cutInvoices === 1 ? "una factura vencida" : `${junta.cutInvoices} facturas vencidas`} o más y todavía no se les avisó. A quien ya las debía al emitirse el mes le avisa su propia factura.`,
    plazo: `Tienen ${term} desde que recibieron el aviso. Si pagan, salen solas de la lista.`,
    cortar: "Pasó el plazo del aviso y siguen debiendo.",
    cortadas: "Se reconectan cuando pagan lo vencido.",
  }
  const empty: Record<Step, [title: string, detail: string]> = {
    avisar: ["Nadie para avisar", "Cuando una cuenta junte esas facturas vencidas, aparece acá."], plazo: ["No hay avisos corriendo", "Los que se hagan aparecen acá hasta que venza su plazo."],
    cortar: ["Nada para cortar", "Aparecen acá las que recibieron el aviso y no pagaron en su plazo."], cortadas: ["No hay conexiones cortadas", ""],
  }
  const reminder = (row: CutoffRow) => whatsapp(row.phone, `Hola, ${row.customer}. Le escribimos de ${junta.name}: su cuenta ${accountCode(junta.accountPrefix, row.number)} tiene ${overdueText(row.invoices, row.overdue - row.service)} por ${gs(row.overdue)}.${row.cutOn && row.stage !== "cortada" ? ` Para evitar el corte, puede pagar hasta el ${formatDay(row.cutOn)}.` : ""}${junta.paymentPlaces ? ` Para pagar: ${junta.paymentPlaces}.` : ""} Si ya pagó, no tenga en cuenta este mensaje.`)
  return <>
    <PageHeading title="Avisos y cortes" description={`Con ${counted(junta.cutInvoices, "factura vencida", "facturas vencidas")} se avisa, y ${term} después de entregado el aviso se puede cortar.`} />
    <SectionTabs label="Pasos" current={step} items={steps.map((key) => ({ key, label: tabs[key], href: hrefWith("/cortes", { paso: key === "avisar" ? null : key, zona: zoneId }), count: all.filter((row) => row.stage === stageOf[key]).length }))} />
    <div className="view">
      <Card className="table-card">
        <TableHeading title={tabs[step].replace(/^\d\. /, "")} detail={details[step]}>
          <FilterForm keep={step === "avisar" ? {} : { paso: step }}><div className="filter-controls"><SelectFilter name="zona" label="Zona" all="Todas las zonas" options={zones.map((zone) => [zone.id, zone.name])} value={zoneId} /></div></FilterForm>
          {step === "cortar" && rows.length > 0 && <PrintButton>Imprimir la lista</PrintButton>}
        </TableHeading>
        <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr>
          {step === "avisar" && canEdit && <th className="select-cell"><CheckAll /></th>}
          <th>Socio</th><th className="phone-hidden">Dirección</th><th className="phone-hidden">Facturas</th>{(step === "plazo" || step === "cortar") && <><th className="phone-hidden">Avisado el</th><th>{step === "plazo" ? "Se corta desde" : "Venció el"}</th></>}<th className="number-head">Vencido</th><th className="no-print"><span className="sr-only">Acciones</span></th>
        </tr></thead><tbody>
          {rows.map((row) => {
            const chat = reminder(row)
            return <tr key={row.connectionId}>
              {step === "avisar" && canEdit && <td className="select-cell"><input type="checkbox" name="cuenta" value={row.connectionId} defaultChecked aria-label={`Avisar a ${row.customer}`} /></td>}
              <td><PersonCell name={row.customer} detail={accountCode(junta.accountPrefix, row.number)} href={`/socios/${row.connectionId}`} blue={step === "cortadas"} /></td>
              <td className="phone-hidden">{row.address}<small className="cell-detail">{row.zone}</small></td><td className="phone-hidden">{row.invoices ? counted(row.invoices, "vencida", "vencidas") : "—"}</td>
              {(step === "plazo" || step === "cortar") && <><td className="phone-hidden">{formatDay(row.issuedOn!)}{row.noticeBill && <small className="cell-detail">Con su factura</small>}</td><td>{formatDay(row.cutOn!)}{step === "plazo" && <small className="cell-detail">{daysBetween(today, row.cutOn!) === 1 ? "Mañana" : `En ${daysBetween(today, row.cutOn!)} días`}</small>}</td></>}
              <td className={`money-cell ${row.overdue ? "has-balance" : ""}`}>{row.overdue ? gs(row.overdue) : "Al día"}</td>
              <td className="no-print"><div className="row-actions">
                {row.noticeId && step !== "cortadas" && <Link href={row.noticeBill ? `/comprobantes/${row.noticeBill}` : `/cortes/avisos?ids=${row.noticeId}`} className="text-link phone-hidden">Ver aviso</Link>}
                {chat && row.overdue > 0 && <a href={chat} target="_blank" rel="noopener noreferrer" className="row-more" aria-label={`Escribirle a ${row.customer} por WhatsApp`} title="WhatsApp"><MessageCircle size={16} /></a>}
                {canEdit && row.overdue > 0 && <Link href={`/cobros?cuenta=${row.connectionId}`} className="text-link">Cobrar</Link>}
                {canEdit && row.noticeId && (step === "plazo" || step === "cortar") && <ModalButton variant="text" label="Quitar" title={`Dejar sin efecto el aviso de ${row.customer}`}><QuickForm button="Dejar sin efecto" saved="Aviso sin efecto" onSave={cancelNoticeAction.bind(null, row.connectionId)} intro={<p className="modal-text">Vuelve a la lista para avisar. Sirve si hubo un acuerdo de pago o un reclamo que corresponde.</p>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}
                {canEdit && step === "cortar" && <CutButton connectionId={row.connectionId} customer={row.customer} fees={cutFees} />}
                {canEdit && step === "cortadas" && <ReconnectButton text connectionId={row.connectionId} overdue={row.overdue} admin={admin} fees={reconnectFees} />}
              </div></td>
            </tr>
          })}
        </tbody></table> : <EmptyTable icon={CircleCheck} title={empty[step][0]}>{empty[step][1]}</EmptyTable>}</div>
        {step === "avisar" && canEdit && rows.length > 0 && <div className="billing-table-footer"><span>El aviso dice cuánto debe con su mora y cuánto cuestan el corte y la reconexión, como pide el Reglamento de Calidad.</span><IssueNotices noticeDays={junta.cutNoticeDays} today={today} /></div>}
      </Card>
    </div>
  </>
}
