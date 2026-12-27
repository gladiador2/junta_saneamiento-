import { ArrowLeft, MessageCircle, Wallet } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { notFound } from "next/navigation"
import { voidPaymentAction } from "@/app/actions/members"
import { ModalButton } from "@/components/overlays"
import { linkButton, Notice, PageHeading } from "@/components/page-parts"
import { PaperTop } from "@/components/paper"
import { QuickForm } from "@/components/quick-form"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import { formatDateTime } from "@/lib/domain/dates"
import { paymentLabels, staff, viewers } from "@/lib/domain/labels"
import { whatsapp } from "@/lib/domain/links"
import { formatGs, gs } from "@/lib/domain/money"
import { debtName } from "@/lib/domain/receivable"
import { idParam } from "@/lib/search-params"
import { getReceipt } from "@/lib/services/payments"
import { getSettings } from "@/lib/services/settings"

export const metadata: Metadata = { title: "Recibo" }

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePage(viewers), id = idParam((await params).id), receipt = id ? await getReceipt(id) : null
  // Un saldo a favor anterior al sistema no lleva recibo
  if (!receipt?.receipt) notFound()
  const junta = await getSettings(), number = String(receipt.receipt).padStart(6, "0"), voided = receipt.voidedAt !== null
  const text = `Hola, ${receipt.customer}. ${junta.name} recibió su pago de ${gs(receipt.amount)} el ${formatDateTime(receipt.paidAt)}, recibo N.º ${number}. ${receipt.owed ? `Le queda un saldo de ${gs(receipt.owed)}.` : "Su cuenta queda al día."} ¡Gracias!`
  const chat = voided ? null : whatsapp(receipt.phone, text)
  return <>
    <PageHeading eyebrow={`Cuenta ${receipt.account}`} title={`Recibo N.º ${number}`} description={`${receipt.customer} · ${gs(receipt.amount)}`}>
      <Link href="/cobros" className={linkButton()}>{staff.includes(user.role) ? <><Wallet data-icon="inline-start" /> Cobrar otra cuenta</> : <><ArrowLeft data-icon="inline-start" /> Cobros</>}</Link>
      {chat && <a href={chat} target="_blank" rel="noopener noreferrer" className={linkButton()}><MessageCircle data-icon="inline-start" /> WhatsApp</a>}
      <PrintButton />
    </PageHeading>
    <div className="view">
      {voided && <div className="no-print"><Notice tone="bad" title="Este cobro está anulado">{receipt.voidReason}. Lo que había pagado vuelve a deberse.</Notice></div>}
      <article className="kude-paper receipt-paper">
        <PaperTop junta={junta} title="RECIBO DE DINERO" number={`N.º ${number}`}><span>Fecha: {formatDateTime(receipt.paidAt)}</span>{voided && <b className="receipt-void">ANULADO</b>}</PaperTop>
        <div className="kude-info-grid receipt-info"><div><span>RECIBIMOS DE</span><strong>{receipt.customer}</strong></div><div><span>CUENTA</span><strong>{receipt.account}</strong></div><div><span>FORMA DE PAGO</span><strong>{paymentLabels[receipt.method]}{receipt.reference && ` · ${receipt.reference}`}</strong></div></div>
        <table className="kude-table"><thead><tr><th>EN CONCEPTO DE</th><th>IMPORTE</th></tr></thead><tbody>
          {receipt.covered.map((debt, at) => <tr key={at}><td>{debtName(debt.reference)}</td><td>{formatGs(debt.amount)}</td></tr>)}
          {receipt.favor > 0 && <tr><td>Saldo a favor, para las próximas facturas</td><td>{formatGs(receipt.favor)}</td></tr>}
        </tbody></table>
        <div className="kude-totals"><div><span>SON</span><span>{receipt.words}</span></div><div className="kude-grand-total"><span>TOTAL RECIBIDO</span><strong>{gs(receipt.amount)}</strong></div></div>
        <div className="receipt-foot"><p>{voided ? "Este recibo no tiene validez." : receipt.owed ? <>Saldo pendiente después de este pago: <strong>{gs(receipt.owed)}</strong></> : "La cuenta queda al día."}</p><p className="receipt-sign">{receipt.user ?? "Firma y sello"}</p></div>
        <div className="kude-footer">Comprobante de pago. No reemplaza a la factura electrónica.</div>
      </article>
      {user.role === "administrador" && !voided && <div className="paper-actions">{receipt.documentId ? <Link href={`/comprobantes/${receipt.documentId}`} className="text-link">Es el pago de una factura al contado: se anula con la factura</Link>
        : <ModalButton variant="text" label="Anular este cobro" title={`Anular el recibo N.º ${number}`}><QuickForm button="Anular cobro" saved="Cobro anulado" onSave={voidPaymentAction.bind(null, receipt.id)} intro={<p className="modal-text">Lo que pagó vuelve a deberse y el recibo queda como anulado. Si el dinero ya se devolvió o el cheque no tenía fondos, es lo que corresponde.</p>} fields={[{ name: "reason", label: "Motivo", type: "textarea", wide: true }]} /></ModalButton>}</div>}
    </div>
  </>
}
