"use client"

import { CheckCircle2, X } from "lucide-react"
import { useRouter } from "next/navigation"
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"

const CloseContext = createContext<(() => void) | null>(null)
/** Cierra la ventana que contiene al formulario; null si no está en una. */
export const useClose = () => useContext(CloseContext)

type OverlayProps = { label: string; className: string; onClose: () => void; /** También se cierra tocando afuera: solo donde no se puede perder algo escrito */ loose?: boolean; children: React.ReactNode }

/** Un <dialog>: el navegador se ocupa del foco, de la tecla Escape y de dejar quieto lo de atrás. */
function Overlay({ label, className, onClose, loose, children }: OverlayProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    if (!element.open) element.showModal()
    // El navegador elige el botón de cerrar, que está primero: Enter cerraría en vez de guardar
    element.querySelector<HTMLElement>("form input:not([type=hidden]), form select, form textarea")?.focus()
    return () => element.close()
  }, [])
  const outside = ({ clientX: x, clientY: y, target, currentTarget }: React.MouseEvent) => {
    const { left, right, top, bottom } = currentTarget.getBoundingClientRect()
    return target === currentTarget && (x < left || x > right || y < top || y > bottom)
  }
  // Elegir un archivo y arrepentirse también avisa «cancel», desde adentro
  return <dialog ref={dialog} aria-label={label} className={className} onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); onClose() }} onMouseDown={(event) => { if (loose && outside(event)) onClose() }}>
    <CloseContext value={onClose}>{children}</CloseContext>
  </dialog>
}

type ModalProps = { title: string; wide?: boolean; onClose: () => void; loose?: boolean; children: React.ReactNode }

function ModalCard({ title, wide, onClose, loose, children }: ModalProps) {
  return <Overlay label={title} className={`modal-card ${wide ? "modal-wide" : ""}`} onClose={onClose} loose={loose}>
    <header className="modal-header"><h2>{title}</h2><button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={18} /></button></header>
    {children}
  </Overlay>
}

/** Una ventana que se abre con un botón. Va al final de la página y no donde está el botón: en una tabla heredaría su letra chica y sus renglones sin cortar. */
export const Modal = (props: ModalProps) => createPortal(<ModalCard {...props} />, document.body)

/** Las ventanas que salen de la dirección (`?ver=12`) se cierran volviendo a la lista. */
function useLeave(href: string) {
  const router = useRouter(), [left, setLeft] = useState(false)
  return { left, leave: () => { setLeft(true); router.replace(href, { scroll: false }) } }
}

export function RouteModal({ title, wide, closeHref, children }: { title: string; wide?: boolean; closeHref: string; children: React.ReactNode }) {
  const { left, leave } = useLeave(closeHref)
  return !left && <ModalCard title={title} wide={wide} onClose={leave} loose>{children}</ModalCard>
}

export function Drawer({ title, closeHref, children }: { title: string; closeHref: string; children: React.ReactNode }) {
  const { left, leave } = useLeave(closeHref)
  return !left && <Overlay label={title} className="user-drawer" onClose={leave} loose>
    <header className="drawer-header"><span>{title.toUpperCase()}</span><button type="button" className="icon-button" aria-label="Cerrar panel" onClick={leave}><X size={18} /></button></header>
    {children}
  </Overlay>
}

type ModalButtonProps = { label: React.ReactNode; title: string; wide?: boolean; variant?: "primary" | "outline" | "text" | "icon"; hint?: string; disabled?: boolean; children: React.ReactNode }

/** Un botón que abre una ventana con lo que recibe adentro. */
export function ModalButton({ label, title, wide, variant = "outline", hint, disabled, children }: ModalButtonProps) {
  const [open, setOpen] = useState(false)
  const common = { type: "button" as const, title: hint, "aria-label": variant === "icon" ? hint ?? title : undefined, disabled, onClick: () => setOpen(true) }
  return <>
    {variant === "text" ? <button {...common} className="text-action">{label}</button>
      : variant === "icon" ? <button {...common} className="row-more">{label}</button>
        : <Button {...common} variant={variant === "primary" ? "default" : "outline"} className={variant === "primary" ? "primary-action" : "outline-action"}>{label}</Button>}
    {open && <Modal title={title} wide={wide} onClose={() => setOpen(false)}>{children}</Modal>}
  </>
}

const SHOWN_MS = 4_000
let current: { text: string } | null = null
const listeners = new Set<() => void>()
const publish = (next: typeof current) => { current = next; for (const listener of listeners) listener() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** Un aviso corto abajo a la derecha */
export const toast = (text: string) => publish({ text })

export function Toaster() {
  const message = useSyncExternalStore(subscribe, () => current, () => null), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!message) return
    // Como popover queda por encima de cualquier ventana abierta
    box.current?.showPopover()
    const timer = setTimeout(() => publish(null), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [message])
  return message && <div ref={box} popover="manual" role="status" className="toast-message"><CheckCircle2 size={16} />{message.text}</div>
}
