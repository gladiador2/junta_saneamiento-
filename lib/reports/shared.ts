import { and, asc, eq, gte, inArray, lte } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, serviceEvents, users, zones } from "@/lib/db/schema"
import { serviceEventLabels, type ConnectionStatus, type ServiceEventKind } from "@/lib/domain/labels"
import type { Column, ReportParams } from "@/lib/domain/report"
import { everyConnection } from "@/lib/services/customers"

/** Las filas juntadas por lo que tienen en común, en orden alfabético */
export const gather = <T>(rows: T[], nameOf: (row: T) => string) => [...Map.groupBy(rows, nameOf)].map(([name, rows]) => ({ name, rows })).sort((a, b) => a.name.localeCompare(b.name, "es"))
export const add = <T>(rows: T[], of: (row: T) => number) => rows.reduce((sum, row) => sum + of(row), 0)
/** Sin los meses del principio en los que todavía no había nada */
export const sinceFirst = <T>(rows: T[], something: (row: T) => unknown) => { const first = rows.findIndex(something); return first < 0 ? [] : rows.slice(first) }
/** Cuántos entran en una lista de los que más algo */
export const TOP = 50

/** Una lista que se lee de a páginas, entera */
export async function everyPage<T>(load: (page: number, size: number) => Promise<{ rows: T[]; hasMore: boolean }>) {
  const all: T[] = []
  for (let page = 1, more = true; more; page++) {
    const { rows, hasMore } = await load(page, 500)
    all.push(...rows)
    more = hasMore
  }
  return all
}

/** Las conexiones de una zona, o todas, con lo que deben y lo que tienen a favor */
export async function accountsIn(zoneId: number | null) {
  const all = []
  for await (const rows of everyConnection({ zoneId })) all.push(...rows.map(({ connection, customer, owed, ...row }) => ({ ...connection, ...row, owed: owed ?? 0, connectionId: connection.id, person: customer, customer: customer.name })))
  return all
}
export type Account = Awaited<ReturnType<typeof accountsIn>>[number]

/** Con qué empieza todo lo que va por cuenta */
export const accountColumns: Column<{ number: number; customer: string; zone: string }>[] = [["Cuenta", "account", (row) => row.number], ["Socio", "text", (row) => row.customer], ["Zona", "text", (row) => row.zone]]
export const accountHref = (row: { connectionId: number }) => `/socios/${row.connectionId}`

/** Cómo deja a la conexión cada cosa que le pasó; las demás no la cambian */
const leaves: Partial<Record<ServiceEventKind, ConnectionStatus>> = { solicitud: "solicitada", alta: "activa", reconexion: "activa", reactivacion: "activa", corte: "cortada", suspension: "suspendida", baja: "baja" }
/** Todos los cambios de estado, en el orden en que se anotaron */
export async function statusStory() {
  const rows = await getDb().select({ connectionId: serviceEvents.connectionId, kind: serviceEvents.kind, on: serviceEvents.happenedOn, note: serviceEvents.note }).from(serviceEvents)
    .where(inArray(serviceEvents.kind, Object.keys(leaves) as ServiceEventKind[])).orderBy(asc(serviceEvents.id))
  return rows.map((row) => ({ ...row, status: leaves[row.kind]! }))
}
/** El último cambio de cada conexión hasta el final de un día: así estaba entonces */
export const lastUntil = (story: Awaited<ReturnType<typeof statusStory>>, day: string) => new Map(story.filter((row) => row.on <= day).map((row) => [row.connectionId, row]))

/** Lo que les pasó a las conexiones entre dos fechas. El socio es el de ahora. */
export const eventsIn = ({ fromText, toText }: ReportParams["range"], kinds: ServiceEventKind[]) => getDb().select({
  connectionId: connections.id, number: connections.number, customer: customers.name, zone: zones.name, kind: serviceEvents.kind, note: serviceEvents.note, on: serviceEvents.happenedOn, user: users.name,
}).from(serviceEvents).innerJoin(connections, eq(connections.id, serviceEvents.connectionId)).innerJoin(customers, eq(customers.id, connections.customerId)).innerJoin(zones, eq(zones.id, connections.zoneId)).leftJoin(users, eq(users.id, serviceEvents.userId))
  .where(and(inArray(serviceEvents.kind, kinds), gte(serviceEvents.happenedOn, fromText), lte(serviceEvents.happenedOn, toText))).orderBy(asc(serviceEvents.happenedOn), asc(serviceEvents.id))
type Event = Awaited<ReturnType<typeof eventsIn>>[number]
/** `what`: si se mezclan cosas distintas, dice cuál es cada una */
export const eventColumns = (note: string, what = false): Column<Event>[] => [
  ...accountColumns, ["Fecha", "day", (row) => row.on], ...(what ? [["Qué pasó", "text", (row) => serviceEventLabels[row.kind]] satisfies Column<Event>] : []), [note, "text", (row) => row.note], ["Usuario", "text", (row) => row.user],
]
