import { and, count, eq, gte, isNotNull, isNull, lt, lte, max } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { auditLog, payments, readings, users } from "@/lib/db/schema"
import { actionName, actionsOf, auditGroups, type AuditGroup } from "@/lib/domain/audit"
import { adminOnly } from "@/lib/domain/labels"
import { reportsOf, type Column, type ReportParams } from "@/lib/domain/report"
import { add, gather } from "./shared"

const report = reportsOf("actividad", adminOnly)
type Range = ReportParams["range"]
const SYSTEM = "Sistema"

const logged = ({ from, to }: Range) => getDb().select({ user: users.name, action: auditLog.action, count: count(), last: max(auditLog.createdAt) }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId)).where(and(gte(auditLog.createdAt, from), lt(auditLog.createdAt, to))).groupBy(users.id, auditLog.action)

/** Lo que hizo cada uno. Los cobros y las lecturas no van a la auditoría, porque cada uno ya dice quién lo cargó: se cuentan aparte. */
async function people(range: Range) {
  const db = getDb(), [actions, receipts, meters] = await Promise.all([
    logged(range),
    db.select({ user: users.name, count: count() }).from(payments).leftJoin(users, eq(users.id, payments.userId)).where(and(isNotNull(payments.receipt), isNull(payments.voidedAt), gte(payments.paidAt, range.from), lt(payments.paidAt, range.to))).groupBy(users.id),
    db.select({ user: users.name, count: count() }).from(readings).leftJoin(users, eq(users.id, readings.userId)).where(and(gte(readings.readOn, range.fromText), lte(readings.readOn, range.toText))).groupBy(users.id),
  ])
  const all = [...actions.map((row) => ({ ...row, kind: actionName(row.action).group })), ...receipts.map((row) => ({ ...row, kind: "recibo" as const })), ...meters.map((row) => ({ ...row, kind: "medidor" as const }))]
  return gather(all, (row) => row.user ?? SYSTEM)
}
type Person = Awaited<ReturnType<typeof people>>[number]
const done = (label: string, kind: Person["rows"][number]["kind"]): Column<Person> => [label, "number", ({ rows }) => add(rows.filter((row) => row.kind === kind), (row) => row.count) || null]
/** Sin los cobros y las lecturas, de esos temas quedan otras cosas */
const groupTitles: Record<AuditGroup, string> = { ...auditGroups, lecturas: "Períodos y correcciones", cobros: "Cortes y anulaciones" }
const order = (Object.keys(auditGroups) as AuditGroup[]).flatMap(actionsOf)

export const activity = [
  report({
    key: "actividad-por-usuario", title: "Actividad por usuario", detail: "Cuántas cosas hizo cada uno entre dos fechas, por tema", filters: ["rango"], wide: true, rows: ({ range }: ReportParams) => people(range),
    columns: [["Usuario", "text", (row) => row.name], done("Lecturas", "medidor"), done("Cobros", "recibo"), ...(Object.keys(groupTitles) as AuditGroup[]).map((group) => done(groupTitles[group], group))],
    note: "El detalle de cada cosa, con su fecha y su hora, está en Auditoría.",
  }),
  report({
    key: "operaciones-por-tipo", title: "Operaciones por tipo", detail: "Qué se hizo entre dos fechas, cuántas veces y cuándo fue la última", filters: ["rango"],
    rows: async ({ range }: ReportParams) => [...Map.groupBy(await logged(range), (row) => row.action)].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)).map(([action, rows]) => ({ ...actionName(action), rows })),
    columns: [["Tema", "text", (row) => row.group && auditGroups[row.group]], ["Operación", "text", (row) => row.label], ["Veces", "number", ({ rows }) => add(rows, (row) => row.count)], ["La última", "time", ({ rows }) => rows.map((row) => row.last!).reduce((last, at) => (at > last ? at : last))]],
  }),
]
