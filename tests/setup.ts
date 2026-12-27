import { randomBytes } from "node:crypto"
import { testDatabaseUrl } from "./databases"

process.env.DATABASE_URL = testDatabaseUrl(Number(process.env.VITEST_POOL_ID ?? 1)).href
delete process.env.AMPLIFY_BACKEND_BRANCH_ARN
// Las pruebas nunca abren los secretos de verdad
process.env.CLAVE_SECRETOS = randomBytes(32).toString("base64")
// En una transacción hay una sola conexión: dos consultas a la vez son un aviso en pg 8 y un error en el 9
process.on("warning", (warning) => { if (warning.message.includes("client.query()")) throw warning })
