import { CreditCard, Download, Gauge, MoreHorizontal, Plus, Search } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { createConnectionAction } from "@/app/actions/members"
import { FilterForm, SearchBox, SelectFilter } from "@/components/filters"
import { ModalButton } from "@/components/overlays"
import { ConnectionBadge, EmptyTable, linkButton, ModuleStats, PageHeading, Pager, PersonCell } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { requirePage } from "@/lib/auth"
import { localDate } from "@/lib/domain/dates"
import { identification } from "@/lib/domain/identity"
import { accountCode, adminOnly, staff, viewers } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs, gs } from "@/lib/domain/money"
import { startingPeriod } from "@/lib/domain/periods"
import { idParam, pageParam, type SearchParams } from "@/lib/search-params"
import { listPlans, listZones } from "@/lib/services/catalog"
import { listConnections, memberStats } from "@/lib/services/customers"
import { currentPeriod } from "@/lib/services/periods"
import { getSettings } from "@/lib/services/settings"
import { MemberDrawer } from "./drawer"
import { newConnectionFields } from "./fields"
import { filtersOf } from "./filters"
import { ImportMembers } from "./import-members"

export const metadata: Metadata = { title: "Socios y conexiones" }

const states: [string, string][] = [["activa", "Activa"], ["vencida", "En mora"], ["con deuda", "Con saldo pendiente"], ["cortada", "Cortada"], ["suspendida", "Suspendida"], ["solicitada", "Solicitada"], ["baja", "De baja"]]

export default async function MembersPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), params = await searchParams
  const filter = filtersOf(params), { text, zoneId, planId, status, debt } = filter, page = pageParam(params.pagina), shown = idParam(params.ver), chosen = { buscar: text, zona: zoneId, plan: planId, estado: status ?? debt }
  const open = await currentPeriod()
  const [junta, stats, zones, plans, { rows, hasMore }] = await Promise.all([getSettings(), memberStats(), listZones(), listPlans(startingPeriod(open?.period, localDate(new Date()))), listConnections({ ...filter, page })])
  const link = (more: { pagina?: number; ver?: number }) => hrefWith("/socios", { ...chosen, pagina: page > 1 ? page : null, ...more })
  return <>
    <PageHeading title="Socios y conexiones" description="El padrón de la junta: cada conexión con su titular, su plan y lo que debe.">
      {adminOnly.includes(user.role) && <ImportMembers open={open?.period} ready={plans.some((plan) => plan.active)} />}
      {staff.includes(user.role) && <ModalButton variant="primary" label={<><Plus data-icon="inline-start" /> Nuevo socio</>} title="Registrar una conexión" wide disabled={!zones.length || !plans.some((plan) => plan.active)} hint={!zones.length ? "Primero cargá una zona en Ajustes" : !plans.length ? "Primero cargá un plan en Aranceles" : undefined}>
        <QuickForm button="Registrar" saved="Conexión registrada" onSave={createConnectionAction} goTo="/socios/:id" fields={newConnectionFields(plans, zones, open?.period, junta.hasCertificate)} />
      </ModalButton>}
    </PageHeading>
    <div className="view">
      <ModuleStats items={[{ label: "Conexiones activas", value: formatGs(stats.active), unit: stats.requested ? `y ${stats.requested} por instalar` : undefined }, { label: "Con medidor", value: formatGs(stats.metered), unit: `de ${formatGs(stats.active + stats.cut)} en uso` }, { label: "En mora", value: formatGs(stats.overdue), unit: stats.overdue === 1 ? "cuenta" : "cuentas", ...(stats.overdue > 0 && { tone: "warning" as const }) }, { label: "Cortadas", value: formatGs(stats.cut), unit: stats.cut === 1 ? "conexión" : "conexiones" }]} />
      <Card className="table-card">
        <div className="table-toolbar"><FilterForm>
          <SearchBox placeholder="Buscar socio, cuenta o medidor…" value={text} />
          <div className="filter-controls">
            <SelectFilter name="zona" label="Zona" all="Todas las zonas" options={zones.map((zone) => [zone.id, zone.name])} value={zoneId} />
            <SelectFilter name="plan" label="Plan" all="Todos los planes" options={plans.map((plan) => [plan.id, plan.name])} value={planId} />
            <SelectFilter name="estado" label="Estado" all="Todos los estados" options={states} value={status ?? debt} />
            <a href={hrefWith("/socios/csv", chosen)} download className={linkButton()}><Download data-icon="inline-start" /> CSV</a>
          </div>
        </FilterForm></div>
        <div className="table-scroll">{rows.length ? <table className="data-table table-phone"><thead><tr><th>Socio / razón social</th><th className="phone-hidden">N.º de cuenta</th><th className="phone-hidden">Zona</th><th className="phone-hidden">Modalidad</th><th className="phone-hidden">Plan</th><th>Estado</th><th className="number-head">Saldo pendiente</th><th className="phone-hidden"><span className="sr-only">Ver</span></th></tr></thead><tbody>
          {rows.map((row) => <tr key={row.id}>
            <td><PersonCell name={row.customer} detail={identification(row)} href={link({ ver: row.id })} blue={!row.metered} /></td><td className="mono-cell phone-hidden">{accountCode(junta.accountPrefix, row.number)}</td><td className="phone-hidden">{row.zone}</td>
            <td className="phone-hidden"><span className="modality-label">{row.metered ? <Gauge size={14} /> : <CreditCard size={14} />}{row.metered ? "Medidor" : "Sin medidor"}</span></td><td className="phone-hidden">{row.plan}</td><td><ConnectionBadge status={row.status} overdue={row.overdue} /></td>
            <td className={`money-cell ${row.owed > 0 ? "has-balance" : ""}`}>{row.owed > 0 ? gs(row.owed) : "—"}</td><td className="phone-hidden"><Link href={link({ ver: row.id })} scroll={false} className="row-more" aria-label={`Ver ${row.customer}`} tabIndex={-1}><MoreHorizontal size={17} /></Link></td>
          </tr>)}
        </tbody></table> : <EmptyTable icon={Search} title="No hay socios para mostrar">{text || zoneId || planId || status || debt ? "Probá cambiando los filtros de búsqueda." : "Empezá con «Nuevo socio», o importá la planilla que ya usan."}</EmptyTable>}</div>
        <Pager page={page} shown={rows.length} hasMore={hasMore} link={(pagina) => link({ pagina })} noun="conexiones" />
      </Card>
    </div>
    {shown && <MemberDrawer key={shown} id={shown} prefix={junta.accountPrefix} closeHref={link({})} />}
  </>
}
