import { ArrowUpRight, FileCode2, FileDown, MessageCircle, ReceiptText } from "lucide-react"
import Link from "@/components/link"
import { linkButton } from "@/components/page-parts"
import { formatDay } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { documentName, INVOICE, voidStatuses } from "@/lib/domain/labels"
import { whatsapp } from "@/lib/domain/links"
import { gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import type { DocumentDetail } from "@/lib/services/document-queries"

/** El chat del socio con su comprobante ya contado. `owed` es todo lo que debe la cuenta hoy. */
function chatOf({ document, customer, junta, debt }: DocumentDetail, owed: number) {
  const { documentType, status, period, total, dueOn, qrUrl } = document, left = debt && !debt.voidedAt ? debt.total - debt.paid : 0
  if (voidStatuses.includes(status)) return null
  const name = `su ${documentName(documentType)}${period ? ` de ${periodName(period)}` : ""} N.º ${numberOf(document)}`
  const pay = documentType !== INVOICE ? "" : left === 0 ? " Ya está pagada." : ` Vence el ${formatDay(dueOn!)}.${owed > left ? ` Con lo que debía de antes, el total a pagar es ${gs(owed)}.` : left < total ? ` Queda por pagar ${gs(left)}.` : ""}`
  // Solo lo que tiene validez se puede consultar en la DNIT
  const link = status === "aprobado" && qrUrl && !qrUrl.includes("/consultas-test/") ? ` Puede verla en la página de la DNIT: ${qrUrl}` : ""
  return whatsapp(customer.phone, `Hola, ${customer.name}. ${junta.name} le envía ${name}, por ${gs(total)}.${pay}${link} ¡Gracias!`)
}

/** `preview`: en la vista previa, además, el camino al resto */
export function DocumentButtons({ detail, owed, preview }: { detail: DocumentDetail; owed: number; preview?: boolean }) {
  const { id, documentType, signedXml } = detail.document, chat = chatOf(detail, owed)
  return <>
    {preview && <Link href={`/comprobantes/${id}`} className={linkButton()}><ArrowUpRight data-icon="inline-start" /> Ver todo</Link>}
    {!preview && documentType === INVOICE && <a href={`/comprobantes/${id}/pdf?formato=ticket`} target="_blank" rel="noopener" className={linkButton()}><ReceiptText data-icon="inline-start" /> Ticket</a>}
    {signedXml && <a href={`/comprobantes/${id}/xml`} download className={linkButton()}><FileCode2 data-icon="inline-start" /> XML</a>}
    {chat && <a href={chat} target="_blank" rel="noopener noreferrer" className={linkButton()}><MessageCircle data-icon="inline-start" /> WhatsApp</a>}
    <a href={`/comprobantes/${id}/pdf`} target="_blank" rel="noopener" className={linkButton("primary")}><FileDown data-icon="inline-start" /> PDF</a>
  </>
}
