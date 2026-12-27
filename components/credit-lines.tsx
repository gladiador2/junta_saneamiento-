"use client"

import { useRef, useState } from "react"
import { onAmount } from "@/components/quick-form"
import type { TaxRules } from "@/lib/domain/bill"
import { linesTotal, summarize } from "@/lib/domain/billing"
import { creditLines, creditRounding, type Creditable } from "@/lib/domain/credit"
import { formatGs, gs } from "@/lib/domain/money"

const nothing = { total: 0, vat: 0, fee: 0, rounding: 0, wrong: false }

/** Cuánto se devuelve de cada línea de la factura. El total sale del mismo cálculo que usa la emisión. `left`: lo que le queda a la factura, y de eso cuánto es tasa. */
export function CreditLines({ lines, rules, left }: { lines: Creditable[]; rules: TaxRules; left: { total: number; erssan: number } }) {
  const box = useRef<HTMLDivElement>(null), [sums, setSums] = useState(nothing), choosable = lines.filter((line) => line.kind !== "tasa")
  const inputs = () => [...box.current!.querySelectorAll("input")]
  const recount = () => {
    const chosen = inputs().map((input, at) => ({ lineId: choosable[at].id, amount: Number(input.value.replace(/\D/g, "") || 0) }))
    const credit = creditLines(lines, chosen, rules), { total, vat, erssan } = summarize(credit), rounding = creditRounding({ total, erssan }, left)
    setSums({ total: total - rounding, vat, rounding, fee: linesTotal(credit.filter((line) => line.kind === "tasa")), wrong: chosen.some(({ amount }, at) => amount > choosable[at].left) })
  }
  const all = () => { inputs().forEach((input, at) => { input.value = formatGs(choosable[at].left) }); recount() }
  return <div ref={box} className="credit-lines wide-field" onInput={recount}>
    <div className="credit-head"><span>Cuánto se devuelve de cada cosa</span><button type="button" className="text-action" onClick={all}>Devolver todo</button></div>
    {choosable.map((line) => <label key={line.id}><span><strong>{line.description}</strong><small>Hasta {gs(line.left)}</small></span><span className="input-unit"><input name={`devolver-${line.id}`} inputMode="numeric" placeholder="0" className="amount-input" onInput={onAmount} /><i>Gs.</i></span></label>)}
    <p><span>{sums.wrong ? "Hay un importe mayor al que se puede devolver" : <>Total de la nota{sums.vat > 0 && `, con ${gs(sums.vat)} de IVA`}{sums.fee > 0 && `, con ${gs(sums.fee)} de tasa ERSSAN`}{sums.rounding > 0 && `, menos ${gs(sums.rounding)} que se habían redondeado`}</>}</span><strong>{gs(sums.total)}</strong></p>
  </div>
}
