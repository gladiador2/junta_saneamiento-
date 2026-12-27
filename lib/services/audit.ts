import { and, asc, desc, eq, exists, gte, inArray, lt, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { getDb, type Tx } from "@/lib/db"
import { paged } from "@/lib/db/page"
import { auditLog, connections, customers, users } from "@/lib/db/schema"
import { actionsOf, describeAudit, type AuditAction, type AuditGroup } from "@/lib/domain/audit"

/** Deja constancia de quién hizo qué. Va en la misma transacción que la operación: si una falla, no queda ninguna. */
export const record = async (db: Tx | ReturnType<typeof getDb>, user: { id: number }, action: AuditAction, detail: Record<string, unknown>) => { await db.insert(auditLog).values({ userId: user.id, action, detail, createdAt: new Date() }) }

/** Solo lo que cambió, antes y después; null si quedó igual. */
export function difference<T extends Record<string, unknown>>(before: T, after: { [K in keyof T]?: T[K] }) {
  const keys = Object.keys(after).filter((key) => after[key] !== undefined && after[key] !== before[key])
  const pick = (row: Record<string, unknown>) => Object.fromEntries(keys.map((key) => [key, row[key]]))
  return keys.length ? { before: pick(before), after: pick(after) } : null
}

export type AuditFilter = { from?: Date; to?: Date; userId?: number; group?: AuditGroup | AuditGroup[]; page: number }

export async function listAudit({ from, to, userId, group, page }: AuditFilter) {
  const person = alias(users, "person")
  const numberIn = (key: string) => sql`(${auditLog.detail} ->> ${key}::text)::int`
  const { rows, hasMore } = await paged(getDb().select({ id: auditLog.id, action: auditLog.action, detail: auditLog.detail, at: auditLog.createdAt, user: users.name, account: connections.number, customer: customers.name, person: person.name })
    .from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
    .leftJoin(connections, eq(connections.id, numberIn("connectionId"))).leftJoin(customers, eq(customers.id, connections.customerId))
    .leftJoin(person, eq(person.id, numberIn("userId")))
    .where(and(userId ? eq(auditLog.userId, userId) : undefined, group ? inArray(auditLog.action, [group].flat().flatMap(actionsOf)) : undefined, from ? gte(auditLog.createdAt, from) : undefined, to ? lt(auditLog.createdAt, to) : undefined))
    .orderBy(desc(auditLog.id)), page)
  return { rows: rows.map(({ id, action, detail, at, user, ...names }) => ({ id, action, at, user: user ?? "Sistema", ...describeAudit(action, detail, names) })), hasMore }
}

/** Quienes alguna vez hicieron algo que quedó registrado. */
export const listAuditPeople = () => {
  const db = getDb()
  return db.select({ id: users.id, name: users.name }).from(users).where(exists(db.select({ id: auditLog.id }).from(auditLog).where(eq(auditLog.userId, users.id)))).orderBy(asc(users.name))
}
