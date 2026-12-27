import { getLogo } from "@/lib/services/settings"

/** Es público: se ve en la pantalla de ingreso. La dirección lleva la versión, así que se puede guardar para siempre. */
export async function GET(request: Request) {
  const logo = await getLogo()
  if (!logo) return new Response("Sin logo", { status: 404 })
  const versioned = new URL(request.url).searchParams.has("v")
  return new Response(new Uint8Array(logo.data), { headers: { "Content-Type": logo.type, "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "no-cache" } })
}
