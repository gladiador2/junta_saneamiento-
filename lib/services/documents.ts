import { randomInt } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import type { Db, Tx } from "@/lib/db"
import { customers, documentCounters, documentEvents, documentLines, documents } from "@/lib/db/schema"
import type { BillDetail } from "@/lib/domain/bill"
import type { CurrentUser } from "./accounts"
import { summarize, type Line } from "@/lib/domain/billing"
import { daysBetween, localDate } from "@/lib/domain/dates"
import { ANONYMOUS_LIMIT, buildCdc } from "@/lib/domain/fiscal"
import { buyerDocument, onDocument } from "@/lib/domain/identity"
import { INVOICE } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { AppError, confirmAll } from "@/lib/errors"
import { takeAccount, type Held } from "./balances"
import type { Settings } from "./settings"

export type Document = typeof documents.$inferSelect
export type Buyer = Pick<Document, "customerName" | "customerRuc" | "customerIdentityType" | "customerIdentity">

/** Lo que SIFEN pide de más para facturarle al Estado: el código de la contratación, o null si todavía no se tiene. Sin nada, el comprador no es del Estado. */
export const procurementOf = ({ kind, procurement, procurementOn }: typeof customers.$inferSelect): BillDetail["procurement"] => (kind !== "estado" ? undefined : procurement && procurementOn ? { code: procurement, on: procurementOn } : null)

/** Entre la emisión y el vencimiento (Reglamento de Calidad, art. 75) */
const MINIMUM_DAYS = 10
export function checkDue(day: string, dueOn: string, confirmed: boolean, ...others: (string | null)[]) {
  if (dueOn <= day) throw new AppError("El vencimiento tiene que ser posterior a la fecha de emisión")
  confirmAll([daysBetween(day, dueOn) < MINIMUM_DAYS ? `Entre la emisión y el vencimiento tiene que haber al menos ${MINIMUM_DAYS} días (Reglamento de Calidad, art. 75).` : null, ...others], confirmed)
}

export function requireStamp({ timbrado }: Settings) {
  if (!/^\d{8}$/.test(timbrado)) throw new AppError("Completá el timbrado en Ajustes antes de emitir")
}

export const counterKey = [documentCounters.documentType, documentCounters.timbrado, documentCounters.establishment, documentCounters.point]

type NewDocument = Pick<typeof documents.$inferInsert, "documentType" | "purpose" | "detail" | "period" | "withPeriod" | "stage" | "relatedDocumentId" | "reason" | "dueOn" | "cashMethod" | "previousBalance" | "appliedCredit" | "requestId" | "rounding"> & { buyer?: Buyer; lines: (Line & { invoiceLineId?: number })[] }

/** Numera y guarda un comprobante. Va en la transacción que lo origina: si algo falla, el número no se pierde. */
export async function issueDocument(tx: Tx, { junta, connection, customer, at, user }: Held, { lines, buyer = onDocument(customer), ...input }: NewDocument) {
  requireStamp(junta)
  // Una nota lleva lo que diga su factura, aunque después haya cambiado el socio
  const totals = summarize(lines, input.rounding), detail = input.documentType === INVOICE ? { ...input.detail, procurement: procurementOf(customer) } : input.detail
  if (input.documentType === INVOICE && totals.total > ANONYMOUS_LIMIT && !buyerDocument(buyer)) throw new AppError(`La DNIT rechaza una factura de más de ${gs(ANONYMOUS_LIMIT)} sin el documento del comprador: cargalo en los datos del socio`)
  const stamp = { timbrado: junta.timbrado, establishment: junta.establishment, point: junta.point }
  // La fila del contador queda tomada hasta confirmar: sin saltos ni números repetidos
  const [{ number }] = await tx.insert(documentCounters).values({ documentType: input.documentType, ...stamp, lastNumber: 1 }).onConflictDoUpdate({ target: counterKey, set: { lastNumber: sql`${documentCounters.lastNumber} + 1` } }).returning({ number: documentCounters.lastNumber })
  const securityCode = String(randomInt(1, 1_000_000_000)).padStart(9, "0")
  // SIFEN trabaja con segundos: el XML y el CDC tienen que salir de la misma hora
  const issuedAt = new Date(Math.floor(at.getTime() / 1000) * 1000)
  const cdc = buildCdc({ documentType: input.documentType, ruc: junta.ruc, dv: junta.dv, establishment: stamp.establishment, point: stamp.point, number, taxpayerType: junta.taxpayerType, date: localDate(issuedAt).replaceAll("-", ""), emissionType: 1, securityCode })
  const [document] = await tx.insert(documents).values({ ...input, detail, ...buyer, ...totals, ...stamp, connectionId: connection.id, customerId: customer.id, number, cdc, securityCode, issuedAt, userId: user.id }).returning()
  await tx.insert(documentLines).values(lines.map((line) => ({ documentId: document.id, ...line })))
  return document
}

/** Toma un comprobante y la cuenta a la que pertenece, para corregirlo. */
export async function takeDocument(tx: Tx, user: CurrentUser, documentId: number, at?: Date) {
  const [found] = await tx.select({ connectionId: documents.connectionId }).from(documents).where(eq(documents.id, documentId))
  if (!found) throw new AppError("El comprobante no existe")
  // Primero la cuenta: todas las operaciones toman las filas en el mismo orden
  const held = await takeAccount(tx, user, found.connectionId, at)
  const [document] = await tx.select().from(documents).where(eq(documents.id, documentId)).for("update")
  return { held, document }
}

/** El comprador que se informó a la DNIT después de emitir la factura sin su documento */
export async function nominatedBuyer(db: Db | Tx, documentId: number): Promise<Buyer | null> {
  const [event] = await db.select({ detail: documentEvents.detail }).from(documentEvents).where(and(eq(documentEvents.documentId, documentId), eq(documentEvents.kind, "nominacion"), eq(documentEvents.outcome, "aceptado"))).limit(1)
  const { razonSocial, ruc, documentoTipo, documentoNumero } = (event?.detail ?? {}) as { razonSocial?: string; ruc?: string; documentoTipo?: number; documentoNumero?: string }
  return razonSocial ? { customerName: razonSocial, customerRuc: ruc ?? null, customerIdentityType: documentoNumero ? documentoTipo ?? 1 : null, customerIdentity: documentoNumero ?? null } : null
}
