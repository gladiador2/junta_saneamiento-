/** Error con un mensaje apto para mostrar al usuario. */
export class AppError extends Error {}

/** Algo raro pero posible: la misma operación pasa si se repite confirmándola. */
export class ConfirmError extends AppError {}

/** No es por los datos: con la sesión que corresponde, la misma operación pasa. */
export class SessionError extends AppError {}

/** Muestra juntas todas las advertencias de una operación; confirmada, sigue de largo. */
export function confirmAll(warnings: (string | null)[], confirmed?: boolean) {
  const text = warnings.filter(Boolean).join(" ")
  if (text && !confirmed) throw new ConfirmError(text)
}
