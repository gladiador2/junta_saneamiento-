import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { notFound } from "next/navigation"
import { KudePaper } from "@/components/kude-paper"
import { linkButton, PageHeading } from "@/components/page-parts"
import { RefreshSoon } from "@/components/refresh-soon"
import { requirePage } from "@/lib/auth"
import { formatDateTime } from "@/lib/domain/dates"
import { documentSteps, numberOf } from "@/lib/domain/fiscal"
import { buyerDocument } from "@/lib/domain/identity"
import { documentTitle, INVOICE, staff, viewers } from "@/lib/domain/labels"
import { periodName } from "@/lib/domain/periods"
import { idParam } from "@/lib/search-params"
import { getDocument } from "@/lib/services/document-queries"
import { debtOf } from "@/lib/services/receivables"
import { listEvents } from "@/lib/services/transmission"
import { DocumentButtons } from "../buttons"
import { CompanionCard, EventsCard, MoneyCard, NotesCard, SifenCard } from "./cards"

export const metadata: Metadata = { title: "Comprobante" }

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePage(viewers), id = idParam((await params).id), detail = id ? await getDocument(id) : null
  if (!detail) notFound()
  const { document, nominated, notes, creditable, debt } = detail, { documentType, period, withPeriod } = document, canEdit = staff.includes(user.role)
  const [{ owed }, { rows: events }] = await Promise.all([debtOf(detail.connection.id), listEvents({ documentId: document.id })])
  // Una nota siempre lleva al comprador: solo una factura puede haber salido sin él
  const identified = documentType !== INVOICE || Boolean(buyerDocument(document) ?? nominated)
  const leaving = detail.junta.sifenSending && document.status === "pendiente" && Date.now() - document.issuedAt.getTime() < 60_000
  const steps = canEdit ? documentSteps({ ...document, identified, creditable: Boolean(debt?.total) && creditable.some((line) => line.kind !== "tasa"), notes }) : []
  return <>
    {leaving && <RefreshSoon />}
    <PageHeading eyebrow={`Cuenta ${document.detail.account}`} title={`${documentTitle(documentType)} ${numberOf(document)}`} description={[document.customerName, period && periodName(period), withPeriod && "multa por falta de pago", `emitida el ${formatDateTime(document.issuedAt)}`].filter(Boolean).join(" · ")}>
      <Link href="/comprobantes" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Comprobantes</Link>
      <DocumentButtons detail={detail} owed={owed} />
    </PageHeading>
    <div className="view"><div className="side-grid document-grid">
      <KudePaper detail={detail} />
      <div className="stack">
        <SifenCard detail={detail} steps={steps} admin={user.role === "administrador"} />
        <MoneyCard detail={detail} canEdit={canEdit} />
        <CompanionCard detail={detail} />
        <NotesCard detail={detail} steps={steps} />
        <EventsCard events={events} />
      </div>
    </div></div>
  </>
}
