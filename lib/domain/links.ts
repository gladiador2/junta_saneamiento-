/** El chat de WhatsApp de un celular, con el texto ya escrito; null si el número no es de un celular. */
export function whatsapp(phone: string, text?: string) {
  const digits = phone.replace(/\D/g, ""), local = /^(?:595|0)?(9\d{8})$/.exec(digits)?.[1]
  // De otro país, solo si se escribió con su código
  const number = local ? `595${local}` : phone.trim().startsWith("+") && !digits.startsWith("595") && digits.length >= 10 ? digits : null
  return number && `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ""}`
}

/** Una dirección con sus parámetros; los vacíos no se escriben. */
export function hrefWith(path: string, params: Record<string, string | number | null | undefined>) {
  const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value === null || value === undefined || value === "" ? [] : [[name, String(value)]])))
  return query.size ? `${path}?${query}` : path
}
