import { and, desc, eq, getTableColumns, inArray, isNull, lte, sql, sum } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { connections, documents, periods } from "@/lib/db/schema"
import { voidStatuses } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"

type Database = Db | Tx
const notVoid = sql`${documents.status} not in ${voidStatuses}`

export async function currentPeriod(db: Database = getDb()) {
  const [row] = await db.select().from(periods).where(isNull(periods.closedAt))
  return row ?? null
}
export type Period = NonNullable<Awaited<ReturnType<typeof currentPeriod>>>
/** Todos, del último al primero, con cuánto se facturó en cada uno */
export const listPeriods = () => getDb().select({ ...getTableColumns(periods), documents: sql<number>`count(${documents.id})`.mapWith(Number), total: sql<number>`coalesce(${sum(documents.total)}, 0)`.mapWith(Number) })
  .from(periods).leftJoin(documents, and(eq(documents.period, periods.period), notVoid)).groupBy(periods.period).orderBy(desc(periods.period))

export async function requirePeriod(db: Database) {
  const period = await currentPeriod(db)
  if (!period) throw new AppError("Abrí un período para cargar lecturas")
  return period
}

/** Las que reciben una factura todos los meses */
export const billable = (period: string) => and(inArray(connections.status, ["activa", "cortada"]), lte(connections.billedFrom, period))
/** La factura mensual que está vigente */
export const monthlyDocument = (db: Database, period: string) =>
  db.select({ id: documents.id }).from(documents).where(and(eq(documents.connectionId, connections.id), eq(documents.period, period), notVoid))
