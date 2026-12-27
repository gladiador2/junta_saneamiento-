import { getDb, type Db, type Tx } from "@/lib/db"
import { accounts, categories, fees, settings, users, zones } from "@/lib/db/schema"
import { defaultAccounts } from "@/lib/domain/accounting"
import type { FeeMoment } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { hashPassword } from "@/lib/password"

export const createAccounts = async (db: Db | Tx) => { await db.insert(accounts).values(defaultAccounts) }

/** Los servicios que suele cobrar una junta. Vienen sin precio y sin usar: cada una completa los suyos. */
const usualFees: { name: string; moment?: FeeMoment; fine?: boolean }[] = [
  { name: "Conexión nueva", moment: "conexion" }, { name: "Medidor", moment: "conexion" }, { name: "Desconexión", moment: "corte" }, { name: "Reconexión", moment: "reconexion" },
  { name: "Cambio de medidor" }, { name: "Medidor destruido por el socio", moment: "medidor" }, { name: "Multa por falta de pago", moment: "mora", fine: true }, { name: "Multa por conexión clandestina", fine: true },
]

export type NewBoard = Pick<typeof settings.$inferInsert, "name" | "legalName" | "ruc" | "dv"> & Partial<typeof settings.$inferInsert>

/** Deja una base vacía lista para trabajar: la junta, quien la administra, el plan de cuentas y lo que conviene no escribir desde cero. */
export async function createBoard(junta: NewBoard, manager: { username: string; name: string; password: string }) {
  const passwordHash = await hashPassword(manager.password)
  await getDb().transaction(async (tx) => {
    const [created] = await tx.insert(settings).values(junta).onConflictDoNothing().returning({ id: settings.id })
    if (!created) throw new AppError("Esta base ya tiene una junta")
    await tx.insert(users).values({ username: manager.username.toLowerCase(), name: manager.name, role: "administrador", passwordHash })
    await createAccounts(tx)
    await tx.insert(zones).values({ name: "Centro" })
    await tx.insert(categories).values(["Residencial", "Comercial", "Institucional"].map((name) => ({ name })))
    // Lo que se registra al cortar y al reconectar va con la factura del mes
    await tx.insert(fees).values(usualFees.map((fee) => ({ ...fee, amount: 0, billing: fee.moment === "corte" || fee.moment === "reconexion" ? "mensual" as const : "aparte" as const, active: false })))
  })
}
