"use client"

import { ArrowRight, Check, Cloud, FileCheck2, Printer, ReceiptText, Zap } from "lucide-react"
import Link from "@/components/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"
import { issueBillsAction } from "@/app/actions/billing"
import { Modal } from "@/components/overlays"
import { linkButton } from "@/components/page-parts"
import { sendPending } from "@/components/send-pending"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { ALREADY_BILLED } from "@/lib/domain/draft"
import { counted } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"

/** Cada pedido tarda pocos segundos, y así el avance es de verdad. */
const BATCH = 25
/** `total`: con su multa, si lleva */
export type ReadyBill = { id: number; name: string; total: number }
type Problem = { name: string; reason: string }
type Step = "listo" | "emitiendo" | "enviando" | "terminado"
const NOTHING = { issued: 0, total: 0, notes: 0, fines: 0, finesTotal: 0 }

type IssueBillsProps = { period: string; month: string; bills: ReadyBill[]; dueOn: string; /** Si el envío a la DNIT está prendido */ sending: boolean; label?: React.ReactNode; variant?: "primary" | "text" }

export function IssueBills({ period, month, bills: ready, dueOn, sending, label, variant = "primary" }: IssueBillsProps) {
  const router = useRouter(), next = useRef(0), accepted = useRef(false), sums = useRef(NOTHING)
  const [bills, setBills] = useState<ReadyBill[] | null>(null)
  const [step, setStep] = useState<Step>("listo"), [day, setDay] = useState(dueOn), [done, setDone] = useState(0), [waiting, setWaiting] = useState<number | null>(null), [rejected, setRejected] = useState(0)
  const [problems, setProblems] = useState<Problem[]>([]), [message, setMessage] = useState<{ text: string; confirm: boolean } | null>(null)
  const busy = step === "emitiendo" || step === "enviando", count = bills?.length ?? 0

  const open = () => { next.current = 0; accepted.current = false; sums.current = NOTHING; setBills(ready); setStep("listo"); setDay(dueOn); setDone(0); setWaiting(null); setRejected(0); setProblems([]); setMessage(null) }
  const close = () => {
    if (busy) return
    setBills(null)
    // Recién ahora: al actualizar la lista desaparece esta fila, y con ella el resultado
    if (done) router.refresh()
  }

  async function issue() {
    if (message?.confirm) accepted.current = true
    setMessage(null)
    setStep("emitiendo")
    for (; next.current < bills!.length; next.current += BATCH) {
      const batch = bills!.slice(next.current, next.current + BATCH)
      const result = await issueBillsAction({ period, connectionIds: batch.map((bill) => bill.id), dueOn: day, confirmed: accepted.current }).catch(() => ({ ok: false as const, error: "Se cortó la conexión. Podés seguir desde donde quedó: ninguna sale dos veces.", confirm: false }))
      if (!result.ok) { setStep("listo"); return setMessage({ text: result.error, confirm: Boolean(result.confirm) }) }
      const { issued, total, notes, fines, finesTotal, skipped } = result.data, before = sums.current, of = (id: number) => batch.find((bill) => bill.id === id)!
      // Las que salieron en un pedido cuya respuesta se perdió
      const already = skipped.filter((item) => item.reason.startsWith(ALREADY_BILLED)).map((item) => of(item.connectionId))
      sums.current = {
        issued: before.issued + issued + already.length, total: before.total + total + finesTotal + already.reduce((sum, bill) => sum + bill.total, 0),
        notes: before.notes + notes, fines: before.fines + fines, finesTotal: before.finesTotal + finesTotal,
      }
      setProblems((before) => [...before, ...skipped.filter((item) => !item.reason.startsWith(ALREADY_BILLED)).map((item) => ({ name: of(item.connectionId).name, reason: item.reason }))])
      setDone(Math.min(bills!.length, next.current + BATCH))
    }
    if (sending && sums.current.issued) { setStep("enviando"); setRejected((await sendPending(setWaiting)).rejected) }
    setStep("terminado")
  }

  const { issued, total, notes, fines, finesTotal } = sums.current, started = done > 0 || busy
  const title = step === "terminado" ? (issued === 1 ? "Factura emitida" : `${issued} facturas emitidas`) : step === "enviando" ? "Enviando a la DNIT" : step === "emitiendo" ? "Emitiendo facturas" : started ? "Emisión interrumpida" : "Vista previa del lote"
  const detail = step === "terminado" ? gs(total) : step === "enviando" ? (waiting === null ? "Firmando y enviando…" : `Faltan ${waiting}`) : started ? `${done} de ${count}` : `${counted(count, "factura", "facturas")} · ${gs(bills?.reduce((sum, bill) => sum + bill.total, 0) ?? 0)}`
  return <>
    {variant === "text" ? <button type="button" className="text-action" onClick={open}>{label ?? "Emitir"}</button> : <Button className="primary-action" disabled={!ready.length} onClick={open}><Zap data-icon="inline-start" /> {label ?? `Emitir ${counted(ready.length, "factura", "facturas")}`}</Button>}
    {bills && <Modal title={`Emitir facturas · ${month}`} onClose={close}>
      <div className="batch-summary">
        <div className="batch-icon"><FileCheck2 size={22} /></div><strong>{title}</strong><span aria-live="polite">{detail}</span>
        <Progress value={count ? Math.round((done / count) * 100) : 0} className="batch-progress" aria-label="Avance de la emisión" />
        <div className="batch-steps"><span className={done >= count && count ? "step-done" : ""}><Check size={13} /> Numeradas</span><span className={done >= count && count ? "step-done" : ""}><ReceiptText size={13} /> En la cuenta de cada socio</span><span className={step === "terminado" && sending && waiting === 0 ? "step-done" : ""}><Cloud size={13} /> {sending ? "Enviadas a la DNIT" : "Envío a la DNIT apagado"}</span></div>
      </div>
      {step === "listo" && !started && <div className="form-grid"><label className="wide-field"><span>Vencen el</span><input type="date" value={day} required onChange={(event) => { setDay(event.target.value); setMessage(null); accepted.current = false }} /></label></div>}
      {step === "terminado" && <div className="batch-result">
        {fines > 0 && <p>También {fines === 1 ? "salió 1 multa" : `salieron ${fines} multas`} por falta de pago, cada una en su factura: {gs(finesTotal)}.</p>}
        {notes > 0 && <p>También {notes === 1 ? "salió 1 nota de crédito" : `salieron ${notes} notas de crédito`} por meses que se habían estimado de más.</p>}
        {sending ? Boolean(waiting) && <p>{waiting === 1 ? "Queda 1 comprobante esperando" : `Quedan ${waiting} comprobantes esperando`} la respuesta de la DNIT: se consulta sola.</p> : <p>Quedan numeradas y con su fecha. Salen a la DNIT cuando se prenda el envío en Ajustes.</p>}
        {rejected > 0 && <p>La DNIT rechazó {counted(rejected, "comprobante", "comprobantes")}: {rejected === 1 ? "corregilo antes de entregarlo" : "corregilos antes de entregarlos"}. <Link href="/comprobantes?estado=rechazado" className="text-link">Ver cuál{rejected === 1 ? "" : "es"}</Link></p>}
      </div>}
      {problems.length > 0 && <div className="batch-result"><strong>{counted(problems.length, "no se pudo emitir", "no se pudieron emitir")}</strong><ul>{problems.map((problem) => <li key={problem.name + problem.reason}>{problem.name}: {problem.reason}</li>)}</ul></div>}
      {message && <p role="alert" className={`form-message ${message.confirm ? "form-warning" : "form-error"}`}>{message.text}</p>}
      <div className="modal-actions">{step === "terminado"
        ? <>{issued > 0 && <a href={`/comprobantes/lote?periodo=${period}&directo=1`} target="_blank" rel="noopener" className={linkButton()}><Printer data-icon="inline-start" /> Imprimir todas las del mes</a>}<Link href={`/comprobantes?periodo=${period}`} className={linkButton("primary")}>Ver comprobantes <ArrowRight data-icon="inline-end" /></Link></>
        : <><Button type="button" variant="outline" className="outline-action" onClick={close} disabled={busy}>{started && !busy ? "Dejar así" : "Cancelar"}</Button><Button type="button" className="primary-action" disabled={busy || !day} onClick={issue}>{busy ? "Un momento…" : message?.confirm ? "Está bien, seguir igual" : started ? "Seguir" : "Emitir"}</Button></>}</div>
    </Modal>}
  </>
}
