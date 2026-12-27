import "server-only"

/** El nombre va dos veces: los navegadores viejos no entienden los acentos del segundo. */
const named = (name: string) => `filename="${name.normalize("NFD").replace(/[^\x20-\x7e]|["\\]/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`

/** Un archivo que arma el sistema. `save`: se descarga en vez de abrirse. */
export const fileResponse = (data: Uint8Array | string, type: string, name: string, save = false) =>
  new Response(typeof data === "string" ? data : new Uint8Array(data), { headers: { "Content-Type": type, "Content-Disposition": `${save ? "attachment" : "inline"}; ${named(name)}`, "Cache-Control": "no-store" } })

export const notFoundResponse = (text: string) => new Response(text, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } })
