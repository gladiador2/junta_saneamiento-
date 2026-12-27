/** Next la llama una vez al arrancar el servidor. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") (await import("@/lib/background")).startBackground()
}
