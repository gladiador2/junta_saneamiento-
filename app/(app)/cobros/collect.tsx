import { ArrowUpRight, Banknote, Wallet } from "lucide-react"
import Link from "@/components/link"
import { AccountPicker } from "@/components/account-picker"
import { DetailRow, SectionCard } from "@/components/page-parts"
import { PaymentForm } from "@/components/payment-form"
import { formatLongDate, type parseRange } from "@/lib/domain/dates"
import { accountCode, counted, paymentLabels } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { debtName, isOverdue } from "@/lib/domain/receivable"
import type { getAccount } from "@/lib/services/customers"
import { paymentTotals } from "@/lib/services/payments"
import { favorOf, openDebts } from "@/lib/services/receivables"

type Account = NonNullable<Awaited<ReturnType<typeof getAccount>>>

export async function CollectCard({ account, prefix, today }: { account: Account | null; prefix: string; today: string }) {
  const id = account?.connection.id, [debts, favor] = id ? await Promise.all([openDebts(id), favorOf(id)]) : [[], 0]
  return <SectionCard icon={Wallet} title="Registrar un cobro" detail="Cubre primero lo más viejo, y sale con su recibo" action={id && <Link href={`/socios/${id}`} className="text-link">Ver la cuenta <ArrowUpRight size={14} /></Link>}>
    <AccountPicker path="/cobros" value={account && { value: account.connection.id, label: account.customer.name, detail: [accountCode(prefix, account.connection.number), account.plan, account.connection.address].join(" · ") }} />
    {id && favor > 0 && <p className="card-note">Tiene {gs(favor)} a favor: van solos a las próximas facturas.</p>}
    {id && <PaymentForm key={id} connectionId={id} debts={debts.map(({ id, reference, dueOn, total, paid }) => ({ id, name: debtName(reference), dueOn, owed: total - paid, overdue: isOverdue({ dueOn, owed: total - paid }, today) }))} />}
  </SectionCard>
}

type Range = ReturnType<typeof parseRange>
export async function CashCard({ day, month }: { day: Range; month: Range }) {
  const [today, sofar] = await Promise.all([paymentTotals(day), paymentTotals(month)])
  const sum = (rows: typeof today) => rows.reduce((total, row) => ({ amount: total.amount + row.amount, count: total.count + row.count }), { amount: 0, count: 0 }), all = sum(today), monthly = sum(sofar)
  const link = (range: Range) => hrefWith("/cobros", { desde: range.fromText, hasta: range.toText })
  return <SectionCard icon={Banknote} blue title="Cobrado hoy" detail={formatLongDate(day.from)}>
    <div className="card-details">{today.map((row) => <DetailRow key={row.method} label={`${paymentLabels[row.method]} · ${row.count}`} mono>{gs(row.amount)}</DetailRow>)}
      <DetailRow label={all.count ? `Total · ${counted(all.count, "cobro", "cobros")}` : "Todavía nada"} bold>{gs(all.amount)}</DetailRow></div>
    <div className="card-foot"><DetailRow label={`En ${periodName(month.toText.slice(0, 7)).toLowerCase()}`} bold>{gs(monthly.amount)}</DetailRow>
      <div className="link-actions"><Link href={link(day)} scroll={false} className="text-link">Ver los de hoy</Link><Link href={link(month)} scroll={false} className="text-link">Ver los del mes</Link><Link href="/cobros/arqueo" className="text-link">Arqueo de caja</Link></div></div>
  </SectionCard>
}
