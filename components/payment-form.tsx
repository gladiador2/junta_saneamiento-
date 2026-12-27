"use client"

import { Check } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { registerPaymentAction } from "@/app/actions/payments"
import { onAmount, QuickForm } from "@/components/quick-form"
import { inCash } from "@/lib/domain/billing"
import { formatDay } from "@/lib/domain/dates"
import { paymentLabels, paymentMethods } from "@/lib/domain/labels"
import { formatGs, gs } from "@/lib/domain/money"
import { coverOldest, paymentEffect } from "@/lib/domain/receivable"

export type Debt = { id: number; name: string; dueOn: string; owed: number; overdue: boolean }
const sum = (debts: Debt[]) => debts.reduce((total, { owed }) => total + owed, 0)

/** Cobra una cuenta. Mientras se escribe el importe muestra qué facturas cubre, con la misma cuenta que hace el cobro. Propone lo que se puede pagar en efectivo. */
export function PaymentForm({ connectionId, debts }: { connectionId: number; debts: Debt[] }) {
  const owed = inCash(sum(debts)), input = useRef<HTMLInputElement>(null), [amount, setAmount] = useState(owed)
  const covered = new Map(coverOldest(debts, amount).parts.map((part) => [part.id, part.amount]))
  const choices = [["Todo", owed], ["Lo vencido", inCash(sum(debts.filter((debt) => debt.overdue)))], ["La más vieja", inCash(debts[0]?.owed ?? 0)]] as const
  const offered = choices.filter(([, value], at) => value > 0 && choices.findIndex(([, other]) => other === value) === at)
  useEffect(() => { if (matchMedia("(pointer: fine)").matches) input.current?.select() }, [])
  const choose = (value: number) => { input.current!.value = formatGs(value); setAmount(value); input.current!.focus() }
  return <QuickForm button={amount ? `Cobrar ${gs(amount)}` : "Cobrar"} saved="Cobro registrado" goTo="/cobros/:id" onSave={registerPaymentAction.bind(null, connectionId)}
    intro={<>
      {debts.length > 0 && <ul className="debt-list" aria-label="Lo que debe">{debts.map((debt) => {
        const part = covered.get(debt.id) ?? 0
        return <li key={debt.id} className={part ? "debt-covered" : undefined}><span className="debt-check">{part === debt.owed && <Check size={13} />}</span><span><strong>{debt.name}</strong><small className={debt.overdue ? "debt-late" : undefined}>{debt.overdue ? "Venció" : "Vence"} el {formatDay(debt.dueOn)}{part > 0 && part < debt.owed && ` · se pagan ${gs(part)}`}</small></span><b>{formatGs(debt.owed)}</b></li>
      })}</ul>}
      <div className="form-grid pay-amount"><label><span>Cuánto paga</span><span className="input-unit"><input ref={input} name="amount" inputMode="numeric" required autoComplete="off" defaultValue={owed ? formatGs(owed) : ""} className="amount-input" onInput={(event) => { onAmount(event); setAmount(Number(event.currentTarget.value.replace(/\D/g, ""))) }} /><i>Gs.</i></span></label>
        {offered.length > 1 && <div className="pay-choices" role="group" aria-label="Importes sugeridos">{offered.map(([label, value]) => <button key={label} type="button" aria-pressed={amount === value} onClick={() => choose(value)}>{label}<b>{formatGs(value)}</b></button>)}</div>}</div>
      <p className="pay-effect" aria-live="polite">{paymentEffect(debts, amount)}</p>
    </>} fields={[
      { name: "method", label: "Forma de pago", options: paymentMethods.map((method) => [method, paymentLabels[method]]) },
      { name: "reference", label: "Comprobante", optional: true, help: "El número de la transferencia, o el del cheque y su banco", when: ["method", ...paymentMethods.filter((method) => method !== "efectivo")] },
    ]} />
}
