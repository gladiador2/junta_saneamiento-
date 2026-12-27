import { CircleAlert, CloudUpload, FilePlus2, History, Wallet } from "lucide-react"
import Link from "@/components/link"
import { annulDocumentAction, cancelDocumentAction, creditNoteAction, debitNoteAction, nominateAction, retryDocumentAction, syncDocumentAction } from "@/app/actions/documents"
import { voidDocumentNumberAction } from "@/app/actions/settings"
import { ActionButton } from "@/components/action-button"
import { CreditLines } from "@/components/credit-lines"
import { ModalButton } from "@/components/overlays"
import { DetailRow, DocumentBadge, SectionCard, StatusBadge, type Tone } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { CopyButton } from "@/components/small-buttons"
import { addDays, formatDateTime, formatDay, localDate } from "@/lib/domain/dates"
import { numberOf, type DocumentStep } from "@/lib/domain/fiscal"
import { buyerDocument, documentOptions, identityFields, NO_IDENTITY, RUC } from "@/lib/domain/identity"
import { cancelHours, creditReasons, debitReasons, documentName, documentTitle, eventLabels, INVOICE, paymentLabels, type EventOutcome } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { isOverdue } from "@/lib/domain/receivable"
import type { DocumentDetail } from "@/lib/services/document-queries"
import type { listEvents } from "@/lib/services/transmission"
import { rucLookup } from "../../socios/fields"

type CardProps = { detail: DocumentDetail; steps: DocumentStep[] }
const OFF = "El envío a la DNIT está apagado: se prende en Ajustes"
const Text = ({ children }: { children: React.ReactNode }) => <p className="modal-text">{children}</p>
const why = (placeholder: string) => ({ name: "reason", label: "Motivo", type: "textarea" as const, wide: true, placeholder })
const choices = (reasons: Record<number, string>) => Object.entries(reasons) as [string, string][]

/** En una frase: en qué quedó y qué falta */
function standing({ document, related, junta }: DocumentDetail) {
  const { status, sifenMessage, approvedAt } = document
  if (status === "pendiente") return !junta.sifenSending ? "El envío está apagado: sale cuando se prenda en Ajustes." : related && related.status !== "aprobado" ? `Sale cuando la DNIT apruebe la factura ${numberOf(related)}.` : sifenMessage ?? "Sale sola en unos minutos."
  if (status === "enviado") return "La DNIT la recibió y la está procesando. Se consulta sola cada pocos minutos."
  if (status === "aprobado") return `Aprobada el ${formatDateTime(approvedAt!)}.`
  if (status === "rechazado") return `La DNIT no la aceptó: ${sifenMessage ?? "sin explicación"}`
  if (status === "inutilizado") return "La DNIT ya sabe que este número no se usa."
  return approvedAt ? "Se canceló ante la DNIT: ya no tiene efecto." : "Se anuló antes de que la DNIT la aprobara. Falta informarle que este número no se usa."
}

export function SifenCard({ detail, steps, admin }: CardProps & { admin: boolean }) {
  const { document, customer, junta } = detail, { id, documentType, status, cdc, approvedAt } = document, name = documentName(documentType), sending = junta.sifenSending
  const can = (step: DocumentStep) => steps.includes(step), person = identityFields(customer)
  const buttons = [
    can("corregir") && <ActionButton key="corregir" variant="primary" disabled={!sending} hint={sending ? undefined : OFF} action={retryDocumentAction.bind(null, id)} ask="Se vuelve a armar con los datos que hoy tienen la junta y el socio, y se manda de nuevo con el mismo número. Corregí antes lo que haya marcado la DNIT.">Reenviar corregida</ActionButton>,
    sending && (can("enviar") || can("consultar")) && <ActionButton key="enviar" action={syncDocumentAction.bind(null, id)}>{can("enviar") ? "Enviar ahora" : "Consultar ahora"}</ActionButton>,
    can("nominar") && <ModalButton key="nominar" label="Informar el comprador" title="Informar el comprador a la DNIT" disabled={!sending} hint={sending ? undefined : OFF}><QuickForm button="Informar a la DNIT" saved="Comprador informado" onSave={nominateAction.bind(null, id)} intro={<Text>La factura salió sin el documento del socio. Se informa una sola vez y no se puede deshacer.</Text>} fields={[
      { name: "documentType", label: "Documento", value: person.type === NO_IDENTITY ? 1 : person.type, options: documentOptions.filter(([type]) => type !== NO_IDENTITY) }, { name: "documentNumber", label: "Número", value: person.number }, rucLookup(["documentType", String(RUC)]), { name: "name", label: "Nombre o razón social", value: customer.name, wide: true }, why("El socio trajo su documento"),
    ]} /></ModalButton>,
    can("cancelar") && <ModalButton key="cancelar" label="Cancelar" title={`Cancelar la ${name}`} disabled={!sending} hint={sending ? undefined : OFF}><QuickForm button={`Cancelar la ${name}`} saved="Cancelada ante la DNIT" onSave={cancelDocumentAction.bind(null, id)} intro={<Text>Queda sin efecto ante la DNIT y en la cuenta del socio: lo facturado se puede volver a facturar, y lo que ya pagó le queda a favor. Hay tiempo hasta el {formatDateTime(new Date(approvedAt!.getTime() + cancelHours[documentType] * 3_600_000))}.</Text>} fields={[why("Se facturó por error")]} /></ModalButton>,
    can("anular") && <ModalButton key="anular" label="Anular" title={`Anular la ${name}`}><QuickForm button={`Anular la ${name}`} saved="Anulada" onSave={annulDocumentAction.bind(null, id)} intro={<Text>Queda sin efecto en la cuenta del socio: lo facturado se puede volver a facturar. Su número queda gastado, y después hay que informarle a la DNIT que no se usa.</Text>} fields={[why("Se facturó por error")]} /></ModalButton>,
    can("inutilizar") && admin && <ModalButton key="inutilizar" variant="primary" label="Informar el número" title={`Inutilizar el ${numberOf(document)}`} disabled={!sending} hint={sending ? undefined : OFF}><QuickForm button="Informar a la DNIT" saved="Número inutilizado" onSave={voidDocumentNumberAction.bind(null, id)} intro={<Text>Le avisa a la DNIT que ese número no se va a usar. No se puede deshacer.</Text>} fields={[why("Se anuló antes de enviarla")]} /></ModalButton>,
  ].filter(Boolean)
  return <SectionCard icon={CloudUpload} title="En la DNIT" action={<DocumentBadge status={status} />}>
    <p className="card-note">{standing(detail)}</p>
    <div className="card-details"><DetailRow label="CDC"><CopyButton value={cdc} shown={`${cdc.slice(0, 8)}…${cdc.slice(-6)}`} what="el CDC" /></DetailRow><DetailRow label="Emitida por">{detail.user ?? "El sistema"}</DetailRow>{detail.nominated && <DetailRow label="Comprador informado">{detail.nominated.customerName} · {buyerDocument(detail.nominated)?.join(" ")}</DetailRow>}</div>
    {buttons.length > 0 && <div className="card-buttons">{buttons}</div>}
  </SectionCard>
}

export function MoneyCard({ detail: { document, connection, debt, covered }, canEdit }: { detail: DocumentDetail; canEdit: boolean }) {
  if (!debt) return null
  const owed = debt.voidedAt ? 0 : debt.total - debt.paid, late = isOverdue({ dueOn: debt.dueOn, owed }, localDate(new Date())), [tone, state]: [Tone, string] = debt.voidedAt ? ["neutral", "Sin efecto"] : !owed ? ["good", "Pagada"] : late ? ["bad", "Vencida"] : ["warn", "Por cobrar"]
  return <SectionCard icon={Wallet} blue title="Cobro" action={<StatusBadge tone={tone}>{state}</StatusBadge>}>
    <div className="card-details">
      <DetailRow label="Importe" mono>{gs(document.total)}</DetailRow>
      {debt.total < document.total && !debt.voidedAt && <DetailRow label="Devuelto con notas" mono>{gs(document.total - debt.total)}</DetailRow>}
      <DetailRow label="Vence">{formatDay(debt.dueOn)}</DetailRow><DetailRow label="Falta cobrar" mono bold>{gs(owed)}</DetailRow>
    </div>
    {covered.length > 0 && <ul className="plain-list">{covered.map((row) => <li key={row.paymentId}><span><strong>{row.receipt ? <Link href={`/cobros/${row.paymentId}`} className="text-link">Recibo {row.receipt}</Link> : "Saldo a favor"}</strong><small>{formatDateTime(row.paidAt)} · {paymentLabels[row.method]}</small></span><b>{gs(row.amount)}</b></li>)}</ul>}
    <div className="card-foot link-actions"><Link href={`/socios/${connection.id}`} className="text-link">Ver la cuenta</Link>{canEdit && owed > 0 && <Link href={`/cobros?cuenta=${connection.id}`} className="text-link">Cobrar</Link>}</div>
  </SectionCard>
}

const DocumentItem = ({ row, title = numberOf(row) }: { row: DocumentDetail["notes"][number]; title?: string }) =>
  <li><span><strong><Link href={`/comprobantes/${row.id}`} className="text-link">{title}</Link></strong><small>{title === numberOf(row) ? "" : `${numberOf(row)} · `}{formatDateTime(row.issuedAt)}</small></span><b>{gs(row.total)}</b><DocumentBadge status={row.status} /></li>

/** La multa y la factura del mes salen juntas: cada una lleva a la otra */
export function CompanionCard({ detail: { document: { withPeriod }, companion } }: { detail: DocumentDetail }) {
  if (!companion) return null
  return <SectionCard icon={CircleAlert} title={withPeriod ? `Factura de ${periodName(withPeriod)}` : "Multa por falta de pago"} detail={withPeriod ? "Salieron juntas: su total a pagar ya suma esta multa" : "Va en su propia factura, y está sumada en el total a pagar de esta"}><ul className="plain-list"><DocumentItem row={companion} /></ul></SectionCard>
}

export function NotesCard({ detail: { document, junta, related, notes, creditable, debt }, steps }: CardProps) {
  const { id, documentType, detail: { rules } } = document, credit = steps.includes("credito"), debit = steps.includes("debito")
  if (documentType !== INVOICE) return related && <SectionCard icon={FilePlus2} title="La factura que corrige"><ul className="plain-list"><DocumentItem row={related} /></ul></SectionCard>
  if (!notes.length && !credit && !debit) return null
  return <SectionCard icon={FilePlus2} title="Notas sobre esta factura" detail="Una factura emitida no se modifica: se corrige con una nota">
    {notes.length > 0 && <ul className="plain-list">{notes.map((note) => <DocumentItem key={note.id} row={note} title={documentTitle(note.documentType)} />)}</ul>}
    {(credit || debit) && <div className="card-buttons">
      {credit && <ModalButton label="Nota de crédito" hint="Para devolver toda la factura o una parte" title={`Nota de crédito sobre la ${numberOf(document)}`} wide><QuickForm button="Emitir nota de crédito" saved="Nota de crédito emitida" goTo="/comprobantes/:id" onSave={creditNoteAction.bind(null, id)}
        intro={<Text>Baja lo que debe el socio. Lo que ya haya pagado de más le queda a favor. La tasa ERSSAN de lo que se devuelve se agrega sola.</Text>} fields={[{ name: "reason", label: "Motivo", options: choices(creditReasons), wide: true }]}><CreditLines lines={creditable} rules={rules} left={debt!} /></QuickForm></ModalButton>}
      {debit && <ModalButton label="Nota de débito" hint="Para cobrar algo que faltó" title={`Nota de débito sobre la ${numberOf(document)}`}><QuickForm button="Emitir nota de débito" saved="Nota de débito emitida" goTo="/comprobantes/:id" onSave={debitNoteAction.bind(null, id)}
        intro={<Text>Cobra algo que faltó en la factura, con su propio vencimiento.</Text>} fields={[
          { name: "reason", label: "Motivo", options: choices(debitReasons), value: 8, wide: true }, { name: "description", label: "Qué se cobra", wide: true, placeholder: "Diferencia de precio" }, { name: "amount", label: "Importe", type: "number", unit: "Gs." }, { name: "dueOn", label: "Vence el", type: "date", value: addDays(junta.dueDays) },
          { name: "erssan", label: "Es parte del servicio de agua", type: "checkbox", wide: true, help: "Se le agrega la tasa ERSSAN" },
        ]} /></ModalButton>}
    </div>}
  </SectionCard>
}

const outcomes: Record<EventOutcome, Tone> = { aceptado: "good", "en proceso": "warn", rechazado: "bad", error: "bad" }
export function EventsCard({ events }: { events: Awaited<ReturnType<typeof listEvents>>["rows"] }) {
  if (!events.length) return null
  return <SectionCard icon={History} title="Movimientos con la DNIT"><ol className="event-list sifen-events">{events.map((event) => <li key={event.id}><time>{formatDateTime(event.createdAt)}</time><span><strong>{eventLabels[event.kind]}</strong><small>{event.message}</small></span><StatusBadge tone={outcomes[event.outcome]}>{event.outcome}</StatusBadge></li>)}</ol></SectionCard>
}
