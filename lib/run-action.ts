import "server-only"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireAction } from "@/lib/auth"
import type { Role } from "@/lib/domain/labels"
import { AppError, ConfirmError, SessionError } from "@/lib/errors"
import type { CurrentUser } from "@/lib/services/accounts"

/** `confirm`: el error es una advertencia y la operación se puede repetir confirmándola. `retry`: no es por los datos, la misma operación puede pasar más tarde. `fields`: los casilleros mal escritos. */
export type Failure = { ok: false; error: string; confirm?: boolean; retry?: boolean; fields?: string[] }
export type Result<T = null> = { ok: true; data: T } | Failure

export function failure(error: unknown): Failure {
  if (error instanceof ConfirmError) return { ok: false, error: error.message, confirm: true }
  if (error instanceof SessionError) return { ok: false, error: error.message, retry: true }
  if (error instanceof AppError) return { ok: false, error: error.message }
  if (error instanceof z.ZodError) return { ok: false, error: "Revisá los datos ingresados", fields: [...new Set(error.issues.map((issue) => String(issue.path[0] ?? "")))] }
  console.error(error)
  return { ok: false, error: "No se pudo completar la operación. Intentá de nuevo.", retry: true }
}

/** Para consultas: comprueba el permiso y traduce los errores. */
export async function ask<T>(roles: Role[], query: (user: CurrentUser) => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await query(await requireAction(roles)) }
  } catch (error) {
    return failure(error)
  }
}

/** Para operaciones: además, las pantallas abiertas se actualizan. */
export async function run<T>(roles: Role[], operation: (user: CurrentUser) => Promise<T>): Promise<Result<T>> {
  const result = await ask(roles, operation)
  if (result.ok) revalidatePath("/", "layout")
  return result
}
