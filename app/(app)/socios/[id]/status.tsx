import { activateConnectionAction, billDamageAction, reactivateAction, waiveDamageAction } from "@/app/actions/members"
import Link from "@/components/link"
import { ModalButton } from "@/components/overlays"
import { Notice } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { ReconnectButton } from "@/components/service-buttons"
import { formatDay } from "@/lib/domain/dates"
import type { CutCharge } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import type { Account } from "@/lib/services/customers"
import { proposedFees } from "@/lib/services/cutoffs"
import type { damagesOf } from "@/lib/services/meters"
import { activationFields, damageDue } from "../fields"

type StatusProps = { account: Account; canEdit: boolean; admin: boolean; open: string | undefined; debt: { owed: number; overdue: number }; cutCharge: CutCharge }
const charged: Record<CutCharge, string> = { minimo: "Mientras tanto se factura el consumo mínimo.", plan: "Mientras tanto se factura el plan básico.", nada: "Mientras tanto no se le factura." }

/** Por qué una cuenta no está activa, y cómo sigue */
export async function StatusNotice({ account: { connection, metered, events }, canEdit, admin, open, debt, cutCharge }: StatusProps) {
  const { id, status } = connection, since = events.find((event) => ["corte", "suspension", "baja", "solicitud"].includes(event.kind)), on = since ? ` desde el ${formatDay(since.happenedOn)}` : ""
  if (status === "solicitada") return <Notice title="Todavía no tiene agua" action={canEdit && <ModalButton variant="primary" label="Activar" title="Activar la conexión"><QuickForm button="Activar" saved="Conexión activada" onSave={activateConnectionAction.bind(null, id)} fields={activationFields(open, metered)} /></ModalButton>}>Cuando esté instalada, activala para empezar a facturarle. La conexión se cobra con «Facturar aparte».</Notice>
  if (status === "cortada") return <Notice tone="bad" title={`Servicio cortado${on}`} action={canEdit && <ReconnectButton connectionId={id} overdue={debt.overdue} admin={admin} fees={await proposedFees("reconexion")} />}>{debt.overdue ? `Tiene ${gs(debt.overdue)} vencidos. ` : "Ya no tiene nada vencido. "}{charged[cutCharge]}</Notice>
  if (status === "suspendida") return <Notice tone="warn" title={`Suspendida por pedido del socio${on}`} action={canEdit && <ModalButton label="Reactivar" title="Reactivar el servicio"><QuickForm button="Reactivar" saved="Servicio reactivado" onSave={reactivateAction.bind(null, id)} fields={[{ name: "reason", label: "Nota", optional: true, wide: true }]} /></ModalButton>}>No se le factura hasta que vuelva.</Notice>
  if (status === "baja") return <Notice title={`Dada de baja${on}`}>{since?.note || "Ya no se le factura."}{debt.owed > 0 && ` Quedó debiendo ${gs(debt.owed)}.`}</Notice>
  return null
}

/** Un medidor que destruyó el socio y que todavía no se le facturó: puede objetarlo (Reglamento de Calidad, art. 27) */
export const DamageNotice = ({ damage: { id, connectionId, oldMeter, changedOn, total }, canEdit }: { damage: Awaited<ReturnType<typeof damagesOf>>[number]; canEdit: boolean }) =>
  <Notice tone="warn" title={`Medidor${oldMeter ? ` ${oldMeter}` : ""} destruido: ${gs(total)} sin facturar`} action={canEdit && <span className="row-actions">
    <ModalButton variant="primary" label="Facturar" title="Facturar el medidor destruido"><QuickForm button="Emitir factura" saved="Factura emitida" goTo="/comprobantes/:id" onSave={billDamageAction.bind(null, id)} intro={<p className="modal-text">Sale en una sola factura, aparte de la del mes, por {gs(total)}.</p>} fields={[damageDue()]} /></ModalButton>
    <ModalButton label="No cobrarlo" title="Dejar sin efecto la liquidación"><QuickForm button="Dejar sin efecto" saved="Liquidación sin efecto" onSave={waiveDamageAction.bind(null, id)} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true, placeholder: "No fue el socio: lo rompió un camión" }]} /></ModalButton>
  </span>}>Se cambió el {formatDay(changedOn)}. El socio puede objetar <Link href={`/socios/${connectionId}/papeles/liquidacion?cambio=${id}`} className="text-link">la liquidación</Link>: facturala cuando la acepte.</Notice>
