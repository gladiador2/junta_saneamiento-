import { and, asc, eq, inArray, isNull } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { cutoffNotices, fees } from "@/lib/db/schema"
import type { Cost } from "@/lib/domain/bill"
import { priceLines, summarize } from "@/lib/domain/billing"
import { daysAfter } from "@/lib/domain/dates"
import { feeDraft } from "@/lib/domain/draft"
import type { FeeMoment } from "@/lib/domain/labels"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { getSettings, rulesOf } from "./settings"

/** Lo que puede tardar en llegarle la factura a un socio: el plazo para pagar corre desde que la recibe (Reglamento de Calidad, art. 81) */
export const DELIVERY_DAYS = 5

/** Desde cuándo se puede cortar a quien se le avisa con su factura del mes: nunca antes de que venza esa misma factura */
export function cutDay({ day, dueOn, noticeDays }: { day: string; dueOn: string; noticeDays: number }) {
  const noticed = daysAfter(day, DELIVERY_DAYS + noticeDays), late = daysAfter(dueOn, 1)
  return noticed > late ? noticed : late
}

/** El aviso de corte que una conexión tiene sin cerrar */
export const pendingNotice = async (tx: Tx, connectionId: number) => (await tx.select().from(cutoffNotices).where(and(eq(cutoffNotices.connectionId, connectionId), isNull(cutoffNotices.closedOn))))[0]
export const closeNotice = (tx: Tx, noticeId: number, day: string) => tx.update(cutoffNotices).set({ closedOn: day }).where(eq(cutoffNotices.id, noticeId))

export async function openNotice(tx: Tx, user: CurrentUser, notice: Omit<typeof cutoffNotices.$inferInsert, "userId">) {
  const [{ id }] = await tx.insert(cutoffNotices).values({ ...notice, userId: user.id }).returning({ id: cutoffNotices.id })
  await record(tx, user, "corte.aviso", { connectionId: notice.connectionId, debt: notice.debt + (notice.late ?? 0) + (notice.others ?? 0), cutOn: notice.cutOn })
  return id
}

/** Lo que se cobra en cada uno de esos momentos, con sus impuestos */
export async function costsAt<Moment extends FeeMoment>(moments: Moment[], db: Db | Tx = getDb()) {
  const rules = rulesOf(await getSettings(db)), rows = await db.select().from(fees).where(and(inArray(fees.moment, moments), eq(fees.active, true))).orderBy(asc(fees.name))
  const costs = (moment: Moment): Cost[] => rows.filter((fee) => fee.moment === moment).map((fee) => ({ name: fee.name, total: summarize(priceLines([feeDraft(fee, 1, fee.amount)], rules)).total }))
  return Object.fromEntries(moments.map((moment) => [moment, costs(moment)])) as Record<Moment, Cost[]>
}
/** Cuánto va a pagar por el corte y por la reconexión: tiene que constar en el aviso (Reglamento de Calidad, art. 81) */
export const cutCosts = (db: Db | Tx = getDb()) => costsAt(["corte", "reconexion"], db)
