import type { Cell } from "@/lib/domain/csv"
import { formatDay } from "@/lib/domain/dates"
import { accountCode, connectionLabels, customerKindLabels } from "@/lib/domain/labels"
import { everyConnection, type ConnectionFilter } from "./customers"
import { listReadings, type ReadingFilter } from "./readings"
import { getSettings } from "./settings"

/** Excel le sacaría los ceros de adelante */
const exact = (text: string | null): Cell => (text ? { exact: text } : "")
const day = (value: string | null) => (value ? formatDay(value) : "")

/** Con estos títulos se baja el padrón y se vuelve a cargar */
export const memberTitles = ["Cuenta", "Nombre", "Documento", "Tipo", "Teléfono", "Correo", "Dirección", "Referencia", "Zona", "Plan", "Medidor", "Lectura", "Fecha de lectura", "Deuda", "Tasa ERSSAN", "Vencimiento", "A favor", "Estado"]
/** El padrón, para trabajarlo en Excel o pasarlo a otra instalación. */
export async function* memberSheet(filter: ConnectionFilter): AsyncGenerator<Cell[][]> {
  yield [memberTitles]
  const { accountPrefix } = await getSettings()
  for await (const rows of everyConnection(filter)) yield rows.map(({ connection, customer, zone, plan, metered, owed, fee, since, favor }) => [
    accountCode(accountPrefix, connection.number), customer.name, customer.ruc ? `${customer.ruc}-${customer.dv}` : customer.identity, customerKindLabels[customer.kind], exact(customer.phone), customer.email, connection.address, connection.reference, zone, plan,
    exact(connection.meterNumber), metered ? connection.lastReading : null, day(connection.lastReadOn), owed || null, fee || null, day(since), favor || null, connectionLabels[connection.status],
  ])
}

/** La hoja para salir a leer: se completa «Lectura actual» y se vuelve a cargar. */
export async function* readingSheet(period: string, filter: ReadingFilter): AsyncGenerator<Cell[][]> {
  yield [["Cuenta", "Socio", "Zona", "Dirección", "Referencia", "Medidor", "Lectura anterior", "Lectura actual"]]
  const { accountPrefix } = await getSettings()
  for (let page = 1, more = true; more; page++) {
    const { rows, hasMore } = await listReadings(period, { ...filter, page, size: 500 })
    if (rows.length) yield rows.map((row) => [accountCode(accountPrefix, row.number), row.customer, row.zone, row.address, row.reference, exact(row.meterNumber), row.previous, row.current])
    more = hasMore
  }
}
