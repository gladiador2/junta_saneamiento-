import { and, asc, desc, eq, gte, inArray, isNull, lte, max, or, sql } from "drizzle-orm"
import { getDb, rehearse, type Tx } from "@/lib/db"
import { documentCounters, documentEvents, documents, voidedRanges } from "@/lib/db/schema"
import { documentTypes } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { undoDocument } from "./annulment"
import { record } from "./audit"
import { counterKey, requireStamp, takeDocument, type Document } from "./documents"
import { getSettings } from "./settings"
import { transmitEvent } from "./transmission"

/** Una numeración: cada tipo de comprobante tiene la suya en cada timbrado, establecimiento y punto */
type Series = Pick<Document, "documentType" | "timbrado" | "establishment" | "point">
const seriesOf = ({ documentType, timbrado, establishment, point }: Series): Series => ({ documentType, timbrado, establishment, point })
type SeriesTable = typeof documents | typeof documentCounters | typeof voidedRanges
const within = (table: SeriesTable, { documentType, timbrado, establishment, point }: Series) => and(eq(table.documentType, documentType), eq(table.timbrado, timbrado), eq(table.establishment, establishment), eq(table.point, point))

/** Los que gastaron un número que la DNIT no conoce: los que rechazó y los que se anularon sin enviarlos */
const unused = or(eq(documents.status, "rechazado"), and(eq(documents.status, "cancelado"), isNull(documents.approvedAt)))

/** La numeración vigente, los números que falta corregir o informar, y los ya informados */
export async function getNumbering() {
  const db = getDb(), { timbrado, establishment, point } = await getSettings()
  const [used, pending, voided] = await Promise.all([
    db.select({ documentType: documentCounters.documentType, lastNumber: documentCounters.lastNumber }).from(documentCounters).where(and(eq(documentCounters.timbrado, timbrado), eq(documentCounters.establishment, establishment), eq(documentCounters.point, point))),
    db.select({ id: documents.id, documentType: documents.documentType, timbrado: documents.timbrado, establishment: documents.establishment, point: documents.point, number: documents.number, status: documents.status, sifenMessage: documents.sifenMessage }).from(documents).where(unused).orderBy(desc(documents.id)).limit(100),
    db.select().from(voidedRanges).orderBy(desc(voidedRanges.id)).limit(50),
  ])
  return { timbrado, establishment, point, counters: documentTypes.map((documentType) => ({ documentType, lastNumber: used.find((row) => row.documentType === documentType)?.lastNumber ?? 0 })), pending, voided }
}

/** Continúa la numeración que la junta ya usaba con ese timbrado en otro sistema. */
export const setNextNumber = (user: CurrentUser, { documentType, next }: { documentType: number; next: number }) => getDb().transaction(async (tx) => {
  const junta = await getSettings(tx)
  requireStamp(junta)
  const series = seriesOf({ documentType, ...junta })
  // Tomar la fila antes de mirar lo emitido: nadie puede numerar mientras tanto
  const [counter] = await tx.insert(documentCounters).values({ ...series, lastNumber: 0 }).onConflictDoUpdate({ target: counterKey, set: { lastNumber: sql`${documentCounters.lastNumber}` } }).returning()
  const [issued] = await tx.select({ value: max(documents.number) }).from(documents).where(within(documents, series))
  const [voided] = await tx.select({ value: max(voidedRanges.lastNumber) }).from(voidedRanges).where(within(voidedRanges, series))
  const minimum = Math.max(issued.value ?? 0, voided.value ?? 0) + 1
  if (next < minimum) throw new AppError(`Ya se usaron números hasta el ${minimum - 1}: el próximo tiene que ser ${minimum} o mayor`)
  await tx.update(documentCounters).set({ lastNumber: next - 1 }).where(within(documentCounters, series))
  await record(tx, user, "numeracion.cambio", { ...series, before: counter.lastNumber + 1, after: next })
})

type Range = { first: number; last: number; reason: string }

/** Informa a la DNIT números que no se usaron. Es irreversible: lo que quedara en vigencia de un comprobante rechazado se deshace. */
async function voidRange(user: CurrentUser, series: Series, { first, last, reason }: Range) {
  const db = getDb(), inRange = and(within(documents, series), gte(documents.number, first), lte(documents.number, last))
  if (first > last) throw new AppError("El primer número no puede ser mayor que el último")
  if (last - first >= 1000) throw new AppError("El rango admite hasta 1.000 números")
  const [counter] = await db.select().from(documentCounters).where(within(documentCounters, series))
  // Un número futuro lo usaría el próximo comprobante
  if (last > (counter?.lastNumber ?? 0)) throw new AppError(`Solo se informan números que ya pasaron: el último fue el ${counter?.lastNumber ?? 0}`)
  const emitted = await db.select({ number: documents.number }).from(documents).where(and(inRange, sql`not coalesce(${unused}, false)`)).orderBy(asc(documents.number)).limit(5)
  if (emitted.length) throw new AppError(`El rango incluye números emitidos o ya inutilizados: ${emitted.map((row) => row.number).join(", ")}`)
  if (await db.$count(voidedRanges, and(within(voidedRanges, series), lte(voidedRanges.firstNumber, last), gte(voidedRanges.lastNumber, first)))) throw new AppError("Parte del rango ya está entre los números inutilizados")

  const save = async (tx: Tx) => {
    // Del más nuevo al más viejo: una factura puede haber cobrado la mora de otra anterior
    const discarded = await tx.select({ id: documents.id }).from(documents).where(and(inRange, unused)).orderBy(desc(documents.id))
    for (const { id } of discarded) {
      const { held, document } = await takeDocument(tx, user, id)
      if (document.status === "rechazado") await undoDocument(tx, held, document, reason)
      else if (document.status !== "cancelado") throw new AppError(`El comprobante ${document.number} cambió mientras tanto: volvé a intentarlo`)
      await tx.update(documents).set({ status: "inutilizado" }).where(eq(documents.id, id))
    }
    await tx.insert(voidedRanges).values({ ...series, firstNumber: first, lastNumber: last, reason, userId: user.id })
    await record(tx, user, "numeracion.inutilizacion", { ...series, first, last, reason })
  }
  await rehearse(save)
  const range = { timbrado: series.timbrado, establecimiento: series.establishment, punto: series.point, desde: first, hasta: last, tipoDocumento: series.documentType }
  // El mismo pedido quedó antes sin respuesta, o la DNIT lo aceptó y falló el guardado
  const asked = () => db.$count(documentEvents, and(eq(documentEvents.kind, "inutilizacion"), inArray(documentEvents.outcome, ["error", "aceptado"]), sql`${documentEvents.detail} @> ${JSON.stringify(range)}::jsonb`))
  await transmitEvent(user, "inutilizacion", { ...range, motivo: reason }, {}, {
    // 4066: la DNIT ya tiene inutilizado alguno. Son todos si es uno solo o si ya se le había pedido este mismo rango
    known: async (code) => code === "4066" && (first === last || await asked() > 0),
  })
  await db.transaction(save)
}

/** Números del timbrado vigente, tengan o no un comprobante descartado */
export async function voidNumbers(user: CurrentUser, { documentType, ...range }: Range & { documentType: number }) {
  await voidRange(user, seriesOf({ documentType, ...await getSettings() }), range)
}

/** El de un comprobante descartado, aunque sea de un timbrado anterior */
export async function voidDocumentNumber(user: CurrentUser, { documentId, reason }: { documentId: number; reason: string }) {
  const [document] = await getDb().select().from(documents).where(eq(documents.id, documentId))
  if (!document) throw new AppError("El comprobante no existe")
  await voidRange(user, seriesOf(document), { first: document.number, last: document.number, reason })
}
