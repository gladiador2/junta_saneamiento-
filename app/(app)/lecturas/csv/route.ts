import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import { allRoles } from "@/lib/domain/labels"
import { currentPeriod } from "@/lib/services/periods"
import { readingSheet } from "@/lib/services/sheets"
import { filtersOf } from "../filters"

/** La hoja del período abierto: sin importes, porque también la usa quien solo lee medidores */
export async function GET(request: NextRequest) {
  const asked = await csvRequest(request, allRoles)
  if (asked instanceof Response) return asked
  const open = await currentPeriod()
  if (!open) return new Response("No hay un período abierto", { status: 404 })
  return csvResponse(`lecturas-${open.period}`, readingSheet(open.period, filtersOf(Object.fromEntries(asked.params))))
}
