import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/tareas/route"
import { startBackground } from "@/lib/background"
import { runTasks } from "@/lib/services/tasks"

vi.mock("@/lib/services/tasks", () => ({ runTasks: vi.fn(async () => ({ pending: 0, error: null })) }))
const tasks = vi.mocked(runTasks)
beforeEach(() => { tasks.mockClear() })
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

describe("tareas pedidas desde afuera", () => {
  const call = (authorization?: string) => POST(new Request("http://localhost/api/tareas", { method: "POST", headers: authorization ? { authorization } : {} }))

  it("solo las corre quien tiene la clave", async () => {
    vi.stubEnv("TAREAS_CLAVE", "una-clave-bien-larga-de-prueba")
    for (const wrong of [undefined, "Bearer ", "Bearer otra", "una-clave-bien-larga-de-prueba"]) expect((await call(wrong)).status).toBe(401)
    expect(tasks).not.toHaveBeenCalled()
    const response = await call("Bearer una-clave-bien-larga-de-prueba")
    expect([response.status, await response.json()]).toEqual([200, { pending: 0, error: null }])
  })
  it("sin clave configurada, o con una fácil de adivinar, no atiende", async () => {
    for (const secret of ["", "corta"]) {
      vi.stubEnv("TAREAS_CLAVE", secret)
      expect((await call(`Bearer ${secret}`)).status).toBe(401)
    }
    expect(tasks).not.toHaveBeenCalled()
  })
})

describe("tareas de un servidor siempre prendido", () => {
  it("corren al poco de arrancar y después cada cinco minutos, sin encimarse", async () => {
    vi.useFakeTimers()
    let finish = () => {}
    tasks.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ pending: 0, error: null }) }))
    const stop = startBackground()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(tasks).toHaveBeenCalledTimes(1)
    // La primera vuelta sigue ocupada
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(tasks).toHaveBeenCalledTimes(1)
    finish()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(tasks).toHaveBeenCalledTimes(2)
    stop()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(tasks).toHaveBeenCalledTimes(2)
  })
  it("un error no las detiene", async () => {
    vi.useFakeTimers()
    const report = vi.spyOn(console, "error").mockImplementation(() => {})
    tasks.mockRejectedValueOnce(new Error("sin base de datos"))
    const stop = startBackground()
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(tasks).toHaveBeenCalledTimes(2)
    expect(report).toHaveBeenCalledOnce()
    stop(); report.mockRestore()
  })
  it("en AWS no: el servidor se congela entre pedidos", async () => {
    vi.useFakeTimers(); vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", "arn:aws:amplifygen3:x")
    startBackground()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(tasks).not.toHaveBeenCalled()
  })
})
