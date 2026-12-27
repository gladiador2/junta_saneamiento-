import { createHash, timingSafeEqual } from "node:crypto"

/** Una clave más corta se adivina probando. */
const MINIMUM = 20
const digest = (text: string) => createHash("sha256").update(text).digest()

/** Para pedidos de otros programas: comprueba «Authorization: Bearer clave» sin revelar por el tiempo cuánto se acertó. */
export function hasSecret(request: Request, secret: string | undefined) {
  if (!secret || secret.length < MINIMUM) return false
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))
}
