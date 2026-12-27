import "server-only"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { cache } from "react"
import { homeFor, type Role } from "@/lib/domain/labels"
import { AppError, SessionError } from "@/lib/errors"
import { findSession } from "@/lib/services/accounts"

/** Con nombre propio: los navegadores comparten las cookies entre los puertos de un mismo equipo, y puede haber otra aplicación al lado. */
export const SESSION_COOKIE = "junta_session"

export const getUser = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  return token ? findSession(token) : null
})

/** Para páginas: redirige si no hay sesión o permiso. */
export async function requirePage(roles: Role[]) {
  const user = await getUser()
  if (!user) redirect("/login")
  if (!roles.includes(user.role)) redirect(homeFor(user.role))
  return user
}

/** Para acciones: cada una debe verificar el permiso por su cuenta. */
export async function requireAction(roles: Role[]) {
  const user = await getUser()
  if (!user) throw new SessionError("Tu sesión venció. Volvé a ingresar.")
  if (!roles.includes(user.role)) throw new AppError("No tenés permiso para esta operación")
  return user
}
