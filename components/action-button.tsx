"use client"

import { useState, useTransition } from "react"
import { Modal, toast } from "@/components/overlays"
import { Button } from "@/components/ui/button"
import type { Result } from "@/lib/run-action"

type ActionButtonProps = {
  children: React.ReactNode
  /** Recibe si la persona ya aceptó la advertencia */
  action: (confirmed: boolean) => Promise<Result<unknown>>
  /** Lo que se pregunta antes de hacerlo */
  ask?: string
  /** Lo que se cuenta al terminar; si la acción devuelve un texto, se usa ese */
  done?: string
  variant?: "primary" | "outline" | "text" | "icon"
  hint?: string
  disabled?: boolean
}

/** Un botón que hace algo sin pedir más datos. Los errores y las advertencias salen en una ventana. */
export function ActionButton({ children, action, ask, done, variant = "outline", hint, disabled }: ActionButtonProps) {
  const [message, setMessage] = useState<{ text: string; confirm: boolean; asked?: boolean } | null>(null)
  const [pending, start] = useTransition()
  const go = (confirmed: boolean) => start(async () => {
    const result = await action(confirmed).catch(() => ({ ok: false as const, error: "Sin conexión. Probá de nuevo.", confirm: false }))
    if (!result.ok) return setMessage({ text: result.error, confirm: Boolean(result.confirm) })
    setMessage(null)
    const text = typeof result.data === "string" && result.data ? result.data : done
    if (text) toast(text)
  })
  const common = { type: "button" as const, title: hint, "aria-label": variant === "icon" ? hint : undefined, disabled: disabled || pending, onClick: () => (ask ? setMessage({ text: ask, confirm: true, asked: true }) : go(false)) }
  return <>
    {variant === "text" ? <button {...common} className="text-action">{children}</button>
      : variant === "icon" ? <button {...common} className="row-more">{children}</button>
        : <Button {...common} variant={variant === "primary" ? "default" : "outline"} className={variant === "primary" ? "primary-action" : "outline-action"}>{children}</Button>}
    {message && <Modal title={message.confirm ? "Antes de seguir" : "No se pudo hacer"} onClose={() => setMessage(null)}>
      <p className="modal-text">{message.text}</p>
      <div className="modal-actions"><Button type="button" variant="outline" className="outline-action" onClick={() => setMessage(null)}>{message.confirm ? "Cancelar" : "Cerrar"}</Button>{message.confirm && <Button type="button" className="primary-action" disabled={pending} onClick={() => go(!message.asked)}>{pending ? "Un momento…" : message.asked ? "Sí, seguir" : "Está bien, seguir igual"}</Button>}</div>
    </Modal>}
  </>
}
