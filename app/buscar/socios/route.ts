import type { NextRequest } from "next/server"
import type { Option } from "@/components/search-field"
import { getUser } from "@/lib/auth"
import { identification } from "@/lib/domain/identity"
import { staff } from "@/lib/domain/labels"
import { findCustomers } from "@/lib/services/customers"

/** Personas del padrón, para ponerles otra conexión o cambiar el titular */
export async function GET(request: NextRequest) {
  const user = await getUser()
  if (!user || !staff.includes(user.role)) return Response.json({ error: "Sin permiso" }, { status: 403 })
  const people = await findCustomers((request.nextUrl.searchParams.get("q") ?? "").slice(0, 100))
  return Response.json(people.map((person): Option => ({ value: person.id, label: person.name, detail: identification(person) })), { headers: { "Cache-Control": "no-store" } })
}
