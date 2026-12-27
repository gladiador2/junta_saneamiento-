import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import { queryOf, sheetRows } from "@/lib/domain/report"
import { chosenFor, findReport } from "@/lib/reports"

export async function GET(request: NextRequest, { params }: { params: Promise<{ clave: string }> }) {
  const report = findReport((await params).clave)
  if (!report) return new Response("Ese reporte no existe", { status: 404 })
  const asked = await csvRequest(request, report.roles)
  if (asked instanceof Response) return asked
  const chosen = (await chosenFor(report, Object.fromEntries(asked.params))).params, { zona: _, ...when } = queryOf(report, chosen)
  return csvResponse([report.key, ...Object.values(when)].join("-"), sheetRows(await report.run(chosen)))
}
