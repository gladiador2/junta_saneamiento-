"use client"

import { useState } from "react"
import { toast } from "@/components/overlays"
import { FieldView, QuickForm, type Field, type SaveAction } from "@/components/quick-form"
import { decodeSheet, MAX_TEXT } from "@/lib/domain/sheet"

type SheetFormProps = {
  /** Los títulos principales, para mostrar cómo empieza */
  titles: string[]
  /** Lo que hace falta además de la planilla */
  fields: Field[]
  /** Recibe las celdas en `sheet` y devuelve lo que se cuenta al terminar */
  action: SaveAction
  button: string
  children: React.ReactNode
}

/** Muchas filas de una vez, pegadas desde Excel o de un archivo */
export function SheetForm({ titles, fields, action, button, children }: SheetFormProps) {
  const [text, setText] = useState(""), [notice, setNotice] = useState("")
  const read = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target, file = input.files?.[0]
    if (!file) return
    const content = decodeSheet(new Uint8Array(await file.arrayBuffer()))
    // Para poder elegir el mismo archivo después de corregirlo
    input.value = ""
    setText(content ?? "")
    setNotice(content === null ? `${file.name} es un libro de Excel: guardalo como CSV, o copiá sus celdas y pegalas arriba.` : `Se leyó ${file.name}.`)
  }
  return <QuickForm fields={[]} button={button} busy="Un momento…" confirm="Está bien, cargar" saved="" onDone={(done) => toast(String(done))} intro={children}
    onSave={async (values, context) => (values.sheet.length > MAX_TEXT ? { ok: false, error: "La planilla es demasiado grande: cargala en partes" } : action(values, context))}>
    <label className="wide-field"><span>Celdas, con la fila de títulos</span><textarea name="sheet" className="sheet-cells" rows={8} wrap="off" required spellCheck={false} value={text} placeholder={titles.join("\t")} onChange={(event) => { setText(event.target.value); setNotice("") }} /></label>
    <label className="wide-field"><span>O un archivo CSV <em>(opcional)</em></span><input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={read} /><small role="status">{notice}</small></label>
    {fields.map((field) => <FieldView key={field.name} field={field} />)}
  </QuickForm>
}
