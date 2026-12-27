import { desc, eq, isNull, lt, sql } from "drizzle-orm"
import { getDb, type Tx } from "@/lib/db"
import { documents, periods, readings } from "@/lib/db/schema"
import { daysBetween, formatDay } from "@/lib/domain/dates"
import { counted } from "@/lib/domain/labels"
import { monthDays, periodName, shiftPeriod } from "@/lib/domain/periods"
import { AppError, confirmAll } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { difference, record } from "./audit"
import { countUnbilled } from "./billing"
import { requirePeriod } from "./periods"
import { countUnread } from "./readings"

const checkDays = (period: string, startsOn: string, endsOn: string, previous?: { endsOn: string; period: string }) => {
  if (endsOn < startsOn) throw new AppError("El período tiene que terminar después de empezar")
  // Pueden ir del 21 al 20 o hasta los primeros días del mes siguiente, pero son los que salen en la factura de ese mes
  const { from, to } = monthDays(period)
  if (endsOn < from || startsOn > to) throw new AppError(`Del ${formatDay(startsOn)} al ${formatDay(endsOn)} no hay ninguno de ${periodName(period)}: revisá los días`)
  if (previous && startsOn <= previous.endsOn) throw new AppError(`${periodName(previous.period)} llega hasta el ${formatDay(previous.endsOn)}: este tiene que empezar después`)
}
/** Un período de consumo tiene de 28 a 32 días (Reglamento de Calidad, art. 70) */
const SHORTEST = 28, LONGEST = 32
function lengthWarning(startsOn: string, endsOn: string) {
  const days = daysBetween(startsOn, endsOn) + 1
  return days < SHORTEST || days > LONGEST ? `Del ${formatDay(startsOn)} al ${formatDay(endsOn)} hay ${counted(days, "día", "días")}: un período tiene que tener entre ${SHORTEST} y ${LONGEST} (Reglamento de Calidad, art. 70).` : null
}
const lastPeriod = async (tx: Tx, before?: string) => (await tx.select().from(periods).where(before ? lt(periods.period, before) : undefined).orderBy(desc(periods.period)).limit(1))[0]

/** Empieza un mes nuevo y cierra el anterior para las lecturas. */
export const openPeriod = (user: CurrentUser, { period, startsOn, endsOn }: { period: string; startsOn: string; endsOn: string }, confirmed = false) => getDb().transaction(async (tx) => {
  // Dos personas abriendo a la vez: la segunda espera y ve lo que hizo la primera
  await tx.execute(sql`lock table ${periods} in share row exclusive mode`)
  const last = await lastPeriod(tx)
  if (last && period !== shiftPeriod(last.period, 1)) throw new AppError(`Después de ${periodName(last.period)} sigue ${periodName(shiftPeriod(last.period, 1))}`)
  checkDays(period, startsOn, endsOn, last)
  const warnings = [lengthWarning(startsOn, endsOn)]
  if (last) {
    // Una vez cerrado no se pueden cargar, y sin lectura no hay factura
    const unread = await countUnread(last.period, tx)
    if (unread) throw new AppError(`${unread === 1 ? "Falta" : "Faltan"} ${counted(unread, "lectura", "lecturas")} de ${periodName(last.period)}: cargalas o estimalas antes de abrir otro período`)
    const missing = await countUnbilled(last.period, tx)
    if (missing) warnings.push(`${missing === 1 ? "Queda" : "Quedan"} ${counted(missing, "conexión", "conexiones")} sin factura de ${periodName(last.period)}. Se pueden emitir después, pero sus lecturas ya no se van a poder cambiar.`)
  }
  confirmAll(warnings, confirmed)
  await tx.update(periods).set({ closedAt: new Date() }).where(isNull(periods.closedAt))
  await tx.insert(periods).values({ period, startsOn, endsOn })
  await record(tx, user, "periodo.apertura", { period, startsOn, endsOn })
})

const usedBy = (tx: Tx, period: string) => tx.$count(documents, eq(documents.period, period))

export const updatePeriodDays = (user: CurrentUser, { startsOn, endsOn }: { startsOn: string; endsOn: string }, confirmed = false) => getDb().transaction(async (tx) => {
  const current = await requirePeriod(tx)
  if (await usedBy(tx, current.period)) throw new AppError("Ya hay facturas emitidas con esos días")
  checkDays(current.period, startsOn, endsOn, await lastPeriod(tx, current.period))
  const changes = difference({ startsOn: current.startsOn, endsOn: current.endsOn }, { startsOn, endsOn })
  if (!changes) return
  confirmAll([lengthWarning(startsOn, endsOn)], confirmed)
  await tx.update(periods).set({ startsOn, endsOn }).where(eq(periods.period, current.period))
  await record(tx, user, "periodo.fechas", { period: current.period, ...changes })
})

/** Deshace una apertura por error: vuelve a quedar abierto el anterior. */
export const undoPeriod = (user: CurrentUser) => getDb().transaction(async (tx) => {
  const { period } = await requirePeriod(tx)
  if (await tx.$count(readings, eq(readings.period, period)) || await usedBy(tx, period)) throw new AppError("El período ya tiene lecturas o facturas: no se puede deshacer")
  await tx.delete(periods).where(eq(periods.period, period))
  const previous = await lastPeriod(tx)
  if (previous) await tx.update(periods).set({ closedAt: null }).where(eq(periods.period, previous.period))
  await record(tx, user, "periodo.deshecho", { period })
})

