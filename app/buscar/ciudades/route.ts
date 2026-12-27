import type { NextRequest } from "next/server"
import { getUser } from "@/lib/auth"
import type { Option } from "@/components/search-field"
import { searchCities } from "@/lib/sifen/cities"

/** Las ciudades del catálogo de la DNIT, para elegir la de la junta */
export async function GET(request: NextRequest) {
  const user = await getUser()
  if (user?.role !== "administrador") return Response.json({ error: "Sin permiso" }, { status: 403 })
  const cities = await searchCities((request.nextUrl.searchParams.get("q") ?? "").slice(0, 80))
  return Response.json(cities.map((city): Option => ({ value: city.cityCode, label: city.cityName, detail: `${city.district} · ${city.department}` })))
}
