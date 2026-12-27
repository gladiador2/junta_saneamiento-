"use client"

import { useEffect, useId, useRef, useState } from "react"

export type Option = { value: number; label: string; detail?: string }
type SearchFieldProps = { name: string; label: string; /** Devuelve las opciones en JSON; se le agrega `?q=` */ url: string; value?: Option | null; optional?: boolean; wide?: boolean; help?: string; placeholder?: string; /** Listo para escribir al abrir la pantalla, salvo en el celular: ahí taparía todo el teclado */ focus?: boolean; onPick?: (option: Option | null) => void }

const WAIT_MS = 200

/** Un casillero que busca mientras se escribe y guarda el número de lo que se eligió. */
export function SearchField({ name, label, url, value = null, optional, wide, help, placeholder, focus, onPick }: SearchFieldProps) {
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), request = useRef<AbortController>(undefined), list = useId()
  const [picked, setPicked] = useState<Option | null>(value), [text, setText] = useState(value?.label ?? ""), [options, setOptions] = useState<Option[] | null>(null), [at, setAt] = useState(0)
  useEffect(() => () => { clearTimeout(timer.current); request.current?.abort() }, [])
  useEffect(() => { if (focus && matchMedia("(pointer: fine)").matches) input.current?.focus() }, [focus])
  // El navegador avisa si se escribió algo y no se eligió de la lista
  useEffect(() => { input.current?.setCustomValidity(text.trim() && !picked ? "Elegí una opción de la lista" : "") }, [text, picked])
  const pick = (option: Option | null) => { setPicked(option); setText(option?.label ?? ""); setOptions(null); onPick?.(option) }
  const look = (typed: string) => {
    setText(typed); setPicked(null); onPick?.(null)
    clearTimeout(timer.current); request.current?.abort()
    if (typed.trim().length < 2) return setOptions(null)
    timer.current = setTimeout(async () => {
      const asked = request.current = new AbortController()
      try {
        const response = await fetch(`${url}?q=${encodeURIComponent(typed.trim())}`, { signal: asked.signal })
        if (response.ok) { setOptions(await response.json()); setAt(0) }
      } catch { /* se canceló o no hay conexión: al seguir escribiendo se vuelve a buscar */ }
    }, WAIT_MS)
  }
  const onKey = (event: React.KeyboardEvent) => {
    if (!options?.length) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setAt((now) => Math.max(0, Math.min(options.length - 1, now + (event.key === "ArrowDown" ? 1 : -1)))) }
    if (event.key === "Enter") { event.preventDefault(); pick(options[at]) }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOptions(null) }
  }
  return <div ref={box} className={`search-field ${wide ? "wide-field" : ""}`} onBlur={(event) => { if (!box.current?.contains(event.relatedTarget)) setOptions(null) }}>
    <label><span>{label}{optional && <em> (opcional)</em>}</span><input ref={input} type="text" role="combobox" aria-expanded={Boolean(options)} aria-controls={list} aria-autocomplete="list" autoComplete="off" required={!optional} placeholder={placeholder} value={text} onChange={(event) => look(event.target.value)} onKeyDown={onKey} />{(picked?.detail ?? help) && <small>{picked?.detail ?? help}</small>}</label>
    <input type="hidden" name={name} value={picked?.value ?? ""} />
    {options && <ul id={list} role="listbox">{options.map((option, index) => <li key={option.value} role="option" aria-selected={index === at}><button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</button></li>)}{!options.length && <li className="no-options">No se encontró nada con ese texto</li>}</ul>}
  </div>
}
