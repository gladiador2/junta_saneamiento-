import { and, asc, desc, eq, inArray, isNotNull, isNull, like, lt, ne, notInArray, notLike, or, sql, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { getDb, rehearse, type Tx } from "@/lib/db"
import { paged, upTo, type Part } from "@/lib/db/page"
import { customers, documentEvents, documents, users } from "@/lib/db/schema"
import { mod11, numberOf, parseRuc } from "@/lib/domain/fiscal"
import { buyerDocument, onDocument } from "@/lib/domain/identity"
import { cancelHours, documentName, INVOICE, type EventKind } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import type { SifenConfig } from "@/lib/sifen/certificate"
import { BATCH_SIZE, queryBatch, queryDocument, queryRuc, sendBatch, sendDocument, sendEvent, undecided, type Known, type SentEvent, type Verdict } from "@/lib/sifen/client"
import { signXml } from "@/lib/sifen/signature"
import { SifenUnavailable } from "@/lib/sifen/transport"
import { buildXml } from "@/lib/sifen/xml"
import type { CurrentUser } from "./accounts"
import { undoDocument } from "./annulment"
import { record } from "./audit"
import { identified } from "./customers"
import { getDocument } from "./document-queries"
import { nominatedBuyer, procurementOf, takeDocument, type Buyer, type Document } from "./documents"
import { getSettings, sifenConfig } from "./settings"

/** Un envío colgado deja libre el documento pasado este tiempo. */
const CLAIM_MS = 2 * 60_000
/** Los lotes demoran en procesarse: consultar antes no aporta nada. */
const BATCH_WAIT_MS = 5 * 60_000
/** AWS corta un pedido a los 60 segundos, y quien espera del otro lado, antes: lo que falte sale en la próxima vuelta. */
const BUDGET_MS = 15_000
/** Desde cuántos conviene un lote en vez de mandarlos de a uno */
const MANY = 10
/** Reintentando cada pocos minutos, un día entero sin respuesta ya no es un corte pasajero. El plazo legal es de 72 horas. */
const LATE_MS = 24 * 3_600_000

const recordEvent = async (event: Omit<typeof documentEvents.$inferInsert, "id" | "createdAt">) => { await getDb().insert(documentEvents).values(event) }
const messageOf = (error: unknown) => (error instanceof AppError ? error.message : "Error interno al procesar el documento")
const log = (error: unknown) => { if (!(error instanceof AppError)) console.error(error) }

const NOT_LOADED = "Falta cargar el certificado y el CSC en Ajustes"
async function requireTransmission(): Promise<SifenConfig> {
  const config = await sifenConfig()
  if (!config) throw new AppError(NOT_LOADED)
  if (!(await getSettings()).sifenSending) throw new AppError("El envío a la DNIT está apagado: se prende en Ajustes")
  return config
}

/** Un documento firmado para prueba no puede salir a producción, ni al revés: el QR indica el ambiente. */
const sameEnvironment = (production: boolean) => (production ? notLike : like)(documents.qrUrl, "%/consultas-test/%")

/** Firma una sola vez: si otro proceso ya lo hizo, se conserva la primera firma. */
async function signDocument(documentId: number, config: SifenConfig) {
  const detail = await getDocument(documentId)
  if (!detail || detail.document.signedXml) return
  const signed = signXml(await buildXml(detail), config)
  await getDb().update(documents).set({ ...signed, sifenMessage: null }).where(and(eq(documents.id, documentId), eq(documents.status, "pendiente"), isNull(documents.signedXml)))
}

/** Los comprobantes listos para imprimir: lo recién emitido se firma en el momento, sin esperar su envío. Si falta con qué firmar, el papel lo dice. */
export async function toPrint(ids: number[]) {
  const config = await sifenConfig()
  const details = await Promise.all(ids.map(async (id) => {
    const detail = await getDocument(id)
    if (!config || !detail || detail.document.signedXml || detail.document.status !== "pendiente") return detail
    await signDocument(id, config).catch(log)
    return getDocument(id)
  }))
  return details.filter((detail) => detail !== null)
}

/** Guarda la respuesta definitiva, si otro proceso no la guardó antes. */
async function settle(document: Document, result: Verdict & Pick<Known, "approvedAt">, kind: "envio" | "consulta") {
  const [row] = await getDb().update(documents)
    .set({ status: result.approved ? "aprobado" : "rechazado", sifenMessage: result.message, approvedAt: result.approved ? result.approvedAt ?? new Date() : null })
    .where(and(eq(documents.id, document.id), inArray(documents.status, ["pendiente", "enviado"]))).returning({ id: documents.id })
  if (row) await recordEvent({ documentId: document.id, cdc: document.cdc, kind, outcome: result.approved ? "aceptado" : "rechazado", message: result.message, detail: { code: result.code, protocol: result.protocol } })
}

const found = ({ protocol, approvedAt }: Known) => ({ approved: true, code: "0422", message: "Aprobado · la DNIT ya tenía el documento", protocol, approvedAt })

/** Reserva hasta `limit` documentos del mismo tipo; `sentAt` devuelve si ya hubo un intento anterior. */
async function claim(config: SifenConfig, limit: number, documentId?: number) {
  const db = getDb(), invoice = alias(documents, "invoice"), now = new Date()
  const free = or(isNull(documents.sentAt), lt(documents.sentAt, new Date(now.getTime() - CLAIM_MS)))
  const rows = await db.select({ document: documents }).from(documents).leftJoin(invoice, eq(invoice.id, documents.relatedDocumentId))
    .where(and(
      eq(documents.status, "pendiente"), isNotNull(documents.signedXml), sameEnvironment(config.production), free, documentId ? eq(documents.id, documentId) : undefined,
      // Una nota necesita que la DNIT ya conozca su factura
      or(isNull(documents.relatedDocumentId), eq(invoice.status, "aprobado")),
    )).orderBy(sql`${documents.sentAt} asc nulls first`, asc(documents.id)).limit(limit)
  const chosen = rows.map((row) => row.document).filter((row) => row.documentType === rows[0].document.documentType)
  if (!chosen.length) return []
  const claimed = await db.update(documents).set({ sentAt: now }).where(and(inArray(documents.id, chosen.map((row) => row.id)), eq(documents.status, "pendiente"), free)).returning({ id: documents.id })
  return chosen.filter((row) => claimed.some(({ id }) => id === row.id))
}

async function sendOne(document: Document, config: SifenConfig) {
  // Tras un intento sin respuesta puede haber llegado: reenviarlo daría «CDC duplicado»
  if (document.sentAt) {
    const known = await queryDocument(document.cdc, config)
    if (known.exists) return settle(document, found(known), "consulta")
  }
  const result = await sendDocument(document.signedXml!, config)
  if (!result.approved) {
    const known = await queryDocument(document.cdc, config).catch(() => null)
    if (known?.exists) return settle(document, found(known), "consulta")
  }
  return settle(document, result, "envio")
}

async function sendGroup(group: Document[], config: SifenConfig) {
  const fresh: Document[] = []
  for (const document of group) {
    const known = document.sentAt ? await queryDocument(document.cdc, config) : null
    if (known?.exists) await settle(document, found(known), "consulta")
    else fresh.push(document)
  }
  if (!fresh.length) return
  const batchNumber = await sendBatch(fresh.map((row) => row.signedXml!), config)
  await getDb().update(documents).set({ status: "enviado", batchNumber, sentAt: new Date(), sifenMessage: null }).where(and(inArray(documents.id, fresh.map((row) => row.id)), eq(documents.status, "pendiente")))
  await getDb().insert(documentEvents).values(fresh.map((row) => ({ documentId: row.id, cdc: row.cdc, kind: "envio" as const, outcome: "en proceso" as const, message: `Lote ${batchNumber} recibido por la DNIT` })))
}

async function checkBatches(config: SifenConfig, force: boolean, deadline: number) {
  const db = getDb()
  const waiting = await db.select().from(documents).where(and(
    eq(documents.status, "enviado"), sameEnvironment(config.production), force ? undefined : lt(documents.sentAt, new Date(Date.now() - BATCH_WAIT_MS)),
  )).orderBy(asc(documents.sentAt)).limit(BATCH_SIZE * 5)
  for (const batchNumber of new Set(waiting.map((row) => row.batchNumber!))) {
    if (Date.now() > deadline) return
    const group = waiting.filter((row) => row.batchNumber === batchNumber)
    const batch = await queryBatch(batchNumber, config)
    if (batch.code === "0361") { await db.update(documents).set({ sentAt: new Date() }).where(and(inArray(documents.id, group.map((row) => row.id)), eq(documents.status, "enviado"))); continue }
    for (const document of group) {
      const result = batch.results.find((row) => row.cdc === document.cdc)
      if (result?.approved) { await settle(document, result, "consulta"); continue }
      // Rechazado por duplicado, o lote que la DNIT ya no guarda: manda lo que diga la consulta por CDC
      const known = await queryDocument(document.cdc, config), why = result ? undecided(result) : `Lote ${batchNumber}: ${batch.message}`
      if (known.exists) await settle(document, found(known), "consulta")
      else if (result && !why) await settle(document, result, "consulta")
      else await db.update(documents).set({ status: "pendiente", batchNumber: null, sifenMessage: why }).where(and(eq(documents.id, document.id), eq(documents.status, "enviado")))
    }
  }
}

/** Firma, envía y consulta lo que haya pendiente. Se puede llamar en paralelo sin duplicar envíos. */
export async function syncDocuments({ documentId, force = false }: { documentId?: number; force?: boolean } = {}): Promise<{ error: string | null }> {
  const config = await sifenConfig()
  if (!config) return { error: NOT_LOADED }
  const db = getDb(), { sifenSending, sendMode } = await getSettings(), deadline = Date.now() + BUDGET_MS, unsignable: number[] = []
  let error: string | null = null

  const unsigned = and(eq(documents.status, "pendiente"), isNull(documents.signedXml), documentId ? eq(documents.id, documentId) : undefined)
  async function signSome() {
    const rows = await db.select({ id: documents.id }).from(documents).where(and(unsigned, unsignable.length ? notInArray(documents.id, unsignable) : undefined)).orderBy(asc(documents.id)).limit(BATCH_SIZE)
    for (const { id } of rows) {
      try {
        await signDocument(id, config!)
      } catch (problem) {
        log(problem)
        error = messageOf(problem)
        unsignable.push(id)
        await db.update(documents).set({ sifenMessage: error }).where(eq(documents.id, id))
      }
    }
    return rows.length
  }
  if (!sifenSending) {
    while (Date.now() < deadline && await signSome());
    return { error }
  }

  try {
    if (!documentId || force) await checkBatches(config, force, deadline)
    const batch = sendMode === "lote" || (sendMode === "automatico" && !documentId && (await db.$count(documents, eq(documents.status, "pendiente"))) >= MANY)
    while (Date.now() < deadline) {
      const signed = await signSome(), group = await claim(config, batch ? BATCH_SIZE : 1, documentId)
      if (!group.length) { if (signed) continue; break }
      try {
        if (batch) await sendGroup(group, config)
        else await sendOne(group[0], config)
      } catch (problem) {
        await db.insert(documentEvents).values(group.map((row) => ({ documentId: row.id, cdc: row.cdc, kind: "envio" as const, outcome: "error" as const, message: messageOf(problem) })))
        await db.update(documents).set({ sifenMessage: messageOf(problem) }).where(and(inArray(documents.id, group.map((row) => row.id)), eq(documents.status, "pendiente")))
        throw problem
      }
    }
  } catch (problem) {
    // Con SIFEN caído no tiene sentido seguir: el resto queda para la próxima vuelta
    log(problem)
    error = messageOf(problem)
  }
  return { error }
}

/** Lo que espera a la DNIT y lo que ella rechazó, sin contar lo que se firmó para el otro ambiente */
export async function pendingSummary() {
  const { sifenProduction } = await getSettings(), rejected = sql`${documents.status} = 'rechazado'`
  const [row] = await getDb().select({ rejected: sql<number>`count(*) filter (where ${rejected})`.mapWith(Number), count: sql<number>`count(*) filter (where not ${rejected})`.mapWith(Number), oldest: sql<string | null>`min(${documents.issuedAt}) filter (where not ${rejected})` }).from(documents)
    .where(and(inArray(documents.status, ["pendiente", "enviado", "rechazado"]), or(isNull(documents.signedXml), sameEnvironment(sifenProduction))))
  const oldest = row.oldest ? new Date(row.oldest) : null
  return { count: row.count, rejected: row.rejected, oldest, late: oldest !== null && Date.now() - oldest.getTime() > LATE_MS }
}

/** Cuándo fue la última vez que la DNIT contestó algo */
export const lastAnswer = async () => (await getDb().select({ at: documentEvents.createdAt }).from(documentEvents).where(ne(documentEvents.outcome, "error")).orderBy(desc(documentEvents.id)).limit(1))[0]?.at ?? null

/** A nombre de quién sale un comprobante que se corrige: el socio con sus datos de ahora o, si es una nota, el comprador de su factura. Con él va si es del Estado. */
async function buyerNow(tx: Tx, document: Document): Promise<Buyer & { detail: SQL }> {
  const having = (buyer: Buyer, procurement: ReturnType<typeof procurementOf>) => ({ ...buyer, detail: sql`(${documents.detail} - 'procurement') || ${JSON.stringify({ procurement })}::jsonb` })
  if (document.documentType === INVOICE) {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, document.customerId))
    return having(onDocument(customer), procurementOf(customer))
  }
  const [{ customerName, customerRuc, customerIdentityType, customerIdentity, detail }] = await tx.select().from(documents).where(eq(documents.id, document.relatedDocumentId!))
  return having(await nominatedBuyer(tx, document.relatedDocumentId!) ?? { customerName, customerRuc, customerIdentityType, customerIdentity }, detail.procurement)
}

/** Vuelve a armar un comprobante rechazado con los datos corregidos de la junta y del socio. Conserva número y CDC. */
export async function retryRejected(user: CurrentUser, documentId: number) {
  await requireTransmission()
  await getDb().transaction(async (tx) => {
    const { document } = await takeDocument(tx, user, documentId)
    if (document.status !== "rechazado") throw new AppError("Solo se reenvía un comprobante rechazado")
    const fresh = { ...await buyerNow(tx, document), signedXml: null, qrUrl: null, sentAt: null, batchNumber: null, sifenMessage: null }
    await tx.update(documents).set({ ...fresh, status: "pendiente" }).where(eq(documents.id, documentId))
    // Las notas que esperaban a su factura tienen que llevar al mismo comprador
    await tx.update(documents).set(fresh).where(and(eq(documents.relatedDocumentId, documentId), eq(documents.status, "pendiente"), isNull(documents.sentAt)))
  })
  const { error } = await syncDocuments({ documentId })
  if (error) throw new AppError(error)
}

/** Lo que pasó con la DNIT: de un comprobante o, sin indicar ninguno, los números inutilizados. */
export const listEvents = ({ documentId, page, until }: Part & { documentId?: number } = {}) =>
  paged(getDb().select({ id: documentEvents.id, kind: documentEvents.kind, outcome: documentEvents.outcome, message: documentEvents.message, detail: documentEvents.detail, createdAt: documentEvents.createdAt, user: users.name })
    .from(documentEvents).leftJoin(users, eq(users.id, documentEvents.userId))
    .where(and(documentId ? eq(documentEvents.documentId, documentId) : isNull(documentEvents.documentId), upTo(documentEvents.createdAt, until))).orderBy(desc(documentEvents.id)), page)

type EventData = Record<string, unknown>
type Target = { documentId?: number; cdc?: string }

/** Un evento que la DNIT ya tenía: se perdió su respuesta a un intento anterior, o se cargó desde su portal. */
const recordKnown = (user: CurrentUser, kind: SentEvent, detail: EventData, target: Target) => recordEvent({ ...target, kind, outcome: "aceptado", message: "Aprobado · la DNIT ya tenía el evento", detail, userId: user.id })

/** Envía un evento y deja constancia del intento, salga bien o mal. `known` dice si un rechazo es porque la DNIT ya lo tenía. */
export async function transmitEvent(user: CurrentUser, kind: SentEvent, data: EventData, target: Target, { after, known }: { after?: Date; known?: (code: string) => Promise<boolean> } = {}) {
  const base = { ...target, kind, userId: user.id }
  try {
    const result = await sendEvent(kind, data, await requireTransmission(), after)
    if (!result.approved && await known?.(result.code)) return recordKnown(user, kind, data, target)
    await recordEvent({ ...base, outcome: result.approved ? "aceptado" : "rechazado", message: result.message, detail: { ...data, code: result.code } })
    if (!result.approved) throw new AppError(`La DNIT no aceptó el evento: ${result.message}`)
  } catch (error) {
    if (!(error instanceof SifenUnavailable)) throw error
    await recordEvent({ ...base, outcome: "error", message: error.message, detail: data })
    throw new AppError(`${error.message.replace(/\.$/, "")}. Puede que la DNIT lo haya registrado igual: volvé a pedirlo en unos minutos`)
  }
}

const accepted = async (documentId: number, kind: EventKind) => (await getDb().$count(documentEvents, and(eq(documentEvents.documentId, documentId), eq(documentEvents.kind, kind), eq(documentEvents.outcome, "aceptado")))) > 0

/** Un comprobante aprobado de los tipos que admiten el evento; `refusal` explica por qué los demás no. */
async function approvedDocument(documentId: number, types: number[], refusal: string) {
  const document = (await getDocument(documentId))?.document
  if (!document) throw new AppError("El comprobante no existe")
  if (!types.includes(document.documentType)) throw new AppError(refusal)
  if (document.status !== "aprobado") throw new AppError(`Solo admite eventos una ${documentName(document.documentType)} aprobada por la DNIT`)
  return document
}

/** Lo que la DNIT tiene registrado de un comprobante aprobado. Si se aprobó en el ambiente de prueba, el de producción no lo conoce. */
async function askAbout({ cdc, documentType }: Document) {
  const known = await queryDocument(cdc, await requireTransmission())
  if (!known.exists) throw new AppError(`La DNIT no tiene esta ${documentName(documentType)} en el ambiente configurado: no admite eventos`)
  return known
}

/** Deja sin efecto un comprobante aprobado, ante la DNIT y en la cuenta del socio. */
export async function cancelDocument(user: CurrentUser, { documentId, reason }: { documentId: number; reason: string }) {
  const document = await approvedDocument(documentId, Object.keys(cancelHours).map(Number), "Una nota de crédito no se cancela. Si está de más, corregila con una nota de débito sobre la misma factura")
  const { documentType, total, cdc } = document, hours = cancelHours[documentType]
  const undo = async (tx: Tx) => {
    const { held, document: current } = await takeDocument(tx, user, documentId)
    if (current.status !== "aprobado") return
    await undoDocument(tx, held, current, reason)
    await tx.update(documents).set({ status: "cancelado" }).where(eq(documents.id, documentId))
    await record(tx, user, "factura.cancelacion", { documentId, documentType, number: numberOf(document), total, reason })
  }
  await rehearse(undo)
  // Si la DNIT ya la aceptó pero falló el guardado local, solo falta terminar acá
  if (!await accepted(documentId, "cancelacion")) {
    const data = { cdc, motivo: reason }, target = { documentId, cdc }
    // El plazo corre desde la hora exacta en que la aprobó, y puede que ya la tenga cancelada
    const { cancelled, approvedAt } = await askAbout(document)
    if (cancelled) await recordKnown(user, "cancelacion", data, target)
    else if (!approvedAt || Date.now() - approvedAt.getTime() > hours * 3_600_000) throw new AppError(`Pasaron más de ${hours} horas desde la aprobación: corresponde una nota de crédito sobre la factura`)
    else await transmitEvent(user, "cancelacion", data, target, { after: approvedAt })
  }
  await getDb().transaction(undo)
}

export type Nomination = { documentId: number; type: number; number: string; name: string; reason: string }

/** Informa a la DNIT quién es el comprador de una factura que salió sin su documento. */
export async function nominateInvoice(user: CurrentUser, { documentId, type, number, name, reason }: Nomination) {
  const document = await approvedDocument(documentId, [INVOICE], "Solo se informa el comprador de una factura")
  if (buyerDocument(document)) throw new AppError("La factura ya identifica al socio")
  if (await accepted(documentId, "nominacion")) throw new AppError("Ya se informó el comprador de esta factura")
  const { ruc, dv, identityType, identity } = identified(type, number), target = { documentId, cdc: document.cdc }
  if (!ruc && !identity) throw new AppError("Elegí el documento del comprador")
  // Se informa una sola vez: si la DNIT ya tiene un comprador, vale ese
  const { buyer } = await askAbout(document)
  if (buyer) await recordKnown(user, "nominacion", buyer, target)
  else await transmitEvent(user, "nominacion", {
    // En este evento un contribuyente siempre es B2B, aunque sea persona física (regla 4475)
    cdc: document.cdc, motivo: reason, pais: "PRY", razonSocial: name, tipoOperacion: ruc ? 1 : 2, contribuyente: Boolean(ruc),
    ...(ruc ? { tipoReceptor: Number(ruc) >= 80_000_000 ? 2 : 1, ruc: `${ruc}-${dv}` } : { documentoTipo: identityType, documentoNumero: identity }),
  }, target)
  await record(getDb(), user, "factura.nominacion", { documentId, number: numberOf(document), name: buyer?.razonSocial ?? name, reason })
}

/** Nombre del contribuyente según la DNIT; null si no existe. Alcanza con el número: el dígito verificador se calcula. */
export async function lookupRuc(text: string) {
  const digits = text.trim().replace(/\./g, ""), ruc = parseRuc(/^\d{3,8}$/.test(digits) ? `${digits}-${mod11(digits)}` : digits)
  if (!ruc) throw new AppError("El RUC no es válido: usá el formato 1234567-8 y revisá el dígito verificador")
  const config = await sifenConfig()
  if (!config) throw new AppError("Falta cargar el certificado en Ajustes: escribí el nombre a mano")
  const result = await queryRuc(ruc.number, config)
  return result && { ...result, ruc: `${ruc.number}-${ruc.dv}` }
}
