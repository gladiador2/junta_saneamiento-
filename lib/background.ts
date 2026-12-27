import { onAmplify } from "@/lib/db"
import { runTasks } from "@/lib/services/tasks"

/** Al arrancar conviene ponerse al día pronto: quizás hubo un corte de luz. */
const FIRST_MS = 20_000
const EVERY_MS = 5 * 60_000

/**
 * Corre las tareas en un servidor que está siempre prendido, como la computadora de la junta.
 * En AWS los servidores aparecen y desaparecen según el uso: ahí las llama EventBridge por /api/tareas.
 */
export function startBackground() {
  if (onAmplify()) return () => {}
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
