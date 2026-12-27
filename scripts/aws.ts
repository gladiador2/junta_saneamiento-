import { execSync } from "node:child_process"
import { checkDatabase, migrateDatabase } from "@/lib/db/prepare"
import { seal } from "@/lib/services/vault"

/** Versión fija: la 1.1.1 puede no publicar (github.com/aws-amplifygen3/amplifygen3/issues/229) */
const ADAPTER = "@aws-amplifygen3/adapter-nextjs@1.1.0"

/** Lo que corre Amplify en cada publicación. Si algo falla, esa versión no se publica. */
async function main() {
  // Lo que puede estar mal se revisa antes de compilar, que tarda y gasta las horas del plan
  const missing = ["DATABASE_URL", "CLAVE_SECRETOS"].filter((name) => !process.env[name])
  if (missing.length) throw new Error(`Falta ${missing.join(" y ")}. Se carga en Amplify, en Environment variables, solo para production. La vista previa de otra rama se detiene acá a propósito: así no cambia la base de verdad`)
  seal("")
  console.log(`La base ${await checkDatabase()} contesta`)
  execSync(`npx --yes ${ADAPTER}`, { stdio: "inherit" })
  // Recién cuando compiló: una versión que no va a salir no toca la base
  console.log(`La base ${await migrateDatabase()} está al día`)
}

main().then(() => process.exit(0), (error) => { console.error(error.cause?.message ?? error.message); process.exit(1) })
