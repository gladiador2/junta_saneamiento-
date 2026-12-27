"use client"

import { Trash2 } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { onAmount } from "@/components/quick-form"
import type { TaxRules } from "@/lib/domain/bill"
import { priceLines, roundedTotals } from "@/lib/domain/billing"
import { feeDraft, type Fee } from "@/lib/domain/draft"
import { formatGs, gs } from "@/lib/domain/money"

export type FeeOption = Fee & { amount: number }
const digits = (input: HTMLInputElement | null | undefined) => Number(input?.value.replace(/\D/g, "") || 0)

/** Qué aranceles van en una factura, con su cantidad y su importe. El total sale del mismo cálculo que usa la emisión. */
export function FeeLines({ fees, chosen, rules }: { fees: FeeOption[]; chosen: number[]; rules: TaxRules }) {
  const box = useRef<HTMLDivElement>(null), [ids, setIds] = useState(chosen), [totals, setTotals] = useState({ total: 0, vat: 0, erssan: 0, rounding: 0 })
  const lines = ids.flatMap((id) => fees.find((fee) => fee.id === id) ?? [])
  const recount = () => {
    const field = (name: string) => box.current?.querySelector<HTMLInputElement>(`[name="${name}"]`)
    setTotals(roundedTotals(priceLines(lines.map((fee) => feeDraft(fee, digits(field(`cantidad-${fee.id}`)), digits(field(`importe-${fee.id}`)))), rules)))
  }
  // Al agregar o quitar uno, los casilleros ya están en la página
  useLayoutEffect(recount, [ids])
  return <div ref={box} className="fee-lines" onInput={recount}>
    {lines.map((fee) => <fieldset key={fee.id}><legend>{fee.name}</legend>
      <label><span>Cantidad</span><input name={`cantidad-${fee.id}`} inputMode="numeric" required defaultValue={1} className="amount-input" onInput={onAmount} /></label>
      <label><span>Importe</span><input name={`importe-${fee.id}`} inputMode="numeric" required defaultValue={fee.amount ? formatGs(fee.amount) : ""} className="amount-input" onInput={onAmount} /></label>
      <label className="fee-note"><span>Detalle <em>(opcional)</em></span><input name={`detalle-${fee.id}`} maxLength={120} /></label>
      <button type="button" className="row-more" aria-label={`Quitar ${fee.name}`} onClick={() => setIds(ids.filter((id) => id !== fee.id))}><Trash2 size={16} /></button>
    </fieldset>)}
    <div className="fee-add"><label><span className="sr-only">Agregar un arancel</span><select value="" required={!lines.length} onChange={(event) => setIds([...ids, Number(event.target.value)])}><option value="">{lines.length ? "Agregar otro…" : "Elegí qué facturar…"}</option>{fees.filter((fee) => !ids.includes(fee.id)).map((fee) => <option key={fee.id} value={fee.id}>{fee.name}{fee.amount ? ` · ${gs(fee.amount)}` : ""}</option>)}</select></label>
      <p><span>Total{totals.vat > 0 && `, con ${gs(totals.vat)} de IVA`}{totals.erssan > 0 && `, con ${gs(totals.erssan)} de tasa ERSSAN`}{totals.rounding > 0 && `, redondeado en ${gs(totals.rounding)}`}</span><strong>{gs(totals.total)}</strong></p></div>
  </div>
}
