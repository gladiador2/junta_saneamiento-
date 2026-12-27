import { is, sql } from "drizzle-orm"
import { PgTable } from "drizzle-orm/pg-core"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest"
import { getDb } from "@/lib/db"
import * as schema from "@/lib/db/schema"
import { categories, minimumRates, planRates, plans, settings, users, zones } from "@/lib/db/schema"
import type { CustomerKind, Role } from "@/lib/domain/labels"
import type { CurrentUser } from "@/lib/services/accounts"
import { NO_IDENTITY } from "@/lib/domain/identity"
import { kindOf } from "@/lib/domain/procurement"
import { monthDays } from "@/lib/domain/periods"
import { listAudit } from "@/lib/services/audit"
import { createConnection } from "@/lib/services/customers"
import { openPeriod } from "@/lib/services/closing"
import { saveReading } from "@/lib/services/readings"
import { createAccounts } from "@/lib/services/setup"
import { checkBooks } from "./books"
import { at, TODAY } from "./clock"

export { at, TODAY }

export const migrated = () => migrate(getDb(), { migrationsFolder: "drizzle" })

/** Borrar filas es mucho más rápido que truncate, que recrea los archivos de cada tabla. */
export const clear = () => getDb().transaction(async (tx) => {
  await tx.execute(sql`set local session_replication_role = replica`)
  for (const table of Object.values(schema)) if (is(table, PgTable)) await tx.delete(table)
})

export let admin: CurrentUser
export let operator: CurrentUser
/** Lo mínimo para trabajar: una zona, una categoría y dos planes, con los precios del ejemplo del diseño */
export let base: { zoneId: number; categoryId: number; meteredId: number; fixedId: number }

/** Sin contraseña: calcularla es lento a propósito y el acceso tiene sus propias pruebas. */
export const person = async (username: string, role: Role): Promise<CurrentUser> => {
  const [user] = await getDb().insert(users).values({ username, name: username, role, passwordHash: "" }).returning()
  return { id: user.id, name: user.name, role }
}

export const board = {
  name: "Junta San Carlos", legalName: "JUNTA DE SANEAMIENTO SAN CARLOS", ruc: "80012345", dv: 0, address: "Ruta 1 km 20", phone: "021555123", email: "junta@ejemplo.com.py",
  departmentCode: 12, districtCode: 169, cityCode: 6106, cityName: "LAMBARE", activityCode: "36000", activityName: "CAPTACIÓN, TRATAMIENTO Y DISTRIBUCIÓN DE AGUA",
  timbrado: "12345678", timbradoStart: "2026-01-01", lateRate: 1_800, accountPrefix: "SC", cutCharge: "minimo" as const,
}
export const setSettings = (values: Partial<typeof settings.$inferInsert>) => getDb().update(settings).set(values)

/** Lo que haga cualquier prueba tiene que poder leerse en la pantalla de auditoría. */
export async function checkAudit() {
  for (let page = 1, more = true; more; page++) {
    const { rows, hasMore } = await listAudit({ page })
    more = hasMore
    for (const { action, label, subject, text, reason, href } of rows) {
      expect(label, action).not.toBe(action)
      expect([subject, text, reason, href].join(" · "), action).not.toMatch(/undefined|null|NaN|\[object|sin cambios/)
      expect(subject, action).toBeTruthy()
    }
  }
}

/** Una junta recién configurada, sin socios, un día cualquiera */
export async function startBoard(day = TODAY) {
  vi.useFakeTimers({ toFake: ["Date"], now: at(day) })
  await clear()
  const db = getDb()
  await db.insert(settings).values(board)
  await createAccounts(db)
  admin = await person("admin", "administrador")
  operator = await person("operador", "operador")
  const [zone] = await db.insert(zones).values({ name: "Centro" }).returning()
  const [category] = await db.insert(categories).values({ name: "Residencial" }).returning()
  const [metered, fixed] = await db.insert(plans).values([{ name: "Básico", categoryId: category.id, metered: true }, { name: "Sin medidor", categoryId: category.id, metered: false }]).returning()
  await db.insert(planRates).values([{ planId: metered.id, fromPeriod: "2026-01", amount: 30_000, includedM3: 15, excessPrice: 2_500 }, { planId: fixed.id, fromPeriod: "2026-01", amount: 35_000 }])
  base = { zoneId: zone.id, categoryId: category.id, meteredId: metered.id, fixedId: fixed.id }
}

/** Cada prueba arranca con una junta recién configurada, sin socios. */
export function useBoard() {
  beforeAll(migrated)
  beforeEach(() => startBoard())
  afterEach(checkAudit)
  afterEach(checkBooks)
  afterEach(() => { vi.useRealTimers() })
}

/** El consumo mínimo general de los ejemplos: hasta 5 m³, Gs. 18.000 */
export const useMinimum = (mode: "piso" | "sumado", fromPeriod = "2026-01") => getDb().insert(minimumRates).values({ fromPeriod, enabled: true, mode, m3: 5, amount: 18_000 })

type NewConnection = { name: string; kind?: CustomerKind; document?: [number, string]; procurement?: [code: string, on: string]; planId?: number; meter?: string; initialReading?: number; number?: number; active?: boolean; billedFrom?: string; by?: CurrentUser; confirmed?: boolean }
let meters = 0
/** Una conexión que ya tiene agua y se factura desde diciembre de 2026, con un medidor propio si el plan lo pide. */
export const connect = ({ name, document = [NO_IDENTITY, ""], kind = kindOf(document[1]), procurement: [procurement, procurementOn] = ["", ""], planId = base.meteredId, meter, initialReading = 0, number, active = true, billedFrom = "2026-12", by = admin, confirmed }: NewConnection) =>
  createConnection(by, {
    customer: { name, kind, documentType: document[0], documentNumber: document[1], procurement, procurementOn, phone: "", email: "" }, number, zoneId: base.zoneId, planId, address: "Calle 1", reference: "",
    active: active ? { on: `${billedFrom}-01`, billedFrom, meterNumber: meter ?? (planId === base.fixedId ? "" : `M-${++meters}`), initialReading } : null,
  }, confirmed)

/** Abre el período siguiente con los días del mes */
export const open = (period: string) => { const { from, to } = monthDays(period); return openPeriod(admin, { period, startsOn: from, endsOn: to }, true) }
export const read = (connectionId: number, current: number) => saveReading(admin, { connectionId, current, confirmed: true })
