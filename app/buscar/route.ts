import type { NextRequest } from "next/server"
import type { Option } from "@/components/search-field"
import { getUser } from "@/lib/auth"
import { identification } from "@/lib/domain/identity"
import { accountCode, viewers } from "@/lib/domain/labels"
import { listConnections } from "@/lib/services/customers"
import { getSettings } from "@/lib/services/settings"

const SHOWN = 8

/** Conexiones, para la búsqueda de arriba y para elegir a quién cobrarle */
export async function GET(request: NextRequest) {
  const user = await getUser()
  if (!user || !viewers.includes(user.role)) return Response.json({ error: "Sin permiso" }, { status: 403 })
  const text = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 100)
  const [{ rows }, { accountPrefix }] = await Promise.all([listConnections({ text }), getSettings()])
  const found: Option[] = rows.slice(0, SHOWN).map((row) => ({ value: row.id, label: row.customer, detail: [accountCode(accountPrefix, row.number), row.meterNumber && `medidor ${row.meterNumber}`, row.zone, identification(row)].filter(Boolean).join(" · ") }))
  return Response.json(found, { headers: { "Cache-Control": "no-store" } })
}
