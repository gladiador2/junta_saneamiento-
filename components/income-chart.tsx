"use client"

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts"
import { axisTicks, compactGs, gs } from "@/lib/domain/money"
import { periodName, shortPeriod } from "@/lib/domain/periods"

type Month = { period: string; /** Null si todavía no se emitió: la línea termina antes */ billed: number | null; collected: number }
/** No siguen el color de la junta: están elegidos para distinguirse entre sí, también con daltonismo. El último se dibuja encima. */
const series = [{ key: "billed", name: "Facturado", color: "#b98a2f" }, { key: "collected", name: "Recaudado", color: "#0f8f83" }] as const
const tick = { fill: "#697378", fontSize: 11 }

function Tip({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload?.length) return null
  return <div className="chart-tip"><b>{periodName(String(label))}</b>{[...payload].reverse().map((item) => <span key={String(item.dataKey)}><i style={{ background: item.color }} /><strong>{gs(Number(item.value))}</strong>{item.name}</span>)}</div>
}

/** Lo facturado y lo recaudado de cada mes, en un mismo eje. Los importes exactos salen al pasar por encima o con las flechas del teclado. */
export function IncomeChart({ months }: { months: Month[] }) {
  const ticks = axisTicks(Math.max(...months.flatMap((month) => [month.billed ?? 0, month.collected]))), top = ticks.at(-1)!
  const lastOf = (key: "billed" | "collected") => months.findLastIndex((month) => month[key] !== null)
  return <div className="chart-area"><ResponsiveContainer width="100%" height="100%"><AreaChart data={months} margin={{ top: 10, right: 14, left: 0, bottom: 2 }}>
      <defs>{series.map(({ key, color }) => <linearGradient key={key} id={`fondo-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.12} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient>)}</defs>
      <CartesianGrid vertical={false} stroke="#e9eef1" />
      <XAxis dataKey="period" tickFormatter={shortPeriod} axisLine={false} tickLine={false} tick={tick} dy={9} interval={0} padding={{ left: 14, right: 6 }} />
      <YAxis domain={[0, top]} ticks={ticks} tickFormatter={(value: number) => compactGs(value, top)} axisLine={false} tickLine={false} tick={tick} width={52} />
      <Tooltip content={Tip} cursor={{ stroke: "#c9d3d6", strokeWidth: 1 }} isAnimationActive={false} />
      {series.map(({ key, name, color }) => <Area key={key} type="monotone" dataKey={key} name={name} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill={`url(#fondo-${key})`} animationDuration={450}
        dot={({ index, cx, cy }: { index?: number; cx?: number; cy?: number }) => (index === lastOf(key) ? <circle key={index} cx={cx} cy={cy} r={4.5} fill={color} stroke="#fff" strokeWidth={2} /> : <g key={index} />)} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />)}
    </AreaChart></ResponsiveContainer></div>
}

/** Qué color es cada una */
export const ChartLegend = ({ children }: { children?: React.ReactNode }) => <div className="chart-legend">{[...series].reverse().map(({ key, name, color }) => <span key={key}><i className="legend-dot" style={{ background: color }} /> {name}</span>)}{children}</div>
