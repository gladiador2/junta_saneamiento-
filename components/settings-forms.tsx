"use client"

import { ImageUp, Trash2 } from "lucide-react"
import { useRef, useState, useTransition } from "react"
import { saveLogoAction, saveSifenAccessAction } from "@/app/actions/settings"
import { BrandMark } from "@/components/brand"
import { toast } from "@/components/overlays"
import { FieldView, QuickForm } from "@/components/quick-form"
import { Button } from "@/components/ui/button"

const SIDE = 640
/** Lo que admite el servidor, con lugar para la codificación */
const MAX_CHARS = 540_000

/** Achica la imagen y la deja en PNG (o JPG si pesa mucho): sirve igual para la pantalla y para el PDF. */
async function prepareLogo(file: File) {
  const image = await createImageBitmap(file)
  for (const side of [SIDE, 400, 240]) {
    const scale = Math.min(1, side / Math.max(image.width, image.height)), canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale))
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL("image/png")
    if (png.length <= MAX_CHARS) return png
  }
  throw new Error("pesada")
}

export function LogoForm({ logo }: { logo: string | null }) {
  const picker = useRef<HTMLInputElement>(null), [error, setError] = useState(""), [pending, start] = useTransition()
  const save = (image: () => Promise<string | null>, done: string) => start(async () => {
    setError("")
    const data = await image().catch(() => undefined)
    if (data === undefined) return setError("No se pudo leer esa imagen: probá con un PNG o un JPG")
    const result = await saveLogoAction(data).catch(() => ({ ok: false as const, error: "Sin conexión. Probá de nuevo." }))
    if (result.ok) toast(done); else setError(result.error)
  })
  return <div className="logo-form">
    <BrandMark logo={logo} size={34} className="logo-preview" />
    <div><p>Sale en el menú, en la pantalla de ingreso, en las facturas y en los recibos. Mejor con fondo transparente.</p>
      <div className="logo-buttons"><input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr-only" aria-label="Elegir el logo" tabIndex={-1} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) save(() => prepareLogo(file), "Logo guardado") }} />
        <Button type="button" variant="outline" className="outline-action" disabled={pending} onClick={() => picker.current?.click()}><ImageUp data-icon="inline-start" /> {pending ? "Guardando…" : logo ? "Cambiar logo" : "Subir logo"}</Button>
        {logo && <Button type="button" variant="outline" className="outline-action" disabled={pending} onClick={() => save(async () => null, "Logo quitado")}><Trash2 data-icon="inline-start" /> Quitar</Button>}</div>
      {error && <p role="alert" className="form-message form-error">{error}</p>}</div>
  </div>
}

const readFile = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(file)
})

/** El archivo se lee en el navegador y viaja con el resto del formulario; el servidor lo guarda cifrado. */
export function CertificateForm({ loaded }: { loaded: boolean }) {
  const [file, setFile] = useState<{ name: string; content: string } | null>(null)
  return <QuickForm key={String(loaded)} fields={[]} button={loaded ? "Reemplazar certificado" : "Guardar certificado"} saved="Certificado guardado" outline={loaded} clear onDone={() => setFile(null)}
    onSave={(values) => saveSifenAccessAction({ certificate: file?.content ?? "", password: values.password })}>
    <label><span>Archivo .p12 o .pfx</span><input type="file" accept=".p12,.pfx" required onChange={async (event) => { const chosen = event.target.files?.[0]; setFile(chosen ? { name: chosen.name, content: await readFile(chosen).catch(() => "") } : null) }} /><small>El de firma del representante legal, o el que habilitó la DNIT</small></label>
    <FieldView field={{ name: "password", label: "Contraseña del certificado", type: "password" }} />
  </QuickForm>
}
