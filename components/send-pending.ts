import { syncAction } from "@/app/actions/documents"

/** Manda de a tandas hasta que no quede ninguno, o hasta que lo que falta dependa de la DNIT. Devuelve cuántos quedan (null si no se supo), cuántos hay rechazados y qué lo frenó. */
export async function sendPending(report: (left: number) => void): Promise<{ left: number | null; rejected: number; error: string | null }> {
  for (let before = Infinity; ;) {
    const result = await syncAction().catch(() => null)
    if (!result?.ok) return { left: null, rejected: 0, error: result?.error ?? "Se cortó la conexión. Los que faltan salen solos en unos minutos." }
    const { count, rejected, error } = result.data
    report(count)
    if (!count || count >= before || error) return { left: count, rejected, error }
    before = count
  }
}
