import { CalendarClock, CircleUserRound, Droplets, FileSignature, MessageCircle, Plus, Trash2 } from "lucide-react"
import Link from "@/components/link"
import { addChargeAction, addOpeningAction, addServiceAction, changeHolderAction, changeMeterAction, changePlanAction, endServiceAction, installMeterAction, signContractAction, suspendAction, terminateAction, updateConnectionAction, updateCustomerAction, voidChargeAction } from "@/app/actions/members"
import { ActionButton } from "@/components/action-button"
import { ModalButton } from "@/components/overlays"
import { ConnectionBadge, DetailRow, SectionCard } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { CASH_STEP } from "@/lib/domain/billing"
import { formatDay, localDate } from "@/lib/domain/dates"
import { accountCode, counted, customerKindLabels, identityLabels, type FeeBilling } from "@/lib/domain/labels"
import { whatsapp } from "@/lib/domain/links"
import { formatM3, gs } from "@/lib/domain/money"
import { periodName, shiftPeriod, startingPeriod } from "@/lib/domain/periods"
import type { PlanRow } from "@/lib/services/catalog"
import { wasTaken, type Account } from "@/lib/services/customers"
import type { readingHistory } from "@/lib/services/readings"
import { holderFields, installFields, meterChangeFields, meterCorrection, nextPeriods, personFields, placeFields, planOptions } from "../fields"

const Text = ({ children }: { children: React.ReactNode }) => <p className="modal-text">{children}</p>

export function HolderCard({ account: { connection, customer, others }, prefix, canEdit, lookup }: { account: Account; prefix: string; canEdit: boolean; /** Si se le puede preguntar a la DNIT */ lookup: boolean }) {
  const chat = whatsapp(customer.phone)
  return <SectionCard icon={CircleUserRound} title="Titular" detail="A su nombre salen las facturas">
    <div className="card-details">
      <DetailRow label="Tipo de socio">{customerKindLabels[customer.kind]}, {customer.ruc ? "contribuyente" : "no contribuyente"}</DetailRow>
      {customer.ruc ? <DetailRow label="RUC" mono>{customer.ruc}-{customer.dv}</DetailRow> : <DetailRow label={customer.identity ? identityLabels[customer.identityType!] : "Documento"} mono={Boolean(customer.identity)}>{customer.identity ?? "Sin cargar"}</DetailRow>}
      {customer.kind === "estado" && <DetailRow label="Contratación" mono={Boolean(customer.procurement)}>{customer.procurement ? `${customer.procurement} · ${formatDay(customer.procurementOn!)}` : "Sin cargar"}</DetailRow>}
      <DetailRow label="Teléfono">{customer.phone ? chat ? <a href={chat} target="_blank" rel="noopener noreferrer" className="text-link"><MessageCircle size={13} /> {customer.phone}</a> : customer.phone : "—"}</DetailRow>
      <DetailRow label="Correo">{customer.email || "—"}</DetailRow>
    </div>
    {others.length > 0 && <><p className="card-note">También tiene {counted(others.length, "otra cuenta", "otras cuentas")}:</p><ul className="plain-list">{others.map((other) => <li key={other.id}><Link href={`/socios/${other.id}`} className="text-link">{accountCode(prefix, other.number)}</Link><span>{other.address}</span><ConnectionBadge status={other.status} /></li>)}</ul></>}
    {canEdit && <div className="card-foot link-actions">
      <ModalButton variant="text" label="Editar datos" title={`Datos de ${customer.name}`}><QuickForm button="Guardar" onSave={updateCustomerAction.bind(null, connection.id, customer.id)} intro={others.length > 0 && <Text>El cambio vale para sus {others.length + 1} cuentas.</Text>} fields={personFields(lookup, customer)} /></ModalButton>
      <ModalButton variant="text" label="Cambiar titular" title="Pasar la cuenta a otra persona"><QuickForm button="Cambiar titular" saved="Titular cambiado" onSave={changeHolderAction.bind(null, connection.id)} intro={<Text>El medidor, el historial y lo que se deba quedan en la cuenta. Las próximas facturas salen a nombre de quien elijas.</Text>} fields={holderFields(lookup)} /></ModalButton>
    </div>}
  </SectionCard>
}

type ConnectionProps = { account: Account; zones: { id: number; name: string }[]; plans: PlanRow[]; readings: Awaited<ReturnType<typeof readingHistory>>; canEdit: boolean; owed: number; /** Lo que paga quien destruyó su medidor */ damageFees: { id: number; name: string; amount: number }[] }
export function ConnectionCard({ account: { connection, customer, zone, plan, category, metered }, zones, plans, readings, canEdit, owed, damageFees }: ConnectionProps) {
  const { id, status } = connection, requested = status === "solicitada", running = status === "activa" || status === "cortada", taken = wasTaken(connection, readings)
  // Para pasar a un plan con medidor hay que instalarlo, y eso va por su botón
  const others = plans.filter((option) => option.active && option.id !== connection.planId && (metered || requested || !option.metered))
  return <SectionCard icon={Droplets} title="Conexión" detail={`${plan} · ${category}`}>
    <div className="card-details">
      {metered && <DetailRow label="Medidor" mono>{connection.meterNumber ?? "—"}</DetailRow>}
      {metered && !requested && <DetailRow label="Última lectura">{formatM3(connection.lastReading)}{connection.lastReadOn && ` · ${formatDay(connection.lastReadOn)}`}</DetailRow>}
      {connection.pendingM3 > 0 && <DetailRow label="Del medidor anterior">{formatM3(connection.pendingM3)} por facturar</DetailRow>}
      <DetailRow label="Zona">{zone}</DetailRow><DetailRow label="Dirección">{connection.address}</DetailRow>{connection.reference && <DetailRow label="Referencia">{connection.reference}</DetailRow>}
      {connection.billedFrom && <DetailRow label="Se factura desde">{periodName(connection.billedFrom)}</DetailRow>}
    </div>
    {canEdit && <div className="card-foot link-actions">
      <ModalButton variant="text" label="Editar datos" title="Datos de la conexión"><QuickForm button="Guardar" onSave={updateConnectionAction.bind(null, id)} fields={[...placeFields(zones, connection), ...(metered && !requested ? meterCorrection(connection, !taken) : [])]}
        intro={taken && readings.length === 1 && !readings[0].documentId && <Text>¿Está mal la lectura con la que empezó? Borrá en Lecturas la de {periodName(readings[0].period).toLowerCase()} y vas a poder corregirla acá.</Text>} /></ModalButton>
      {others.length > 0 && <ModalButton variant="text" label="Cambiar plan" title={`Cambiar el plan de ${customer.name}`}><QuickForm button="Cambiar plan" saved="Plan cambiado" onSave={changePlanAction.bind(null, id)} intro={<Text>Hoy tiene {plan}. {!requested && "El plan nuevo vale desde la próxima factura."}</Text>} fields={[{ name: "planId", label: "Plan nuevo", options: planOptions(others), wide: true }]} /></ModalButton>}
      {metered && !requested && <ModalButton variant="text" label="Cambiar medidor" title={`Cambiar el medidor ${connection.meterNumber ?? ""}`}><QuickForm button="Registrar cambio" saved="Medidor cambiado" onSave={changeMeterAction.bind(null, id)} fields={meterChangeFields(connection, damageFees)} /></ModalButton>}
      {!metered && running && <ModalButton variant="text" label="Instalar medidor" title="Instalar el primer medidor"><QuickForm button="Registrar medidor" saved="Medidor instalado" onSave={installMeterAction.bind(null, id)} intro={<Text>Los dos primeros meses paga lo que sea menor entre el plan nuevo y {plan} (Reglamento de Calidad, art. 69).</Text>} fields={installFields(plans)} /></ModalButton>}
      {status === "activa" && <ModalButton variant="text" label="Suspender" title="Suspender el servicio" disabled={owed >= CASH_STEP} hint={owed >= CASH_STEP ? `Para suspenderlo hay que estar al día: debe ${gs(owed)}` : "Lo pide el socio, por ejemplo si se va por un tiempo"}><QuickForm button="Suspender" saved="Servicio suspendido" onSave={suspendAction.bind(null, id)} intro={<Text>Lo pide el socio, por ejemplo si se va por un tiempo. No se le factura hasta que vuelva.</Text>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}
      <ModalButton variant="text" label={requested ? "Anular solicitud" : "Dar de baja"} title={requested ? "Anular la solicitud de conexión" : "Dar de baja la conexión"}><QuickForm button={requested ? "Anular solicitud" : "Dar de baja"} saved={requested ? "Solicitud anulada" : "Conexión dada de baja"} onSave={terminateAction.bind(null, id)} intro={<Text>{requested ? "La cuenta queda de baja, sin borrar lo que ya se cargó." : "Deja de facturarse y no se puede volver a activar: si vuelve a pedir agua, se carga una conexión nueva. Lo que deba se puede seguir cobrando."}</Text>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>
    </div>}
  </SectionCard>
}

const papers: [path: string, name: string, detail: string][] = [
  ["contrato", "Contrato de servicio", "Con sus datos, para firmar dos copias"], ["solicitud", "Solicitud de ingreso", "Lo que se presenta para asociarse"],
  ["estado-de-cuenta", "Estado de cuenta", "Lo que debe, con intereses a hoy, y sus movimientos"], ["no-adeudar", "Constancia de no adeudar", "Solo si no debe nada"],
]
export function PapersCard({ account: { connection: { id, contractOn } }, canEdit }: { account: Account; canEdit: boolean }) {
  return <SectionCard icon={FileSignature} title="Papeles" detail={contractOn ? `Firmó el contrato el ${formatDay(contractOn)}` : "Todavía no firmó el contrato"}>
    <ul className="plain-list">{papers.map(([path, name, detail]) => <li key={path}><span><strong><Link href={`/socios/${id}/papeles/${path}`} className="text-link">{name}</Link></strong><small>{detail}</small></span></li>)}</ul>
    {canEdit && <div className="card-foot link-actions"><ModalButton variant="text" label={contractOn ? "Corregir la firma" : "Anotar la firma"} title="Cuándo firmó el contrato"><QuickForm button="Guardar" onSave={signContractAction.bind(null, id)} intro={<Text>Guardá en la oficina la copia firmada: acá solo queda la fecha. Con otro titular hace falta otro contrato.</Text>} fields={[{ name: "signedOn", label: "Firmado el", type: "date", value: contractOn ?? localDate(new Date()), max: localDate(new Date()), optional: true, wide: true, help: "Vacío: todavía no lo firmó" }]} /></ModalButton></div>}
  </SectionCard>
}

type FeeRow = { id: number; name: string; amount: number; billing: FeeBilling }
const feeOptions = (fees: FeeRow[]): [number, string][] => fees.map((fee) => [fee.id, `${fee.name}${fee.amount ? ` · ${gs(fee.amount)}` : ""}`])

export function NextBillCard({ account: { connection, charges, services }, fees, open, canEdit, admin }: { account: Account; fees: FeeRow[]; open: string | undefined; canEdit: boolean; admin: boolean }) {
  const { id, status } = connection, period = startingPeriod(open, localDate(new Date())), months = nextPeriods(open, 12)
  // Primero los que van con la factura del mes; solo esos se pueden cobrar todos los meses
  const monthly = fees.filter((fee) => fee.billing === "mensual"), once = [...monthly, ...fees.filter((fee) => fee.billing !== "mensual")], everyMonth = monthly.filter((fee) => fee.amount > 0)
  return <SectionCard icon={CalendarClock} blue title="Además del agua" detail="Lo que va en la próxima factura y lo que se cobra todos los meses">
    {charges.length + services.length > 0 ? <ul className="plain-list">
      {charges.map((charge) => <li key={`c${charge.id}`}><span><strong>{charge.fee}</strong><small>{charge.note && `${charge.note} · `}{charge.quantity > 1 && `${charge.quantity} × ${gs(charge.unitPrice)} · `}por única vez</small></span><b>{gs(charge.quantity * charge.unitPrice)}</b>
        {canEdit && <ActionButton variant="icon" hint={`Quitar ${charge.fee}`} action={voidChargeAction.bind(null, charge.id)} done="Cargo quitado"><Trash2 size={15} /></ActionButton>}</li>)}
      {services.map((service) => <li key={`s${service.id}`}><span><strong>{service.fee}</strong><small>{service.untilPeriod && service.untilPeriod < period ? `terminó en ${periodName(service.untilPeriod)}` : `todos los meses, desde ${periodName(service.fromPeriod)}${service.untilPeriod ? ` hasta ${periodName(service.untilPeriod)}` : ""}`}</small></span><b>{gs(service.amount)}</b>
        {canEdit && !(service.untilPeriod && service.untilPeriod < period) && <ModalButton variant="text" label="Terminar" title={`Terminar ${service.fee}`}><QuickForm button="Guardar" saved="Servicio actualizado" onSave={endServiceAction.bind(null, service.id)} fields={[{ name: "untilPeriod", label: "Último mes que se cobra", options: [[shiftPeriod(period, -1), `${periodName(shiftPeriod(period, -1))}: ya no se cobra`], ...months], wide: true }]} /></ModalButton>}</li>)}
    </ul> : <p className="card-note">Nada: solo paga su plan.</p>}
    {canEdit && <div className="card-foot link-actions">
      {fees.length > 0 && status !== "suspendida" && <ModalButton variant="text" label={<><Plus size={14} /> Cargo por única vez</>} title="Agregar a la próxima factura"><QuickForm button="Agregar" saved="Va en la próxima factura" onSave={addChargeAction.bind(null, id)} fields={[
        { name: "feeId", label: "Arancel", options: feeOptions(once), wide: true }, { name: "quantity", label: "Cantidad", type: "number", value: 1 }, { name: "unitPrice", label: "Importe de cada uno", type: "number", unit: "Gs.", optional: true, help: "Vacío: el del arancel" }, { name: "note", label: "Detalle", optional: true, wide: true, help: "Sale en la factura, al lado del nombre" },
      ]} /></ModalButton>}
      {fees.length > 0 && <ModalButton variant="text" label={<><Plus size={14} /> Servicio mensual</>} title="Agregar un servicio de todos los meses" disabled={!everyMonth.length} hint={everyMonth.length ? undefined : "En Aranceles todavía no hay uno que se cobre con la factura del mes y tenga importe"}><QuickForm button="Agregar" saved="Servicio agregado" onSave={addServiceAction.bind(null, id)} intro={<Text>Se cobra con el agua, al precio que tenga el arancel cada mes.</Text>} fields={[
        { name: "feeId", label: "Arancel", options: feeOptions(everyMonth), wide: true }, { name: "fromPeriod", label: "Desde", options: nextPeriods(open) }, { name: "untilPeriod", label: "Hasta", options: months, optional: true, help: "Vacío: sin fecha de fin" },
      ]} /></ModalButton>}
      {admin && <ModalButton variant="text" label={<><Plus size={14} /> Saldo anterior</>} title="Saldo de antes de usar el sistema"><QuickForm button="Cargar saldo" saved="Saldo cargado" onSave={addOpeningAction.bind(null, id)} intro={<Text>Lo que ya se le había facturado por otro medio. Se suma a lo que debe sin volver a llevar IVA ni tasa ERSSAN.</Text>} fields={[
        { name: "kind", label: "Qué es", options: [["deuda", "Debía"], ["favor", "Tenía a favor"]] }, { name: "amount", label: "Importe", type: "number", unit: "Gs." },
        { name: "erssan", label: "De eso, tasa ERSSAN", type: "number", unit: "Gs.", optional: true, help: "Se deposita al cobrarla. Vacío: nada", when: ["kind", "deuda"] }, { name: "dueOn", label: "Venció el", type: "date", value: localDate(new Date()), when: ["kind", "deuda"] },
      ]} /></ModalButton>}
    </div>}
  </SectionCard>
}
