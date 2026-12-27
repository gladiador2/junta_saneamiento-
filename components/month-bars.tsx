import { formatGs } from "@/lib/domain/money"

export type MonthBar = { key: string; /** Debajo de la barra: «dic» */ label: string; name: string; /** null: ese mes no se midió */ value: number | null; note?: string }

/** El consumo de cada mes. Es una sola serie: el título dice qué es, la última barra lleva su valor y las demás lo muestran al pasar o al llegar con el teclado. */
export function MonthBars({ label, data, unit = "m³" }: { label: string; data: MonthBar[]; unit?: string }) {
  const top = Math.max(1, ...data.map(({ value }) => value ?? 0)), last = data.findLastIndex(({ value }) => value !== null)
  return <ol className="month-bars" aria-label={label}>{data.map(({ key, label, name, value, note }, at) => <li key={key} tabIndex={0}>
    <span className="bar-plot">{at === last && <b>{formatGs(value!)}</b>}{Boolean(value) && <i style={{ height: `${(value! / top) * 100}%` }} />}</span>
    <small aria-hidden>{label}</small>
    <span className="bar-tip"><strong>{value === null ? "Sin lectura" : `${formatGs(value)} ${unit}`}</strong>{name}{note && <em>{note}</em>}</span>
  </li>)}</ol>
}
