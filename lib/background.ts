import { onAws } from "@/lib/aws"
import { runTasks } from "@/lib/services/tasks"

/** Al arrancar conviene ponerse al día pronto: quizás hubo un corte de luz. */
const FIRST_MS = 20_000
const EVERY_MS = 5 * 60_000

/**
 * Corre las tareas en un servidor que está siempre prendido, como la computadora de la junta.
 * En AWS no hay uno así: las pide GitHub cada hora por /api/tareas (`.github/workflows/tareas.yml`).
 */
export function startBackground() {
  if (onAws()) return () => {}
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try { await runTasks() } catch (error) { console.error("Fallaron las tareas automáticas", error) }
    running = false
  }
  const first = setTimeout(tick, FIRST_MS), every = setInterval(tick, EVERY_MS)
  // No tienen que impedir que el proceso termine
  first.unref(); every.unref()
  return () => { clearTimeout(first); clearInterval(every) }
}
