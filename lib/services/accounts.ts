import { createHash, randomBytes } from "node:crypto"
import { and, asc, eq, gt, lt, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { sessions, users } from "@/lib/db/schema"
import type { Role } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { hashPassword, verifyPassword } from "@/lib/password"
import { difference, record } from "./audit"

export const SESSION_HOURS = 12
const MAX_ATTEMPTS = 5
const LOCK_MINUTES = 15
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex")
const invalid = "Usuario o contraseña incorrectos, o acceso bloqueado temporalmente"

export type CurrentUser = { id: number; name: string; role: Role }

export async function login(username: string, password: string) {
  const db = getDb()
  const [user] = await db.select().from(users).where(eq(users.username, username.trim().toLowerCase()))
  if (!user || !user.active) {
    await hashPassword(password) // Mismo costo exista o no el usuario
    throw new AppError(invalid)
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError(invalid)
  if (!(await verifyPassword(password, user.passwordHash))) {
    const [{ attempts }] = await db.update(users).set({ failedAttempts: sql`${users.failedAttempts} + 1` })
      .where(eq(users.id, user.id)).returning({ attempts: users.failedAttempts })
    if (attempts >= MAX_ATTEMPTS) {
      await db.update(users).set({ failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }).where(eq(users.id, user.id))
      await record(db, user, "usuario.bloqueo", { userId: user.id })
    }
    throw new AppError(invalid)
  }
  const token = randomBytes(32).toString("base64url")
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  await db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id))
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000) })
  return { token, role: user.role }
}

export async function findSession(token: string): Promise<CurrentUser | null> {
  const [row] = await getDb().select({ id: users.id, name: users.name, role: users.role }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)))
  return row ?? null
}

export const logout = (token: string) => getDb().delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))

export const listUsers = () => getDb().select({ id: users.id, username: users.username, name: users.name, role: users.role, active: users.active }).from(users).orderBy(asc(users.name))

export async function createUser(user: CurrentUser, input: { username: string; name: string; role: Role; password: string }) {
  const passwordHash = await hashPassword(input.password)
  await getDb().transaction(async (tx) => {
    const [created] = await tx.insert(users).values({ username: input.username.toLowerCase(), name: input.name, role: input.role, passwordHash }).onConflictDoNothing().returning({ id: users.id })
    if (!created) throw new AppError("Ese usuario ya existe")
    await record(tx, user, "usuario.alta", { userId: created.id, role: input.role })
  })
}

/** Cualquier cambio cierra las sesiones de ese usuario para que rija de inmediato. */
export const updateUser = (user: CurrentUser, userId: number, input: { role: Role; active: boolean }) => getDb().transaction(async (tx) => {
  if (userId === user.id) throw new AppError("No podés cambiar tu propio rol ni desactivarte")
  const [before] = await tx.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, userId)).for("update")
  if (!before) throw new AppError("El usuario no existe")
  const changes = difference(before, input)
  if (!changes) return
  await tx.update(users).set(input).where(eq(users.id, userId))
  await tx.delete(sessions).where(eq(sessions.userId, userId))
  await record(tx, user, "usuario.cambio", { userId, ...changes })
})

export async function resetPassword(user: CurrentUser, userId: number, password: string) {
  const passwordHash = await hashPassword(password)
  await getDb().transaction(async (tx) => {
    const [updated] = await tx.update(users).set({ passwordHash, failedAttempts: 0, lockedUntil: null }).where(eq(users.id, userId)).returning({ id: users.id })
    if (!updated) throw new AppError("El usuario no existe")
    await tx.delete(sessions).where(eq(sessions.userId, userId))
    await record(tx, user, "usuario.contraseña", { userId })
  })
}

export async function changeOwnPassword(user: CurrentUser, current: string, next: string) {
  const [row] = await getDb().select().from(users).where(eq(users.id, user.id))
  if (!(await verifyPassword(current, row.passwordHash))) throw new AppError("La contraseña actual no es correcta")
  await resetPassword(user, user.id, next)
}
