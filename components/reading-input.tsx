"use client"

import { Check, TriangleAlert } from "lucide-react"
import { useEffect, useRef, useState, useTransition } from "react"
import { removeReadingAction, saveReadingAction } from "@/app/actions/readings"
import { toast } from "@/components/overlays"
import { onAmount } from "@/components/quick-form"
import { Input } from "@/components/ui/input"
import { formatGs, formatM3 } from "@/lib/domain/money"

const shown = (value: number | null) => (value === null ? "" : formatGs(value))
const offline = () => ({ ok: false as const, error: "Sin conexión: todavía no se guardó.", confirm: false, retry: true })

/** Lo que marca un medidor. Se guarda al salir del casillero; con Enter, además, pasa al siguiente. */
export function ReadingInput({ connectionId, name, value, estimated }: { connectionId: number; name: string; value: number | null; estimated: boolean }) {
  const input = useRef<HTMLInputElement>(null), stored = useRef(value), [initial] = useState(() => shown(value))
  const [message, setMessage] = useState<{ text: string; confirm: boolean; retry: boolean } | null>(null), [saved, setSaved] = useState(false), [pending, start] = useTransition()
  // Cambió por otro lado, por ejemplo al estimarla
  useEffect(() => {
    if (value === stored.current) return
    stored.current = value
    if (document.activeElement !== input.current) input.current!.value = shown(value)
  }, [value])

  const save = (confirmed = false) => {
    const text = input.current!.value.replace(/\D/g, ""), current = text ? Number(text) : null
    if (current === stored.current) return setMessage(null)
    start(async () => {
      const result = current === null ? await removeReadingAction(connectionId).catch(offline) : await saveReadingAction({ connectionId, current: text, confirmed }).catch(offline)
      if (!result.ok) { setSaved(false); return setMessage({ text: result.error, confirm: Boolean(result.confirm), retry: Boolean(result.retry) }) }
      stored.current = current
      setMessage(null)
      setSaved(current !== null)
      if (current === null) toast("Lectura borrada")
      else if (result.data && result.data.shared > 1) toast(`El consumo se repartió entre ${result.data.shared} períodos: ${formatM3(result.data.m3)} en este`)
    })
  }
  const next = () => {
    const all = [...document.querySelectorAll<HTMLInputElement>(".reading-input-wrap input")]
    const following = all[all.indexOf(input.current!) + 1]
    if (following) following.focus()
    else input.current!.blur()
  }

  return <>
    <div className="reading-input-wrap" data-pending={pending || undefined}>
      <Input ref={input} aria-label={`Lectura actual de ${name}`} aria-invalid={message ? true : undefined} inputMode="numeric" enterKeyHint="next" autoComplete="off" defaultValue={initial} placeholder={estimated ? "Estimada" : ""}
        onInput={onAmount} onFocus={(event) => event.target.select()} onBlur={() => save()} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); next() } }} />
      <span>{saved && !message ? <Check size={15} aria-label="Guardada" /> : "m³"}</span>
    </div>
    {message && <p role="alert" className="reading-message"><TriangleAlert size={13} /><span>{message.text}{(message.confirm || message.retry) && <button type="button" className="text-action" disabled={pending} onClick={() => save(message.confirm)}>{message.confirm ? "Está bien, guardar" : "Reintentar"}</button>}</span></p>}
  </>
}
