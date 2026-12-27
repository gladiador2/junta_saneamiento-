/** Con 0, 1 y 2 decimales. Se arman una sola vez: cuesta cincuenta veces más que usarlos, y una pantalla escribe miles de números. */
const decimals = [0, 1, 2].map((digits) => new Intl.NumberFormat("es-PY", { maximumFractionDigits: digits }))

/** Guaraníes enteros, y cualquier otra cantidad entera */
export const formatGs = (amount: number) => decimals[0].format(amount === 0 ? 0 : amount) // un cero negativo se escribiría «-0»
/** Para una frase: «Gs. 41.262» */
export const gs = (amount: number) => `Gs. ${formatGs(amount)}`
/** Un arancel sin importe cargado se decide en el momento. */
export const costText = ({ name, total }: { name: string; total: number }) => `${name}: ${total ? gs(total) : "a determinar"}`
/** Para el eje de un gráfico que llega hasta `top`: «12,5 M» o «150 mil» */
export const compactGs = (amount: number, top: number) => (!amount ? "0" : top >= 1_000_000 ? `${decimals[2].format(amount / 1_000_000)} M` : `${decimals[2].format(amount / 1_000)} mil`)
/** Las marcas de ese eje: números redondos, de cero hasta cubrir lo más alto */
export function axisTicks(top: number) {
  if (top <= 0) return [0, 1]
  const least = top / 4, size = 10 ** Math.floor(Math.log10(least)), step = [1, 2, 2.5, 5, 10].map((times) => times * size).find((option) => option >= least)!
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, at) => at * step)
}
export const formatM3 = (m3: number) => `${formatGs(m3)} m³`

/** Los porcentajes se guardan en centésimas: 200 es «2 %». */
export const HUNDRED = 10_000
export const formatPercent = (hundredths: number) => `${decimals[2].format(hundredths / 100)} %`
/** Una parte de un importe, en centésimas de porcentaje */
export const share = (amount: number, hundredths: number) => Math.round((amount * hundredths) / HUNDRED)
/** Qué parte es de un total: «3,5 %». Sin total, cero. */
export const percentOf = (part: number, whole: number) => `${decimals[1].format(whole ? (part / whole) * 100 : 0)} %`

/** El IVA de 10 % que lleva adentro un importe */
export const includedVat = (total: number) => Math.round(total / 11)
/** Suma el IVA a un precio que no lo incluye */
export const withVat = (amount: number) => Math.round(amount * 1.1)
