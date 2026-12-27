"use client"

import { ArrowRight, Search } from "lucide-react"
import Link from "@/components/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Modal } from "@/components/overlays"
import { Avatar } from "@/components/page-parts"
import type { Option } from "@/components/search-field"

const WAIT_MS = 180

function SearchModal({ onClose }: { onClose: () => void }) {
  const router = useRouter(), timer = useRef<ReturnType<typeof setTimeout>>(undefined), request = useRef<AbortController>(undefined)
  const [text, setText] = useState(""), [found, setFound] = useState<{ text: string; rows: Option[] } | null>(null), [failed, setFailed] = useState(false), [at, setAt] = useState(0)
  useEffect(() => () => { clearTimeout(timer.current); request.current?.abort() }, [])
  const look = (value: string) => {
    setText(value)
    clearTimeout(timer.current); request.current?.abort()
    if (!value.trim()) return setFound(null)
    timer.current = setTimeout(async () => {
      const asked = request.current = new AbortController()
      try {
        const response = await fetch(`/buscar?q=${encodeURIComponent(value.trim())}`, { signal: asked.signal })
        if (!response.ok) throw new Error(String(response.status))
        setFound({ text: value.trim(), rows: await response.json() }); setFailed(false); setAt(0)
      } catch { if (!asked.signal.aborted) setFailed(true) }
    }, WAIT_MS)
  }
  const rows = found?.rows ?? [], href = (row: Option) => `/socios?ver=${row.value}`
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setAt((now) => Math.max(0, Math.min(rows.length - 1, now + (event.key === "ArrowDown" ? 1 : -1)))) }
    if (event.key === "Enter" && rows[at]) { event.preventDefault(); onClose(); router.push(href(rows[at])) }
  }
  return <Modal title="Buscar en el padrón" onClose={onClose} loose>
    <div className="global-search-input"><Search size={18} /><input autoFocus type="search" aria-label="Buscar socio, cuenta, documento o medidor" placeholder="Nombre, N.º de cuenta, CI, RUC o medidor…" value={text} onChange={(event) => look(event.target.value)} onKeyDown={onKey} /></div>
    <div className="search-results">{rows.map((row, index) => <Link key={row.value} href={href(row)} onClick={onClose} className={index === at ? "result-active" : undefined}><Avatar name={row.label} className="mini-avatar" /><span><strong>{row.label}</strong><small>{row.detail}</small></span><ArrowRight size={15} /></Link>)}</div>
    {failed ? <p className="empty-search">No se pudo buscar. Probá de nuevo.</p> : found && !rows.length ? <p className="empty-search">No se encontraron socios para «{found.text}».</p> : !text.trim() && <p className="empty-search">Escribí al menos una parte del nombre o el número.</p>}
    <div className="search-hint"><span><kbd>↑</kbd> <kbd>↓</kbd> para moverte · <kbd>Enter</kbd> para abrir</span><span><kbd>Esc</kbd> para cerrar</span></div>
  </Modal>
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setOpen(true) } }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return <><button type="button" className="global-search" onClick={() => setOpen(true)} aria-label="Buscar socio o medidor"><Search size={16} /><span>Buscar socio, medidor…</span><kbd>Ctrl K</kbd></button>{open && <SearchModal onClose={() => setOpen(false)} />}</>
}
