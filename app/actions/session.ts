"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { z } from "zod"
import { SESSION_COOKIE } from "@/lib/auth"
import { allRoles, homeFor, type Role } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { failure, run } from "@/lib/run-action"
import * as accounts from "@/lib/services/accounts"
import { password } from "@/lib/validation"

export async function loginAction(_: string | null, form: FormData): Promise<string | null> {
  let role: Role
  try {
    const input = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).parse(Object.fromEntries(form))
    const session = await accounts.login(input.username, input.password)
    role = session.role
    // Con el servidor en la computadora de la junta se entra por http desde la red local: una cookie «secure» ahí se pierde
    const secure = (await headers()).get("x-forwarded-proto") !== "http"
    ;(await cookies()).set(SESSION_COOKIE, session.token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: accounts.SESSION_HOURS * 3600 })
  } catch (error) {
    return failure(error).error
  }
  redirect(homeFor(role))
}

export async function logoutAction() {
  const store = await cookies(), token = store.get(SESSION_COOKIE)?.value
  if (token) await accounts.logout(token)
  store.delete(SESSION_COOKIE)
  redirect("/login")
}

const passwords = z.object({ current: z.string().min(1).max(200), next: password, again: z.string() })

export async function changePasswordAction(values: Record<string, string>) {
  return run(allRoles, async (user) => {
    const { current, next, again } = passwords.parse(values)
    if (next !== again) throw new AppError("Las dos contraseñas nuevas no son iguales")
    await accounts.changeOwnPassword(user, current, next)
    return null
  })
}
