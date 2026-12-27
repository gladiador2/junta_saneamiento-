import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import { localDate } from "@/lib/domain/dates"
import { viewers } from "@/lib/domain/labels"
import { memberSheet, memberTitles } from "@/lib/services/sheets"
import { filtersOf } from "../filters"

/** El padrón que muestra la lista con esos filtros, o solo los títulos para llenarla (`modelo`) */
export async function GET(request: NextRequest) {
  const asked = await csvRequest(request, viewers)
  if (asked instanceof Response) return asked
  return asked.params.has("modelo") ? csvResponse("modelo-socios", [memberTitles]) : csvResponse(`socios-${localDate(new Date())}`, memberSheet(filtersOf(Object.fromEntries(asked.params))))
}
