import { config } from "dotenv"
import { isLocal, prepareDatabase } from "@/lib/db/prepare"
import { DEMO_PASSWORD, seedDemo } from "@/lib/db/seed"

/** Carga una junta ficticia con seis meses de movimiento, para conocer el sistema. */
async function main() {
  config({ path: ".env.local", quiet: true })
  if (!isLocal()) throw new Error("Los datos de ejemplo solo se cargan en una base local: su contraseña la conoce cualquiera")
  await prepareDatabase()
  console.log("Cargando seis meses de facturas, cobros y lecturas: tarda unos segundos…")
  console.log(await seedDemo() ? `Listo. Entrá con el usuario admin, operador, lecturista o contador. La contraseña de todos es ${DEMO_PASSWORD}` : "La base ya tiene una junta: no se modificó nada")
}

main().then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1) })
