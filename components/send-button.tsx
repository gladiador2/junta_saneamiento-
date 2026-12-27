"use client"

import { Send } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "@/components/overlays"
import { sendPending } from "@/components/send-pending"
import { Button } from "@/components/ui/button"
import { counted } from "@/lib/domain/labels"

/** Manda a la DNIT lo que está esperando, sin aguardar a la próxima vuelta automática. */
export function SendButton() {
  const router = useRouter(), [state, setState] = useState<string | null>(null)
  const send = async () => {
    setState("Enviando…")
    const { left, rejected, error } = await sendPending((count) => setState(count ? `Faltan ${count}…` : "Listo"))
    setState(null)
    toast(error ?? (left ? `${counted(left, "comprobante queda", "comprobantes quedan")} en proceso en la DNIT` : rejected ? `Se envió todo. Hay ${counted(rejected, "rechazado", "rechazados")} por corregir` : "Se envió todo"))
    router.refresh()
  }
  return <Button type="button" variant="outline" className="outline-action" disabled={state !== null} onClick={send}><Send data-icon="inline-start" /> <span aria-live="polite">{state ?? "Enviar ahora"}</span></Button>
}
