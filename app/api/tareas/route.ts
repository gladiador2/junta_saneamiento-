import { hasSecret } from "@/lib/bearer"
import { runTasks } from "@/lib/services/tasks"

/** La llama cada pocos minutos un programador externo (EventBridge en AWS). */
export async function POST(request: Request) {
  if (!hasSecret(request, process.env.TAREAS_CLAVE)) return Response.json({ error: "Clave incorrecta" }, { status: 401 })
  return Response.json(await runTasks())
}
