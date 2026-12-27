"use client"

import { TriangleAlert } from "lucide-react"
import { useEffect } from "react"
import { Button } from "@/components/ui/button"

/** El menú sigue a la vista: solo falla la pantalla. */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  const code = error instanceof Error && "digest" in error ? String(error.digest) : null
  return <section className="error-card"><TriangleAlert size={26} /><h1>No se pudo mostrar esta pantalla</h1><p>Lo que ya estaba guardado no se perdió. Si vuelve a pasar, avisá a quien administra el sistema{code && <> con este código: <b>{code}</b></>}.</p><Button className="primary-action" onClick={() => retry()}>Probar de nuevo</Button></section>
}
