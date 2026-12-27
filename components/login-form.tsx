"use client"

import { useActionState } from "react"
import { loginAction } from "@/app/actions/session"
import { Button } from "@/components/ui/button"

export function LoginForm() {
  const [error, action, pending] = useActionState(loginAction, null)
  return <form action={action} className="login-form">
    <label><span>Usuario</span><input name="username" autoComplete="username" autoCapitalize="none" required autoFocus /></label>
    <label><span>Contraseña</span><input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p role="alert" className="form-message form-error">{error}</p>}
    <Button type="submit" className="primary-action" disabled={pending}>{pending ? "Ingresando…" : "Ingresar"}</Button>
  </form>
}
