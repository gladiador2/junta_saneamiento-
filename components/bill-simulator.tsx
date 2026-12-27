"use client"

import { Activity, CheckCircle2, Sparkles } from "lucide-react"
import { useState } from "react"
import { BrandMark } from "@/components/brand"
import type { FeeOption } from "@/components/fee-lines"
import { onAmount } from "@/components/quick-form"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import type { Minimum, Rate, TaxRules } from "@/lib/domain/bill"
import { priceLines, roundedTotals, type Line } from "@/lib/domain/billing"
import { feeDraft, planTitle, waterLines } from "@/lib/domain/draft"
import { formatGs, formatM3, formatPercent, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"

export type SimulatedPlan = { id: number; name: string; category: string; metered: boolean; rate: Rate; minimum: Minimum | null }
type Props = { plans: SimulatedPlan[]; fees: FeeOption[]; rules: TaxRules; board: { name: string; logo: string | null }; period: string }

const digits = (text: string) => Number(text.replace(/\D/g, "") || 0)
const MAX_M3 = 9_999
const trialFields: [keyof Rate, string][] = [["amount", "Plan básico"], ["includedM3", "m³ incluidos"], ["excessPrice", "Excedente por m³"]]

const Sub = ({ label, amount }: { label: string; amount: number }) => <div className="preview-line preview-sub"><span>{label}</span><span>{gs(amount)}</span></div>
const Charge = ({ line }: { line: Line }) => <><div className="preview-line"><span>{line.description}</span><span>{gs(line.total)}</span></div>{line.quantity > 1 && <div className="preview-line preview-sub"><span>{line.unit === "m3" ? formatM3(line.quantity) : line.quantity} × {gs(line.unitPrice)}</span></div>}</>

/** Cuánto saldría una factura. Usa las mismas funciones que la emiten: si acá da un importe, la factura da ese importe. */
export function BillSimulator({ plans, fees, rules, board, period }: Props) {
  const [planId, setPlanId] = useState(plans[0]?.id), [typed, setTyped] = useState<number | null>(null), [previous, setPrevious] = useState(0), [feeId, setFeeId] = useState(0)
  /** Precios que se están probando, sin guardarlos */
  const [trial, setTrial] = useState<Rate | null>(null)
  const plan = plans.find((option) => option.id === planId) ?? plans[0], fee = fees.find((option) => option.id === feeId)
  if (!plan) return <aside className="tariff-preview-column"><div className="formula-note"><span><Sparkles size={15} /></span><p><strong>Simulador</strong><br />Cuando cargues un plan con su precio, acá vas a poder probar cuánto paga cada uno.</p></div></aside>

  const { metered, minimum } = plan, rate = trial ?? plan.rate, m3 = metered ? typed ?? plan.rate.includedM3 + 4 : 0
  const lines = priceLines([...waterLines({ plan: plan.name, metered, rate, minimum }, m3), ...(fee ? [feeDraft(fee, 1, fee.amount)] : [])], rules)
  const totals = roundedTotals(lines, previous), tax = lines.find((line) => line.kind === "tasa"), slider = Math.max(30, Math.ceil(plan.rate.includedM3 / 10) * 30)
  return <aside className="tariff-preview-column">
    <div className="preview-sticky-label"><span><Sparkles size={15} /> SIMULADOR EN VIVO</span><span>{trial ? "Precios de prueba" : periodName(period)}</span></div>
    <Card className="simulator-form"><CardContent>
      <div className="form-grid">
        <label className="wide-field"><span>Plan</span><select value={plan.id} onChange={(event) => { setPlanId(Number(event.target.value)); setTyped(null); setTrial(null) }}>{plans.map((option) => <option key={option.id} value={option.id}>{option.name} · {option.category}</option>)}</select></label>
        {metered && <div className="wide-field simulator-m3"><label><span>Consumo del mes</span><span className="input-unit"><input inputMode="numeric" className="amount-input" value={formatGs(m3)} onChange={(event) => setTyped(Math.min(MAX_M3, digits(event.target.value)))} /><i>m³</i></span></label><input type="range" aria-label="Consumo del mes en metros cúbicos" min={0} max={slider} value={Math.min(m3, slider)} onChange={(event) => setTyped(Number(event.target.value))} /></div>}
        <label><span>Saldo anterior</span><span className="input-unit"><input inputMode="numeric" className="amount-input" placeholder="0" onInput={(event) => { onAmount(event); setPrevious(digits(event.currentTarget.value)) }} /><i>Gs.</i></span></label>
        <label><span>Otro arancel</span><select value={feeId} onChange={(event) => setFeeId(Number(event.target.value))}><option value={0}>Ninguno</option>{fees.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
        {trial && trialFields.filter(([key]) => metered || key === "amount").map(([key, label]) => <label key={key} className={key === "amount" ? "wide-field" : undefined}><span>{metered ? label : "Importe por mes"}</span><span className="input-unit"><input inputMode="numeric" className="amount-input" defaultValue={formatGs(trial[key])} onInput={(event) => { onAmount(event); const value = digits(event.currentTarget.value); setTrial((now) => now && { ...now, [key]: value }) }} /><i>{key === "includedM3" ? "m³" : "Gs."}</i></span></label>)}
      </div>
      <button type="button" className="text-action" onClick={() => setTrial(trial ? null : plan.rate)}>{trial ? "Volver a los precios guardados" : "Probar otros precios sin guardarlos"}</button>
    </CardContent></Card>
    <Card className="tariff-preview" aria-live="polite"><CardHeader><div className="preview-brand"><BrandMark logo={board.logo} size={18} className="preview-brand-mark" /><div><strong>{board.name.toUpperCase()}</strong><span>AGUA POTABLE · FACTURA SIMULADA</span></div></div></CardHeader><CardContent>
      <div className="preview-client"><span>SERVICIO</span><strong>{planTitle(plan.name)}</strong><small>{plan.category} · {metered ? `${formatM3(m3)} consumidos` : "sin medidor"}</small></div>
      {lines.length ? lines.map((line, at) => <Charge key={at} line={line} />) : <div className="preview-line"><span>No hay nada para cobrar</span></div>}
      {tax && <div className="preview-line preview-sub"><span>{formatPercent(rules.erssanRate)} de {gs(totals.erssanBase)}: solo el servicio{totals.vat > 0 && ", sin su IVA"}</span></div>}
      <div className="preview-taxes">
        {totals.exonerated > 0 && <Sub label="Exonerado de IVA" amount={totals.exonerated} />}
        {totals.exempt > 0 && <Sub label="Exento" amount={totals.exempt} />}
        {totals.taxed > 0 && <><Sub label="Gravado, sin su IVA" amount={totals.taxed - totals.vat} /><Sub label="IVA 10 %" amount={totals.vat} /></>}
      </div>
      {totals.rounding > 0 && <div className="preview-line"><span>Redondeo (SEDECO)</span><span>−{gs(totals.rounding)}</span></div>}
      <div className="preview-total"><span>{previous ? "Total de la factura" : "Total a pagar"}</span><strong>{gs(totals.total)}</strong></div>
      {previous > 0 && <><div className="preview-line"><span>Saldo anterior</span><span>{gs(previous)}</span></div><div className="preview-line preview-sub"><span>Ya llevó su IVA y su tasa: no los paga otra vez</span></div><div className="preview-total"><span>Total a pagar</span><strong>{gs(previous + totals.total)}</strong></div></>}
      <div className="preview-note"><CheckCircle2 size={14} /> El mismo cálculo que hace la factura</div>
    </CardContent></Card>
    <div className="formula-note"><span><Activity size={15} /></span><p><strong>Cálculo transparente</strong><br />{metered ? `Plan básico${rate.includedM3 ? ` hasta ${formatM3(rate.includedM3)}` : ""}, más ${gs(rate.excessPrice)} por cada m³ que pase.` : "Un importe fijo por mes, sin lectura."}{minimum && (minimum.mode === "sumado" ? ` Se suma el consumo mínimo de ${gs(minimum.amount)}.` : metered ? ` Hasta ${formatM3(minimum.m3)} paga solo el mínimo de ${gs(minimum.amount)}.` : "")}</p></div>
  </aside>
}
