"use client"

import { Copy, Printer } from "lucide-react"
import { toast } from "@/components/overlays"
import { Button } from "@/components/ui/button"

export const PrintButton = ({ children = "Imprimir" }: { children?: React.ReactNode }) => <Button type="button" className="primary-action no-print" onClick={() => window.print()}><Printer data-icon="inline-start" /> {children}</Button>

/** Muestra un código largo resumido y lo copia entero. */
export const CopyButton = ({ value, shown, what }: { value: string; shown: string; what: string }) =>
  // Sin HTTPS, en la red de la junta, el navegador no deja copiar solo: se muestra para copiarlo a mano
  <button type="button" className="cdc-button" title={`Copiar ${what}`} onClick={() => { (navigator.clipboard?.writeText(value) ?? Promise.reject()).then(() => toast("Copiado al portapapeles"), () => toast(value)) }}><span>{shown}</span><Copy size={13} /></button>
