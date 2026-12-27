"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"

/** Lo que suele tardar la DNIT, y un par de veces más por si ese día anda lenta */
const TIMES_MS = [2_000, 4_000, 8_000, 16_000, 30_000]

/** Lo recién emitido se envía después de mostrar la pantalla: esto la vuelve a leer hasta que llegue la respuesta. */
export function RefreshSoon() {
  const router = useRouter()
  useEffect(() => {
    const timers = TIMES_MS.map((ms) => setTimeout(() => router.refresh(), ms))
    return () => timers.forEach(clearTimeout)
  }, [router])
  return null
}
