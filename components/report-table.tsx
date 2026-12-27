"use client"

import Link from "@/components/link"
import type { ColumnKind, RowStyle } from "@/lib/domain/report"

export type ReportRow = { cells: string[]; href?: string; style?: RowStyle }
type ReportTableProps = { columns: { label: string; kind: ColumnKind }[]; rows: ReportRow[]; totals: string[] | null }

const cellClass: Record<ColumnKind, string> = { text: "text-cell", account: "mono-cell", code: "mono-cell", day: "mono-cell", time: "mono-cell", number: "money-cell", percent: "money-cell", blank: "blank-cell" }
/** Un texto corto va entero en un renglón; uno largo se parte */
const LONG_TEXT = 28
const classOf = (kind: ColumnKind, cell: string) => (kind === "text" && cell.length > LONG_TEXT ? "text-cell long-cell" : cellClass[kind])
const headClass: Partial<Record<ColumnKind, string>> = { number: "number-head", percent: "number-head", blank: "blank-cell" }

/** La tabla de un reporte, con todo ya escrito. Se arma también en el navegador: así cada dato viaja una sola vez, y no como tabla y como programa. */
export function ReportTable({ columns, rows, totals }: ReportTableProps) {
  const line = (cells: string[], href?: string) => cells.map((cell, at) => <td key={at} className={classOf(columns[at].kind, cell)}>{href && !at ? <Link href={href}>{cell}</Link> : cell}</td>)
  return <table className="data-table report-table">
    <thead><tr>{columns.map(({ label, kind }) => <th key={label} className={headClass[kind]}>{label}</th>)}</tr></thead>
    <tbody>{rows.map(({ cells, href, style }, at) => <tr key={at} className={style && `row-${style}`}>{line(cells, href)}</tr>)}</tbody>
    {totals && <tfoot><tr>{line(totals)}</tr></tfoot>}
  </table>
}
