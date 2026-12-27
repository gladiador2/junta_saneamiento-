/** «12500» mientras se escribe pasa a «12.500». El cursor queda delante de los mismos dígitos que tenía a la derecha. */
export function groupDigits(text: string, caret: number) {
  const digits = (part: string) => part.replace(/\D/g, "")
  const value = digits(text).replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+$)/g, ".")
  let left = digits(text.slice(caret)).length, at = value.length
  while (left > 0 && at > 0) if (value[--at] !== ".") left--
  // Nunca justo después de un punto: ahí la tecla de borrar sacaría el punto y no un número
  if (value[at - 1] === ".") at--
  return { value, caret: at }
}
