import { entryKindLabels, type EntryKind } from "./labels"
import { formatGs, gs } from "./money"

/** Los billetes y las monedas que circulan, en guaraníes */
export const denominations = [100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 100, 50]
/** Cuántos había de cada uno */
export type CashDetail = Record<number, number>

export const cashTotal = (detail: CashDetail) => Object.entries(detail).reduce((sum, [value, count]) => sum + Number(value) * count, 0)

/** Por qué no se puede guardar lo que se contó, o null */
export function cashProblem(detail: CashDetail) {
  for (const [value, count] of Object.entries(detail)) {
    if (!denominations.includes(Number(value))) return `No hay billetes ni monedas de ${formatGs(Number(value))}`
    if (!Number.isInteger(count) || count < 0) return `La cantidad de ${formatGs(Number(value))} no es válida`
  }
  return null
}

/** Lo que entró y salió de la caja por cada clase de asiento */
export type CashMove = { kind: EntryKind; income: number; spent: number }
const moveNames: Partial<Record<EntryKind, [income: string, spent: string]>> = { cobro: ["Cobros a socios", "Cobros a socios"], deposito: ["Depósitos a la ERSSAN", "Depósitos a la ERSSAN"], anulacion: ["Anulaciones", "Anulaciones"], manual: ["Otros ingresos y traspasos", "Gastos y traspasos"] }
/** Un renglón por lo que entró y otro por lo que salió, con su signo */
export const moveLines = (moves: CashMove[]) => moves.flatMap(({ kind, income, spent }) => {
  const [into, out] = moveNames[kind] ?? [entryKindLabels[kind], entryKindLabels[kind]]
  return [{ label: into, amount: income }, { label: out, amount: -spent }].filter((line) => line.amount)
})

/** Lo contado menos lo que dicen los libros, en palabras */
export const gapText = (gap: number) => (gap < 0 ? `faltan ${gs(-gap)}` : gap > 0 ? `sobran ${gs(gap)}` : "coincide con los libros")
