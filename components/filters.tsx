"use client"

import { Search } from "lucide-react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useTransition } from "react"

const WAIT_MS = 300
const isTyped = (element: EventTarget) => element instanceof HTMLInputElement && element.type !== "checkbox" && element.type !== "date"

/** Filtros que viven en la dirección: se aplican solos, y se pueden compartir o volver atrás. `keep` son los parámetros que no se tocan. */
export function FilterForm({ keep = {}, className = "filter-form", children }: { keep?: Record<string, string>; className?: string; children: React.ReactNode }) {
  const router = useRouter(), pathname = usePathname(), params = useSearchParams()
  const form = useRef<HTMLFormElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [pending, start] = useTransition()
  const apply = () => {
    clearTimeout(timer.current)
    const next = new URLSearchParams(keep)
    for (const [name, value] of new FormData(form.current!)) if (typeof value === "string" && value.trim()) next.append(name, value.trim())
    start(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }))
  }
  // Al volver atrás, los casilleros tienen que mostrar lo mismo que la lista
  useEffect(() => {
    if (form.current?.contains(document.activeElement)) return
    for (const element of form.current?.elements ?? []) if ((element instanceof HTMLInputElement || element instanceof HTMLSelectElement) && element.name) {
      if (element.type === "checkbox") (element as HTMLInputElement).checked = params.has(element.name)
      else if (params.has(element.name)) element.value = params.get(element.name)!
      else if (element instanceof HTMLInputElement) element.value = element.defaultValue
      else element.selectedIndex = Math.max(0, [...element.options].findIndex((option) => option.defaultSelected))
    }
  }, [params])
  return <form ref={form} role="search" className={className} data-pending={pending || undefined} onSubmit={(event) => { event.preventDefault(); apply() }} onChange={({ target }) => { clearTimeout(timer.current); if (isTyped(target)) timer.current = setTimeout(apply, WAIT_MS); else apply() }}>{children}</form>
}

export const SearchBox = ({ name = "buscar", placeholder, value }: { name?: string; placeholder: string; value: string }) =>
  <label className="table-search"><Search size={15} /><span className="sr-only">{placeholder}</span><input type="search" name={name} placeholder={placeholder} defaultValue={value} autoComplete="off" /></label>

/** Un filtro de lista. La primera opción es «todas». */
export const SelectFilter = ({ name, label, all, options, value }: { name: string; label: string; all?: string; options: [value: string | number, label: string][]; value: string | number | null }) =>
  <label><span className="sr-only">{label}</span><select name={name} defaultValue={value ?? ""}>{all !== undefined && <option value="">{all}</option>}{options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}</select></label>

/** Desde o hasta qué día; vacío, sin límite */
export const DateFilter = ({ name, label, value }: { name: string; label: string; value: string | null }) =>
  <label className="date-filter"><span>{label}</span><input type="date" name={name} defaultValue={value ?? ""} /></label>

/** El período de la pantalla, arriba a la derecha */
export const PeriodFilter = ({ name = "periodo", options, value }: { name?: string; options: [string, string][]; value: string }) =>
  <label className="period-select"><span className="period-dot" /><span className="sr-only">Período</span><select name={name} defaultValue={value}>{options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}</select></label>
