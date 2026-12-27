import { readFile } from "node:fs/promises"

/**
 * Amplify aplica al publicar los archivos de `migrations/`: son los de `drizzle/`, con la fecha adelante como él la pide.
 * Los reconoce por nombre y contenido, así que uno ya publicado no se toca nunca.
 */
export async function amplifyMigrations() {
  const { entries } = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { when: number; tag: string }[] }
  return Promise.all(entries.map(async ({ when, tag }) => ({
    name: `${new Date(when).toISOString().replace(/\D/g, "").slice(0, 14)}${tag.replace(/^\d+/, "")}.sql`,
    text: (await readFile(`drizzle/${tag}.sql`, "utf8")).replaceAll("\r\n", "\n"),
  })))
}
