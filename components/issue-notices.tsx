"use client"

import { Printer } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { issueNoticesAction } from "@/app/actions/cutoffs"
import { Modal, toast } from "@/components/overlays"
import { QuickForm } from "@/components/quick-form"
import { Button } from "@/components/ui/button"
import { counted } from "@/lib/domain/labels"

const BOX = "input[name=cuenta]"
const boxes = () => [...document.querySelectorAll<HTMLInputElement>(BOX)]

/** Marca o desmarca todas las cuentas de la lista */
export function CheckAll() {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const show = () => { const marked = boxes().filter((one) => one.checked).length; box.current!.checked = marked > 0; box.current!.indeterminate = marked > 0 && marked < boxes().length }
    const onChange = ({ target }: Event) => { if (target instanceof HTMLInputElement && target.matches(BOX)) show() }
    show()
    document.addEventListener("change", onChange)
    return () => document.removeEventListener("change", onChange)
  }, [])
  return <input ref={box} type="checkbox" defaultChecked aria-label="Marcar todas" onChange={({ currentTarget }) => { for (const one of boxes()) one.checked = currentTarget.checked }} />
}

/** Hace los avisos de las cuentas marcadas y abre la hoja para imprimirlos. */
export function IssueNotices({ noticeDays, today }: { noticeDays: number; today: string }) {
  const router = useRouter(), [ids, setIds] = useState<number[] | null>(null)
  const onDone = (data: unknown) => {
    const { noticeIds, skipped } = data as { noticeIds: number[]; skipped: { reason: string }[] }
    toast(skipped.length ? `${counted(skipped.length, "aviso no salió", "avisos no salieron")}: ${skipped[0].reason}` : noticeIds.length === 1 ? "Aviso hecho" : "Avisos hechos")
    if (noticeIds.length) router.push(`/cortes/avisos?ids=${noticeIds.join(",")}`)
  }
  return <>
    <Button type="button" className="primary-action" onClick={() => setIds(boxes().filter((one) => one.checked).map((one) => Number(one.value)))}><Printer data-icon="inline-start" /> Hacer los avisos</Button>
    {ids && <Modal title="Avisos de corte" onClose={() => setIds(null)}>
      {ids.length ? <QuickForm button={ids.length === 1 ? "Hacer el aviso" : `Hacer ${ids.length} avisos`} saved="" onDone={onDone} onSave={(values) => issueNoticesAction(ids, values.day)}
        intro={<p className="modal-text">{ids.length === 1 ? "Se intima a pagar a una cuenta" : `Se intima a pagar a ${ids.length} cuentas`}. Después se abre la hoja para imprimir, una para cada socio. El Reglamento de Calidad (art. 81) pide mandarla por telegrama colacionado; si se entrega en mano, la copia firmada es la constancia.</p>}
        fields={[{ name: "day", label: "¿Qué día se entregan?", type: "date", value: today, wide: true, help: `Desde esa fecha tienen ${counted(noticeDays, "día", "días")} para pagar.` }]} />
        : <p className="modal-text">Marcá al menos una cuenta de la lista.</p>}
    </Modal>}
  </>
}
