import { CalendarClock, CreditCard, Droplet, Gauge, Pencil, Plus, ReceiptText, ShieldCheck } from "lucide-react"
import Link from "@/components/link"
import { removePlanRateAction, saveFeeAction, saveMinimumAction, savePlanRateAction, updatePlanAction } from "@/app/actions/tariffs"
import { ActionButton } from "@/components/action-button"
import { ModalButton } from "@/components/overlays"
import { SectionCard, StatusBadge } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { counted, feeBillingLabels, feeMomentLabels, feeTaxLabels, minimumModeLabels } from "@/lib/domain/labels"
import { formatM3, formatPercent, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import type { FeeRow, PlanRow } from "@/lib/services/catalog"
import type { Settings } from "@/lib/services/settings"
import { feeFields, generalFields, minimumText, planFields, rateFields, type MinimumRow, type Moment } from "./fields"

type Category = { id: number; name: string }
const since = (period: string) => `Desde ${periodName(period).toLowerCase()}`
const Row = ({ title, detail, children }: { title: React.ReactNode; detail?: React.ReactNode; children: React.ReactNode }) => <div className="tariff-row"><div><strong>{title}</strong>{detail && <small>{detail}</small>}</div><div className="tariff-value">{children}</div></div>

export function MinimumCard({ rows, moment, canEdit }: { rows: MinimumRow[]; moment: Moment; canEdit: boolean }) {
  const inForce = rows.find((row) => row.fromPeriod <= moment.period), scheduled = rows.filter((row) => row.fromPeriod > moment.period).reverse(), used = inForce?.enabled === true
  return <SectionCard icon={Droplet} title="Consumo mínimo" detail="Lo que paga cada conexión, use o no el agua" action={<>
    <StatusBadge tone={used ? "good" : "neutral"}>{used ? "Se usa" : "No se usa"}</StatusBadge>
    {canEdit && <ModalButton label="Cambiar" title="Consumo mínimo de la junta"><QuickForm button="Guardar" saved="Consumo mínimo guardado" onSave={saveMinimumAction} fields={generalFields(moment, inForce)} /></ModalButton>}
  </>}>
    {used ? <>
      <Row title={minimumModeLabels[inForce.mode]} detail={inForce.mode === "piso" ? `Quien gasta hasta ${formatM3(inForce.m3)} paga solo esto; si se pasa, paga su plan` : "Se agrega siempre, además del plan y del excedente"}>{gs(inForce.amount)}</Row>
    </> : <p className="card-note">Cada conexión paga solo su plan.</p>}
    {scheduled.length > 0 && <ul className="plan-notes">{scheduled.map((row) => <li key={row.id}><CalendarClock size={14} /><span>{since(row.fromPeriod)}: {row.enabled ? `${minimumModeLabels[row.mode].toLowerCase()}, ${minimumText(row)}` : "deja de cobrarse"}</span></li>)}</ul>}
  </SectionCard>
}

type PlanProps = { plan: PlanRow; categories: Category[]; moment: Moment; general: MinimumRow | null; canEdit: boolean }
const PlanButtons = ({ plan, categories, moment, general }: Omit<PlanProps, "canEdit">) => <div className="row-actions">
  <ModalButton variant="text" label={plan.stored ? "Cambiar precio" : "Poner precio"} title={`Precio de ${plan.name}`}><QuickForm button="Guardar" saved="Precio guardado" onSave={savePlanRateAction.bind(null, plan.id)} fields={rateFields(plan, moment, general)} /></ModalButton>
  <ModalButton variant="icon" hint={`Editar ${plan.name}`} label={<Pencil size={15} />} title={`Editar ${plan.name}`}><QuickForm button="Guardar" onSave={updatePlanAction.bind(null, plan.id, plan.metered)} fields={planFields(plan, categories)} /></ModalButton>
</div>
const planDetail = (plan: PlanRow) => [plan.category, counted(plan.connections, "conexión", "conexiones"), plan.active ? "" : "ya no se ofrece"].filter(Boolean).join(" · ")
const priceText = ({ metered }: PlanRow, { amount, includedM3, excessPrice }: { amount: number; includedM3: number; excessPrice: number }) => (metered ? `${gs(amount)} hasta ${formatM3(includedM3)} y ${gs(excessPrice)} por m³ de más` : gs(amount))

/** Los precios que ya están cargados para más adelante */
function Upcoming({ plan, canEdit }: { plan: PlanRow; canEdit: boolean }) {
  return plan.upcoming.map((rate) => <li key={rate.id}><CalendarClock size={14} /><span>{since(rate.fromPeriod)}: {priceText(plan, rate)}</span>{canEdit && (plan.stored || plan.upcoming.length > 1) && <ActionButton variant="text" action={removePlanRateAction.bind(null, rate.id)} ask={`¿Quitar el precio de ${plan.name} que empieza en ${periodName(rate.fromPeriod).toLowerCase()}?`} done="Precio quitado">Quitar</ActionButton>}</li>)
}

function MeteredPlan({ plan, categories, moment, general, canEdit }: PlanProps) {
  const { rate, minimum, stored } = plan
  return <div className="plan-block">
    <div className="plan-head"><div><strong>{plan.name}</strong><small>{planDetail(plan)}</small></div>{!rate && <StatusBadge tone="warn">Sin precio</StatusBadge>}{canEdit && <PlanButtons plan={plan} categories={categories} moment={moment} general={general} />}</div>
    {rate && <div className="tax-parameters plan-figures"><div><span>Plan básico</span><strong>{gs(rate.amount)}</strong><small>por mes</small></div><div><span>Incluye</span><strong>{formatM3(rate.includedM3)}</strong><small>en ese precio</small></div><div><span>Excedente</span><strong>{gs(rate.excessPrice)}</strong><small>por m³ de más</small></div></div>}
    {(plan.upcoming.length > 0 || (general && stored && stored.minimumUse !== "general")) && <ul className="plan-notes">
      {general && stored?.minimumUse === "propio" && minimum && <li><Droplet size={14} /><span>Consumo mínimo propio: {minimumText(minimum)}</span></li>}
      {general && stored?.minimumUse === "ninguno" && <li><Droplet size={14} /><span>No paga el consumo mínimo</span></li>}
      <Upcoming plan={plan} canEdit={canEdit} />
    </ul>}
  </div>
}

type PlansProps = Omit<PlanProps, "plan"> & { plans: PlanRow[] }
export function MeteredCard({ plans, ...rest }: PlansProps) {
  return <SectionCard icon={Gauge} title="Planes con medidor" detail="Plan básico mientras no se pase de los m³; después se suma el excedente">
    {plans.length ? plans.map((plan) => <MeteredPlan key={plan.id} plan={plan} {...rest} />) : <p className="card-note">Todavía no hay ninguno.</p>}
  </SectionCard>
}
export function FixedCard({ plans, canEdit, ...rest }: PlansProps) {
  return <SectionCard icon={CreditCard} blue title="Planes sin medidor" detail="Un importe fijo por mes, sin lectura">
    {plans.length ? plans.map((plan) => <div className="plan-fixed" key={plan.id}>
      <div className="tariff-row"><div><strong>{plan.name}</strong><small>{planDetail(plan)}</small></div><div className="tariff-value">{plan.rate ? gs(plan.rate.amount) : <StatusBadge tone="warn">Sin precio</StatusBadge>}{canEdit && <PlanButtons plan={plan} {...rest} />}</div></div>
      {plan.upcoming.length > 0 && <ul className="plan-notes"><Upcoming plan={plan} canEdit={canEdit} /></ul>}
    </div>) : <p className="card-note">Todavía no hay ninguno.</p>}
  </SectionCard>
}

/** Todo lo que hay que saber de un arancel, en una línea */
const feeDetail = (fee: FeeRow) => [
  fee.active ? "" : "Sin usar", fee.fine ? "Multa" : "", fee.moment ? feeMomentLabels[fee.moment] : "", fee.fine ? "En una factura aparte" : feeBillingLabels[fee.billing],
  fee.tax === "regimen" ? "" : feeTaxLabels[fee.tax], fee.erssan ? "Con tasa ERSSAN" : "",
].filter(Boolean).map((part, at) => (at ? part[0].toLowerCase() + part.slice(1) : part)).join(" · ")

export function FeesCard({ fees, canEdit }: { fees: FeeRow[]; canEdit: boolean }) {
  return <SectionCard icon={ReceiptText} title="Otros aranceles" detail="Conexión nueva, reconexión, multas y cualquier otro servicio" action={canEdit && <ModalButton label={<><Plus data-icon="inline-start" /> Agregar</>} title="Nuevo arancel"><QuickForm button="Guardar" saved="Arancel agregado" onSave={saveFeeAction.bind(null, null)} fields={feeFields()} /></ModalButton>}>
    {fees.length ? fees.toSorted((a, b) => Number(b.active) - Number(a.active)).map((fee) => <div key={fee.id} className={`tariff-row ${fee.active ? "" : "tariff-off"}`}><div><strong>{fee.name}</strong><small>{feeDetail(fee)}</small></div><div className="tariff-value">{fee.amount ? gs(fee.amount) : <small>A definir</small>}
      {canEdit && <div className="row-actions"><ModalButton variant="icon" hint={`Editar ${fee.name}`} label={<Pencil size={15} />} title={`Editar ${fee.name}`}><QuickForm button="Guardar" onSave={saveFeeAction.bind(null, fee.id)} fields={feeFields(fee)} /></ModalButton></div>}</div></div>) : <p className="card-note">Todavía no hay ninguno.</p>}
  </SectionCard>
}

export function TaxCard({ junta, canEdit }: { junta: Settings; canEdit: boolean }) {
  const taxed = junta.vatRegime === "gravada"
  return <Card className="tax-card"><div className="tax-card-title"><ShieldCheck size={17} /><span>Parámetros impositivos</span>{canEdit ? <Link href="/ajustes?seccion=reglas" className="read-only-tag text-link">Cambiar en Ajustes</Link> : <span className="read-only-tag">Regulatorio</span>}</div>
    <div className="tax-parameters"><div><span>IVA sobre el servicio</span><strong>{taxed ? "10 %" : "Exonerado"}</strong><small>{taxed ? (junta.pricesIncludeVat ? "Ya está en estos precios" : "Se suma a estos precios") : "Ley 6380/2019, art. 100"}</small></div><div><span>Tasa ERSSAN</span><strong>{formatPercent(junta.erssanRate)}</strong><small>Se suma sobre el servicio, sin IVA</small></div></div>
    <p>El saldo anterior no vuelve a llevar IVA ni tasa: ya los llevó cuando se facturó.</p>
  </Card>
}
