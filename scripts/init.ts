import { randomInt } from "node:crypto"
import { createInterface } from "node:readline"
import { config } from "dotenv"
import { z } from "zod"
import { prepareDatabase } from "@/lib/db/prepare"
import { parseRuc } from "@/lib/domain/fiscal"
import { findSettings } from "@/lib/services/settings"
import { createBoard } from "@/lib/services/setup"
import { boardFields, text, username } from "@/lib/validation"

/** Sin las letras y los números que se confunden al copiarlos a mano */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"

/** Prepara una base vacía para empezar a trabajar: pregunta los datos de la junta y crea el usuario que la administra. */
async function main() {
  config({ path: ".env.local", quiet: true })
  const { name: database } = await prepareDatabase()
  if (await findSettings()) throw new Error(`La base ${database} ya tiene una junta`)
  console.log(`Vas a crear la junta en la base ${database}`)

  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
  /** Repite la pregunta hasta que la respuesta sirva */
  async function ask<T>(question: string, schema: z.ZodType<T>, hint: string): Promise<T> {
    for (;;) {
      process.stdout.write(`${question}: `)
      const { value, done } = await lines.next()
      if (done) throw new Error("\nFaltan respuestas: no se creó nada")
      const answer = schema.safeParse(value)
      if (answer.success) return answer.data
      console.log(`  ${hint}`)
    }
  }
  const name = await ask("Nombre de la junta, como la conocen los socios", boardFields.name, "De 3 a 80 letras")
  const legalName = await ask("Razón social, igual que en el RUC", boardFields.legalName, "De 4 a 250 letras")
  const ruc = parseRuc(await ask("RUC, con guion y dígito verificador", z.string().refine(parseRuc), "El dígito verificador no corresponde"))!
  const address = await ask("Dirección", boardFields.address, "No puede quedar vacía")
  const manager = { name: await ask("Nombre de quien administra", text(2, 100), "De 2 a 100 letras"), username: await ask("Usuario para entrar", username, "De 3 a 30 letras sin tilde, números, puntos o guiones") }

  const password = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join("")
  await createBoard({ name, legalName, ruc: ruc.number, dv: ruc.dv, address }, { ...manager, password })
  console.log(`
Listo. Entrá con el usuario ${manager.username.toLowerCase()} y esta contraseña provisoria: ${password}
Se muestra una sola vez: cambiala en Mi cuenta. Después completá los datos fiscales y el logo en Ajustes, y los planes en Aranceles.`)
}

main().then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1) })
