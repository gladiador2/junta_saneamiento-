import { cutServiceAction, reconnectAction } from "@/app/actions/cutoffs"
import { ModalButton } from "@/components/overlays"
import { QuickForm, type Field } from "@/components/quick-form"
import { localDate } from "@/lib/domain/dates"
import { gs } from "@/lib/domain/money"

type ProposedFee = { id: number; name: string; amount: number }
const today = () => localDate(new Date())
const when = (label: string): Field => ({ name: "day", label, type: "date", value: today(), max: today() })
/** Van a la próxima factura; se puede cambiar el importe o vaciarlo */
const feeFields = (fees: ProposedFee[]): Field[] => fees.map((fee) => ({ name: `importe-${fee.id}`, label: fee.name, type: "number", unit: "Gs.", value: fee.amount || null, optional: true, help: "Va en la próxima factura. Vacío, no se cobra." }))

export const CutButton = ({ connectionId, customer, fees }: { connectionId: number; customer: string; fees: ProposedFee[] }) =>
  <ModalButton variant="text" label="Cortar" title={`Registrar el corte de ${customer}`}><QuickForm button="Registrar corte" saved="Corte registrado" onSave={cutServiceAction.bind(null, connectionId)} intro={<p className="modal-text">Registralo cuando el agua ya esté cortada.</p>} fields={[when("Fecha del corte"), ...feeFields(fees)]} /></ModalButton>

/** Con algo vencido, solo quien administra puede reconectar, y dice por qué. */
export const ReconnectButton = ({ connectionId, overdue, admin, fees, text }: { connectionId: number; overdue: number; admin: boolean; fees: ProposedFee[]; text?: boolean }) =>
  <ModalButton variant={text ? "text" : "primary"} label="Reconectar" title="Reconectar el servicio" disabled={overdue > 0 && !admin} hint={overdue > 0 && !admin ? "Tiene facturas vencidas: primero hay que cobrarlas" : undefined}>
    <QuickForm button="Reconectar" saved="Servicio reconectado" onSave={reconnectAction.bind(null, connectionId)} intro={overdue > 0 && <p className="modal-text">Todavía tiene {gs(overdue)} vencidos. Podés reconectar igual, por ejemplo por un acuerdo de pago; el motivo queda registrado.</p>} fields={[when("Fecha de la reconexión"), ...feeFields(fees), ...(overdue > 0 ? [{ name: "reason", label: "Motivo", type: "textarea" as const, wide: true }] : [])]} />
  </ModalButton>
