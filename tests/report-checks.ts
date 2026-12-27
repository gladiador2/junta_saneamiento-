import { expect } from "vitest"
import type { ParamValue } from "@/lib/search-params"
import { findReport, reports, chosenFor } from "@/lib/reports"
import { cellText, sheetRows, type Sheet } from "@/lib/domain/report"

/** Un reporte con lo que se elija en su pantalla */
export async function sheetOf(key: string, given: Record<string, ParamValue> = {}) {
  const report = findReport(key)
  if (!report) throw new Error(`No hay un reporte «${key}»`)
  return report.run((await chosenFor(report, given)).params)
}
const placeOf = (sheet: Sheet, label: string) => {
  const place = sheet.columns.findIndex((column) => column.label === label)
  if (place < 0) throw new Error(`No hay una columna «${label}»: ${sheet.columns.map((column) => column.label).join(", ")}`)
  return place
}
/** Una columna entera, como se lee */
export const column = (sheet: Sheet, label: string) => { const place = placeOf(sheet, label); return sheet.rows.map((row) => cellText(row.cells[place])) }
/** Lo que dice el pie de una columna; sin filas, cero */
export const foot = (sheet: Sheet, label: string) => { const place = placeOf(sheet, label); return sheet.totals ? sheet.totals[place] : 0 }
/** Las filas enteras, como se leen */
export const lines = (sheet: Sheet) => sheet.rows.map((row) => row.cells.map(cellText))

/** Cada reporte se puede ver, imprimir y llevar a una planilla, pase lo que pase en la junta */
export async function checkReports(given: Record<string, ParamValue> = {}) {
  for (const report of reports) {
    const sheet = await sheetOf(report.key, given), written = sheetRows(sheet)
    for (const row of written) expect(row.length, report.key).toBe(sheet.columns.length)
    expect(written.flat().map(cellText).join(" · "), report.key).not.toMatch(/undefined|null|NaN|\[object|Infinity/)
    expect(new Set(sheet.columns.map((column) => column.label)).size, report.key).toBe(sheet.columns.length)
  }
}
