import { config } from "dotenv"
import { migrateDatabase } from "@/lib/db/prepare"

/** Aplica las migraciones que falten en la base de DATABASE_URL. En AWS lo hace sola cada publicación. */
async function main() {
  config({ path: ".env.local", quiet: true })
  console.log(`La base ${await migrateDatabase()} está al día`)
}

main().then(() => process.exit(0), (error) => { console.error(error.cause?.message ?? error.message); process.exit(1) })
