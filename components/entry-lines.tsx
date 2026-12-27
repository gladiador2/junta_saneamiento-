"use client"

import { Plus, Trash2 } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { onAmount } from "@/components/quick-form"
import { accountKindLabels, type AccountKind } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"

export type AccountOption = { id: number; code: string; name: string; kind: AccountKind }
const kinds = Object.keys(accountKindLabels) as AccountKind[]

/** Las líneas de un asiento, cada una con su cuenta y el debe o el haber. Abajo dice si cierra o cuánto falta. */
export function EntryLines({ accounts }: { accounts: AccountOption[] }) {
  const box = useRef<HTMLDivElement>(null), [rows, setRows] = useState([1, 2]), [sums, setSums] = useState({ debit: 0, credit: 0 })
  const recount = () => {
    const add = (side: string) => [...box.current!.querySelectorAll<HTMLInputElement>(`[name^="${side}-"]`)].reduce((sum, input) => sum + Number(input.value.replace(/\D/g, "") || 0), 0)
    setSums({ debit: add("debe"), credit: add("haber") })
  }
  // Al quitar una línea, sus importes dejan de sumar
  useLayoutEffect(recount, [rows])
  const left = sums.debit - sums.credit
  return <div ref={box} className="entry-lines wide-field" onInput={recount}>
    <div className="entry-head" aria-hidden><span>Cuenta</span><span>Debe</span><span>Haber</span></div>
    {rows.map((key, at) => <div key={key} className="entry-line" role="group" aria-label={`Línea ${at + 1}`}>
      <select name={`cuenta-${key}`} aria-label="Cuenta" required defaultValue=""><option value="" disabled>Elegí la cuenta…</option>{kinds.map((kind) => <optgroup key={kind} label={accountKindLabels[kind]}>{accounts.filter((account) => account.kind === kind).map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}</optgroup>)}</select>
      {["debe", "haber"].map((side) => <input key={side} name={`${side}-${key}`} aria-label={side === "debe" ? "Debe" : "Haber"} inputMode="numeric" placeholder={side === "debe" ? "Debe" : "Haber"} className="amount-input" onInput={onAmount} />)}
      <button type="button" className="row-more" aria-label={`Quitar la línea ${at + 1}`} disabled={rows.length <= 2} onClick={() => setRows(rows.filter((other) => other !== key))}><Trash2 size={16} /></button>
    </div>)}
    <div className="fee-add"><button type="button" className="text-action" onClick={() => setRows([...rows, Math.max(...rows) + 1])}><Plus size={14} /> Agregar una línea</button>
      <p role="status"><span>{!sums.debit && !sums.credit ? "Total" : left ? `Falta ${gs(Math.abs(left))} en el ${left > 0 ? "haber" : "debe"}` : "El asiento cierra"}</span><strong>{gs(Math.max(sums.debit, sums.credit))}</strong></p></div>
  </div>
}
