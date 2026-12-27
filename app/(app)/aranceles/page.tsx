import { Plus } from "lucide-react"
import type { Metadata } from "next"
import { createPlanAction } from "@/app/actions/tariffs"
import { BillSimulator } from "@/components/bill-simulator"
import { logoUrl } from "@/components/brand"
import { ModalButton } from "@/components/overlays"
import { PageHeading } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { requirePage } from "@/lib/auth"
import { localDate } from "@/lib/domain/dates"
import { viewers } from "@/lib/domain/labels"
import { periodName, shiftPeriod, startingPeriod } from "@/lib/domain/periods"
import { listCategories, listFees, listMinimums, listPlans } from "@/lib/services/catalog"
import { listPeriods } from "@/lib/services/periods"
import { getSettings, rulesOf } from "@/lib/services/settings"
import { FeesCard, FixedCard, MeteredCard, MinimumCard, TaxCard } from "./cards"
import { minimumInUse, newPlanFields } from "./fields"

export const metadata: Metadata = { title: "Aranceles" }

export default async function TariffsPage() {
  const user = await requirePage(viewers), canEdit = user.role === "administrador"
  const [junta, [latest]] = await Promise.all([getSettings(), listPeriods()])
  // Los precios que se ven son los del período abierto o, si no hay uno, los del que sigue
  const open = Boolean(latest && !latest.closedAt), period = !latest ? startingPeriod(undefined, localDate(new Date())) : open ? latest.period : shiftPeriod(latest.period, 1)
  const moment = { period, start: open && latest.documents ? shiftPeriod(period, 1) : period }
  const [plans, minimums, fees, categories] = await Promise.all([listPlans(period), listMinimums(), listFees(), listCategories()])
  const general = minimumInUse(minimums, period), shared = { categories, moment, general, canEdit }
  const priced = plans.flatMap(({ id, name, category, metered, active, rate, minimum }) => (active && rate ? [{ id, name, category, metered, rate, minimum }] : []))
  return <>
    <PageHeading title="Aranceles y parámetros" description={`${latest ? `Lo que se cobra en ${periodName(period).toLowerCase()}` : "Lo que va a cobrar la junta"}. Un precio nuevo rige desde el mes que elijas y no toca lo ya facturado.`}>
      {canEdit && <ModalButton variant="primary" label={<><Plus data-icon="inline-start" /> Nuevo plan</>} title="Nuevo plan" disabled={!categories.length} hint={categories.length ? undefined : "Primero cargá una categoría en Ajustes"}><QuickForm button="Crear plan" saved="Plan creado" onSave={createPlanAction} fields={newPlanFields(categories, moment, general)} /></ModalButton>}
    </PageHeading>
    <div className="tariff-layout">
      <div className="tariff-settings">
        <MeteredCard plans={plans.filter((plan) => plan.metered)} {...shared} />
        <MinimumCard rows={minimums} moment={moment} canEdit={canEdit} />
        <FixedCard plans={plans.filter((plan) => !plan.metered)} {...shared} />
        <FeesCard fees={fees} canEdit={canEdit} />
        <TaxCard junta={junta} canEdit={canEdit} />
      </div>
      <BillSimulator plans={priced} fees={fees.filter((fee) => fee.active && !fee.fine && fee.amount > 0)} rules={rulesOf(junta)} board={{ name: junta.name, logo: logoUrl(junta) }} period={period} />
    </div>
  </>
}
