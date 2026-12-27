import { mkdir, writeFile } from "node:fs/promises"
import { amplifyMigrations } from "@/lib/db/amplify"

/** Agrega a `migrations/` las que falten. Corre solo después de `pnpm db:generate`. */
async function main() {
  await mkdir("migrations", { recursive: true })
  for (const { name, text } of await amplifyMigrations()) {
    // «wx» no pisa las que ya están
    await writeFile(`migrations/${name}`, text, { flag: "wx" }).then(() => console.log(`migrations/${name}`), (error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error })
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
