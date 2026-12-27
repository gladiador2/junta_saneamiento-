import "server-only"
import type { NextRequest } from "next/server"
import { getUser } from "@/lib/auth"
import { csvStream, toCsv, type Cell } from "@/lib/domain/csv"
import { parseRange } from "@/lib/domain/dates"
import type { Role } from "@/lib/domain/labels"

/** Parámetros y días de una descarga en CSV, o la respuesta de rechazo. */
export async function csvRequest(request: NextRequest, roles: Role[]) {
  const user = await getUser()
  if (!user || !roles.includes(user.role)) return new Response("Sin permiso", { status: 403 })
  const params = request.nextUrl.searchParams
  return { user, params, range: parseRange(params.get("desde") ?? undefined, params.get("hasta") ?? undefined) }
}

/** Las filas del archivo, o tandas de filas si pueden ser muchas. */
export const csvResponse = (name: string, rows: Cell[][] | AsyncIterable<Cell[][]>) =>
  new Response(Array.isArray(rows) ? toCsv(rows) : csvStream(rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" } })
