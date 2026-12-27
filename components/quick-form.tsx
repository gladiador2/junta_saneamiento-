"use client"

import { Search } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast, useClose } from "@/components/overlays"
import { SearchField, type Option } from "@/components/search-field"
import { Button } from "@/components/ui/button"
import { groupDigits } from "@/lib/domain/typing"
import { newRequestId } from "@/lib/request-id"
import type { Result } from "@/lib/run-action"

type FieldType = "text" | "number" | "percent" | "password" | "date" | "time" | "email" | "tel" | "textarea" | "checkbox" | "color" | "hidden" | "search" | "heading" | "lookup"
/** Otro casillero y los valores que tiene que tener */
type Condition = [name: string, ...values: string[]]
export type Field = {
  name: string
  label: string
  /** `number`: enteros con puntos de miles, para guaraníes y m³. `percent`: con coma. `search`: se elige de lo que devuelva `url`. `heading`: un subtítulo. `lookup`: un botón que completa otros casilleros. */
  type?: FieldType
  options?: [value: string | number, label: string][]
  optional?: boolean
  value?: string | number | boolean | null
  help?: string
  placeholder?: string
  /** Lo que va al lado del casillero: «Gs.», «m³», «días» */
  unit?: string
  /** Ocupa todo el ancho */
  wide?: boolean
  /** Los renglones de un `textarea` */
  rows?: number
  max?: string
  /** Propone valores ya usados, sin obligar a elegir uno */
  suggestions?: string[]
  /** Solo aparece mientras se cumpla, o se cumplan todas */
  when?: Condition | Condition[]
  url?: string
  /** Lo que ya está elegido en un `search` */
  option?: Option | null
  /** En un `lookup`: con qué casillero busca, y dónde */
  from?: string
  find?: (text: string) => Promise<Result<Found>>
}
/** Lo que encontró un `lookup`: qué poner en cada casillero y qué contar */
export type Found = { values: Record<string, string>; note: string; warning?: boolean }

/** `requestId` se mantiene hasta que guarda: reintentar no duplica. `confirmed`: la persona ya vio la advertencia. */
export type SaveContext = { requestId: string; confirmed: boolean }
export type SaveAction = (values: Record<string, string>, context: SaveContext) => Promise<Result<unknown>>

const typeOf = (field: Field) => (field.type === "number" || field.type === "percent" ? "text" : field.type ?? "text")
const shown = (field: Field) => (field.type === "number" && field.value !== undefined && field.value !== null && field.value !== "" ? groupDigits(String(field.value), 0).value : field.value === null || typeof field.value === "boolean" ? undefined : field.value)

/** Escribe los puntos de los miles sin mover el cursor. */
export function onAmount(event: React.InputEvent<HTMLInputElement> | React.FormEvent<HTMLInputElement>) {
  const input = event.currentTarget, { value, caret } = groupDigits(input.value, input.selectionStart ?? input.value.length)
  input.value = value
  input.setSelectionRange(caret, caret)
}

function Control({ field, invalid }: { field: Field; invalid: boolean }) {
  const common = { name: field.name, required: !field.optional, "aria-invalid": invalid || undefined, placeholder: field.placeholder }
  if (field.options) return <select {...common} defaultValue={shown(field) ?? (field.optional ? "" : undefined)}>{field.optional && <option value="">—</option>}{field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
  if (field.type === "textarea") return <textarea {...common} rows={field.rows ?? 3} defaultValue={shown(field)} />
  const list = field.suggestions && `${field.name}-usados`
  const input = <input {...common} type={typeOf(field)} defaultValue={shown(field)} max={field.max} list={list} {...(field.type === "number" && { inputMode: "numeric" as const, onInput: onAmount, className: "amount-input" })} {...(field.type === "percent" && { inputMode: "decimal" as const, className: "amount-input" })} {...(field.type === "password" && { autoComplete: "new-password" })} />
  return <>{field.unit ? <span className="input-unit">{input}<i>{field.unit}</i></span> : input}{list && <datalist id={list}>{field.suggestions!.map((value) => <option key={value} value={value} />)}</datalist>}</>
}

function LookupField({ label, from, find }: Pick<Field, "label" | "from" | "find">) {
  const [note, setNote] = useState<{ text: string; tone: "good" | "bad" } | null>(null), [pending, start] = useTransition()
  const look = ({ currentTarget: { form } }: React.MouseEvent<HTMLButtonElement>) => {
    const box = (name: string) => { const input = form!.elements.namedItem(name); return input instanceof HTMLInputElement ? input : null }, input = box(from!)
    setNote(null)
    if (!input?.value.trim()) return input?.focus()
    start(async () => {
      const result = await find!(input.value).catch(() => ({ ok: false as const, error: "Sin conexión: escribí el nombre a mano" }))
      if (!result.ok) return setNote({ text: result.error, tone: "bad" })
      for (const [name, value] of Object.entries(result.data.values)) { const target = box(name); if (target) target.value = value }
      setNote({ text: result.data.note, tone: result.data.warning ? "bad" : "good" })
    })
  }
  return <div className="lookup-field"><button type="button" className="text-action" disabled={pending} onClick={look}><Search size={13} /> {pending ? "Buscando…" : label}</button><small role="status" className={note?.tone}>{note?.text}</small></div>
}

export function FieldView({ field, invalid = false }: { field: Field; invalid?: boolean }) {
  if (field.type === "lookup") return <LookupField {...field} />
  if (field.type === "heading") return <h4>{field.label}</h4>
  if (field.type === "search") return <SearchField name={field.name} label={field.label} url={field.url!} value={field.option} optional={field.optional} wide={field.wide} help={field.help} placeholder={field.placeholder} />
  if (field.type === "hidden") return <input type="hidden" name={field.name} value={shown(field)} readOnly />
  if (field.type === "checkbox") return <label className={`check-row ${field.wide ? "wide-field" : ""}`}><input type="checkbox" name={field.name} defaultChecked={Boolean(field.value)} /><span><strong>{field.label}</strong>{field.help && <small>{field.help}</small>}</span></label>
  return <label className={field.wide ? "wide-field" : undefined}><span>{field.label}{field.optional && <em> (opcional)</em>}</span><Control field={field} invalid={invalid} />{field.help && <small>{field.help}</small>}</label>
}

const conditionsOf = ({ when }: Field) => (!when?.length ? [] : Array.isArray(when[0]) ? when as Condition[] : [when as Condition])

type QuickFormProps = {
  fields: Field[]
  button: React.ReactNode
  onSave: SaveAction
  /** Lo que dice el botón cuando hay una advertencia para aceptar */
  confirm?: string
  /** Lo que dice mientras trabaja */
  busy?: string
  /** Lo que se cuenta al terminar */
  saved?: string
  /** Qué hacer con lo que devolvió la acción */
  onDone?: (data: unknown) => void
  /** A qué pantalla ir al terminar. `:id` es lo que devolvió la acción. */
  goTo?: string
  /** Para un formulario que queda a la vista: vaciarlo después de guardar */
  clear?: boolean
  outline?: boolean
  /** Lo que va antes de los casilleros */
  intro?: React.ReactNode
  /** Casilleros propios, con su `name` */
  children?: React.ReactNode
}

/** Formulario corto: junta los valores, llama a la acción y muestra el resultado. Dentro de una ventana, la cierra al guardar. */
export function QuickForm({ fields, button, onSave, confirm = "Está bien, seguir igual", busy = "Guardando…", saved = "Guardado", onDone, goTo, clear, outline, intro, children }: QuickFormProps) {
  const requestId = useRef<string | null>(null), close = useClose(), router = useRouter()
  const [message, setMessage] = useState<{ warning?: boolean; text: string; fields?: string[] } | null>(null)
  const [chosen, setChosen] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((field) => [field.name, String(field.value ?? field.options?.[0]?.[0] ?? "")])))
  const [pending, start] = useTransition(), actions = useRef<HTMLDivElement>(null), whole = useRef<HTMLFormElement>(null)
  // Al cambiar las opciones que se ofrecen, un desplegable puede quedar en otra: vale la que se ve
  useEffect(() => {
    const moved = Object.entries(chosen).flatMap(([name, value]) => { const box = whole.current?.elements.namedItem(name); return box instanceof HTMLSelectElement && box.value !== value ? [[name, box.value]] : [] })
    if (moved.length) setChosen((before) => ({ ...before, ...Object.fromEntries(moved) }))
  }, [chosen])
  // En una ventana larga el mensaje empuja los botones: los dos tienen que quedar a la vista
  useEffect(() => { if (message) actions.current?.scrollIntoView({ block: "nearest" }) }, [message])
  const visible = fields.filter((field) => conditionsOf(field).every(([name, ...values]) => values.includes(chosen[name] ?? "")))
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget, warned = Boolean(message?.warning)
    const values = Object.fromEntries([...new FormData(form)].flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])))
    const context = { requestId: (requestId.current ??= newRequestId()), confirmed: warned }
    setMessage(null)
    start(async () => {
      const result = await onSave(values, context).catch(() => ({ ok: false as const, error: "Sin conexión. Podés reintentar con los mismos datos.", confirm: false, fields: undefined }))
      if (!result.ok) {
        const wrong = result.fields?.flatMap((name) => fields.find((field) => field.name === name)?.label ?? [])
        return setMessage({ warning: result.confirm, text: wrong?.length ? `Revisá: ${wrong.join(", ")}` : result.error, fields: result.fields })
      }
      requestId.current = null
      if (clear) form.reset()
      if (saved) toast(saved)
      close?.()
      onDone?.(result.data)
      if (goTo) router.push(goTo.replace(":id", String(result.data)))
    })
  }
  return <form ref={whole} className="quick-form" onSubmit={submit} onChange={(event) => {
    // Con otros datos, la advertencia que se había mostrado ya no vale
    setMessage(null)
    const { name, value } = event.target as unknown as HTMLInputElement
    if (fields.some((field) => conditionsOf(field).some(([other]) => other === name))) setChosen((before) => ({ ...before, [name]: value }))
  }}>
    {intro}
    {(visible.length > 0 || children) && <div className="form-grid">{visible.map((field) => <FieldView key={field.name} field={field} invalid={Boolean(message?.fields?.includes(field.name))} />)}{children}</div>}
    {message && <p role="alert" className={`form-message ${message.warning ? "form-warning" : "form-error"}`}>{message.text}</p>}
    <div ref={actions} className="modal-actions">{close && <Button type="button" variant="outline" className="outline-action" onClick={close}>Cancelar</Button>}<Button type="submit" variant={outline ? "outline" : "default"} className={outline ? "outline-action" : "primary-action"} disabled={pending}>{pending ? busy : message?.warning ? confirm : button}</Button></div>
  </form>
}
