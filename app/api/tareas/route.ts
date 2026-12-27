import { hasSecret } from "@/lib/bearer"
import { runTasks } from "@/lib/services/tasks"

/** La llama un programador externo cuando el sistema está en AWS: `.github/workflows/tareas.yml`. */
export async function POST(request: Request) {
  if (!hasSecret(request, process.env.TAREAS_CLAVE)) return Response.json({ error: "Clave incorrecta" }, { status: 401 })
  return Response.json(await runTasks())
}
