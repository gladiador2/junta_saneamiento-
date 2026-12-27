"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { countCashAction } from "@/app/actions/payments"
import { onAmount, QuickForm, type SaveAction } from "@/components/quick-form"
import { cashTotal, denominations, gapText, type CashDetail } from "@/lib/domain/cash"
import { formatGs, gs } from "@/lib/domain/money"

/** Cuántos hay de cada billete y de cada moneda. Suma mientras se escribe y lo compara con los libros. */
export function CountForm({ balance }: { balance: number }) {
  const [detail, setDetail] = useState<CashDetail>({}), router = useRouter(), total = cashTotal(detail), gap = total - balance
  // Si no se pudo guardar porque cambió la caja, trae lo que dicen los libros ahora
  const save: SaveAction = async (values, context) => { const result = await countCashAction(values, context); if (!result.ok && !result.confirm) router.refresh(); return result }
  return <QuickForm button="Guardar el arqueo" confirm="Está bien contado, guardar" saved="Arqueo guardado" goTo="/cobros/arqueo/:id" onSave={save} fields={[{ name: "seen", label: "", type: "hidden", value: balance }, { name: "note", label: "Observación", optional: true, wide: true, placeholder: "Quién estaba, o por qué hay una diferencia" }]}
    intro={<div className="count-lines">
      <p className="count-head"><span>Billete o moneda</span><span>Cuántos</span><span>Importe</span></p>
      {denominations.map((value) => <label key={value}><span>{gs(value)}</span>
        <input name={`cantidad-${value}`} inputMode="numeric" autoComplete="off" placeholder="0" className="amount-input" onInput={(event) => { onAmount(event); const count = Number(event.currentTarget.value.replace(/\D/g, "")); setDetail((before) => ({ ...before, [value]: count })) }} />
        <b>{detail[value] ? formatGs(value * detail[value]) : "—"}</b></label>)}
      <p><span>Contado</span><strong>{gs(total)}</strong></p>
      <p aria-live="polite"><span>Según los libros, {gs(balance)}</span><strong className={gap ? "warning-number" : undefined}>{total || !balance ? gapText(gap) : "falta contar"}</strong></p>
    </div>} />
}
