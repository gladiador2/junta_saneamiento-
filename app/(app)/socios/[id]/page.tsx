import { ArrowLeft, Receipt, Wallet } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { notFound } from "next/navigation"
import { issueSeparateAction } from "@/app/actions/billing"
import { FeeLines } from "@/components/fee-lines"
import { ModalButton } from "@/components/overlays"
import { linkButton, ModuleStats, Notice, PageHeading } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { requirePage } from "@/lib/auth"
import { addDays, localDate } from "@/lib/domain/dates"
import { accountCode, counted, paymentLabels, paymentMethods, staff, viewers } from "@/lib/domain/labels"
import { formatGs } from "@/lib/domain/money"
import { startingPeriod } from "@/lib/domain/periods"
import { idParam, textParam, type SearchParams } from "@/lib/search-params"
import { listFees, listPlans, listZones } from "@/lib/services/catalog"
import { getAccount } from "@/lib/services/customers"
import { damagesOf } from "@/lib/services/meters"
import { accountStatement } from "@/lib/services/payments"
import { currentPeriod } from "@/lib/services/periods"
import { readingHistory } from "@/lib/services/readings"
import { debtOf, favorOf } from "@/lib/services/receivables"
import { getSettings, rulesOf } from "@/lib/services/settings"
import { ConnectionCard, HolderCard, NextBillCard, PapersCard } from "./cards"
import { ConsumptionCard, EventsCard, StatementCard } from "./history"
import { DamageNotice, StatusNotice } from "./status"

export const metadata: Metadata = { title: "Cuenta" }

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requirePage(viewers), id = idParam((await params).id), account = id ? await getAccount(id) : null
  if (!id || !account) notFound()
  const { connection, customer, metered } = account, open = await currentPeriod(), today = localDate(new Date())
  const [junta, zones, plans, fees, debt, favor, statement, readings, damages] = await Promise.all([getSettings(), listZones(), listPlans(startingPeriod(open?.period, today)), listFees(), debtOf(id), favorOf(id), accountStatement(id), readingHistory(id, 24), damagesOf(id)])
  const canEdit = staff.includes(user.role), admin = user.role === "administrador", code = accountCode(junta.accountPrefix, connection.number), whole = textParam((await searchParams).cuenta) === "completa"
  const usable = fees.filter((fee) => fee.active).sort((a, b) => a.billing.localeCompare(b.billing)), requested = connection.status === "solicitada", closed = connection.status === "baja"
  return <>
    <PageHeading eyebrow={`Cuenta ${code}`} title={customer.name} description={[account.plan, account.zone, connection.address].filter(Boolean).join(" · ")}>
      <Link href="/socios" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Socios</Link>
      {canEdit && usable.length > 0 && <ModalButton label={<><Receipt data-icon="inline-start" /> Facturar aparte</>} title={`Facturar otros servicios a ${customer.name}`} wide>
        <QuickForm button="Emitir factura" saved="Factura emitida" goTo="/comprobantes/:id" onSave={issueSeparateAction.bind(null, id)}
          intro={<FeeLines fees={usable} rules={rulesOf(junta)} chosen={requested ? usable.filter((fee) => fee.moment === "conexion").map((fee) => fee.id) : []} />} fields={[
            { name: "condition", label: "Condición", options: [["credito", "A crédito: queda en su cuenta"], ["contado", "Al contado: paga ahora"]], wide: true },
            { name: "dueOn", label: "Vence el", type: "date", value: addDays(junta.dueDays), when: ["condition", "credito"] },
            { name: "method", label: "Forma de pago", options: paymentMethods.map((method) => [method, paymentLabels[method]]), when: ["condition", "contado"] },
            { name: "reference", label: "Comprobante", optional: true, help: "Con cheque, su número y el banco", when: ["condition", "contado"] },
          ]} />
      </ModalButton>}
      {canEdit && <Link href={`/cobros?cuenta=${id}`} className={linkButton("primary")}><Wallet data-icon="inline-start" /> Cobrar</Link>}
    </PageHeading>
    <div className="view">
      <StatusNotice account={account} canEdit={canEdit} admin={admin} open={open?.period} debt={debt} cutCharge={junta.cutCharge} />
      {customer.kind === "estado" && !customer.procurement && !closed && <Notice tone="warn" title="Falta el código de contratación">La DNIT lo pide en cada factura al Estado. Mientras no esté, sus facturas salen con uno genérico. Se carga en «Editar datos» del titular.</Notice>}
      {damages.map((damage) => <DamageNotice key={damage.id} damage={damage} canEdit={canEdit} />)}
      <ModuleStats items={[
        { label: "Debe", value: formatGs(debt.owed), unit: "Gs." },
        { label: "Vencido", value: formatGs(debt.overdue), unit: debt.invoices ? `Gs. en ${counted(debt.invoices, "factura", "facturas")}` : "Gs.", ...(debt.overdue > 0 && { tone: "warning" as const }) },
        { label: "Saldo a favor", value: formatGs(favor), unit: "Gs." },
        metered ? { label: "Último consumo", value: readings.length ? formatGs(readings[0].m3) : "—", unit: "m³" } : { label: "Modalidad", value: "Fija", unit: "sin medidor" },
      ]} />
      <div className="side-grid">
        <div className="stack">
          <StatementCard id={id} rows={statement} whole={whole} admin={admin} />
          {metered && <ConsumptionCard history={readings} />}
          <EventsCard account={account} />
        </div>
        <div className="stack">
          <HolderCard account={account} prefix={junta.accountPrefix} canEdit={canEdit && !closed} lookup={junta.hasCertificate} />
          <ConnectionCard account={account} zones={zones} plans={plans} readings={readings} canEdit={canEdit && !closed} owed={debt.owed} damageFees={usable.filter((fee) => fee.moment === "medidor")} />
          {!closed && <NextBillCard account={account} fees={usable.filter((fee) => !fee.fine)} open={open?.period} canEdit={canEdit} admin={admin} />}
          <PapersCard account={account} canEdit={canEdit && !closed} />
        </div>
      </div>
    </div>
  </>
}
