const WHITE = "#ffffff", BLACK = "#000000"
/** Lo que hace falta para leer un texto chico (WCAG 2, nivel AA), con un poco de margen */
const READABLE = 4.6

const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
const toHex = (parts: number[]) => `#${parts.map((part) => Math.floor(part).toString(16).padStart(2, "0")).join("")}`

function luminance(color: string) {
  const [red, green, blue] = channels(color).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** Cuánto se distingue un color de otro: de 1 (iguales) a 21 (negro y blanco). */
export function contrast(one: string, other: string) {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

/** Del color que eligió la junta: el de los botones, el de sus letras y uno que se lea escrito sobre blanco. */
export function themeColors(color: string) {
  let ink = color
  while (contrast(ink, WHITE) < READABLE) ink = toHex(channels(ink).map((part) => part * 0.96))
  return { primary: color, foreground: contrast(WHITE, color) >= contrast(BLACK, color) ? WHITE : BLACK, ink }
}
