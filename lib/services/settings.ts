import { getTableColumns, ne, sql } from "drizzle-orm"
import { getDb, type Db, type Tx } from "@/lib/db"
import { documents, settings } from "@/lib/db/schema"
import type { TaxRules } from "@/lib/domain/bill"
import { localDate } from "@/lib/domain/dates"
import { AppError, confirmAll } from "@/lib/errors"
import { certificateInfo, openCertificate, type SifenConfig } from "@/lib/sifen/certificate"
import type { CurrentUser } from "./accounts"
import { difference, record } from "./audit"
import { closeLate } from "./receivables"
import { seal, unseal } from "./vault"

const { id: _id, logo, certificate, certificatePassword, csc, contract: _contract, ...plain } = getTableColumns(settings)
const visible = { ...plain, hasLogo: sql<boolean>`${logo} is not null`, hasCertificate: sql<boolean>`${certificate} is not null`, hasCsc: sql<boolean>`${csc} is not null` }

export type Settings = Omit<typeof settings.$inferSelect, "id" | "logo" | "certificate" | "certificatePassword" | "csc" | "contract"> & { hasLogo: boolean; hasCertificate: boolean; hasCsc: boolean }
/** Lo que se edita en la pantalla de ajustes; el logo, el contrato y el acceso a SIFEN tienen su propia operación. */
export type SettingsInput = Partial<Omit<Settings, "logoVersion" | "hasLogo" | "hasCertificate" | "hasCsc" | "cscId">>

/** La junta de esta instalación; null si todavía no se creó. */
export async function findSettings(db: Db | Tx = getDb()): Promise<Settings | null> {
  const [row] = await db.select(visible).from(settings)
  return row ?? null
}

export async function getSettings(db: Db | Tx = getDb()): Promise<Settings> {
  const row = await findSettings(db)
  if (!row) throw new AppError("Todavía no se creó la junta: corré pnpm db:init")
  return row
}

/** Cómo se calculan los impuestos de lo que se emita ahora */
export const rulesOf = ({ vatRegime, pricesIncludeVat, erssanRate, erssanTax }: Settings): TaxRules => ({ regime: vatRegime, pricesIncludeVat, erssanRate, erssanTax })

/** Lo que pide el XML y falta completar */
export function missingData(junta: Settings) {
  const required = {
    timbrado: junta.timbrado, "inicio de vigencia del timbrado": junta.timbradoStart, "código de actividad económica": junta.activityCode, "actividad económica": junta.activityName,
    dirección: junta.address, ciudad: junta.cityCode, teléfono: junta.phone, correo: junta.email,
  }
  return Object.entries(required).filter(([, value]) => !value).map(([label]) => label)
}

/** Lo que se aparta de las normas del servicio, o cambia algo que no se nota hasta después */
function warnings(before: Settings, input: SettingsInput, issued: boolean) {
  const changed = <K extends keyof SettingsInput>(key: K) => input[key] !== undefined && input[key] !== before[key]
  const over = <K extends "erssanRate" | "lateGraceDays">(key: K, limit: number) => changed(key) && input[key]! > limit
  const under = <K extends "dueDays" | "cutInvoices" | "cutNoticeDays">(key: K, limit: number) => changed(key) && input[key]! < limit
  return [
    over("erssanRate", 200) ? "La tasa ERSSAN tiene un tope de 2 % (Ley 1614/2000, art. 22)." : null,
    under("dueDays", 10) ? "Entre la emisión y el vencimiento tiene que haber al menos 10 días (Reglamento de Calidad, art. 75)." : null,
    over("lateGraceDays", 20) ? "Los días de gracia pueden ser hasta 20 días (Reglamento de Calidad, art. 78)." : null,
    under("cutInvoices", 3) || under("cutNoticeDays", 15) ? "El corte se habilita con 3 facturas impagas y un aviso de 15 días (Reglamento de Calidad, art. 81)." : null,
    changed("vatRegime") ? `Desde ahora todo se va a facturar como ${input.vatRegime === "gravada" ? "gravado con 10 % de IVA" : "exonerado de IVA"}. Las facturas ya emitidas no cambian.` : null,
    issued && changed("ruc") ? "Ya hay comprobantes emitidos con el RUC anterior: los que falte firmar van a quedar sin poder enviarse." : null,
    issued && (changed("timbrado") || changed("establishment") || changed("point")) ? "La numeración es propia de cada timbrado, establecimiento y punto: con uno nuevo arranca desde 1." : null,
    changed("sifenProduction") ? (input.sifenProduction ? "En producción los comprobantes tienen validez fiscal. Los que se firmaron para el ambiente de prueba no se envían." : "En el ambiente de prueba los comprobantes no tienen validez fiscal.") : null,
  ]
}

export async function updateSettings(user: CurrentUser, input: SettingsInput, confirmed = false) {
  await getDb().transaction(async (tx) => {
    await tx.select({ id: settings.id }).from(settings).for("update")
    const before = await getSettings(tx), after = { ...before, ...input }
    const changes = difference<Record<string, unknown>>(before, input)
    if (!changes) return
    if (after.sifenSending && !before.sifenSending) {
      if (!before.hasCertificate || !before.hasCsc) throw new AppError("Para enviar a la DNIT falta cargar el certificado y el CSC")
      const missing = missingData(after)
      if (missing.length) throw new AppError(`Para enviar a la DNIT falta completar: ${missing.join(", ")}`)
    }
    if (after.warnInvoices > after.cutInvoices) throw new AppError("El último aviso no puede esperar más facturas vencidas que el corte")
    confirmAll(warnings(before, input, (await tx.$count(documents, ne(documents.status, "inutilizado"))) > 0), confirmed)
    await tx.update(settings).set(input)
    if (after.lateRate !== before.lateRate) await closeLate(tx, before, localDate(new Date()))
    await record(tx, user, "junta.cambio", changes)
  })
}

const LOGO_BYTES = 400 * 1024
/** Cómo empieza cada archivo: el nombre y el tipo que dice el navegador no alcanzan. */
const formats = [{ type: "image/png", start: [0x89, 0x50, 0x4e, 0x47] }, { type: "image/jpeg", start: [0xff, 0xd8, 0xff] }]
const formatOf = (data: Buffer) => formats.find(({ start }) => start.every((byte, at) => data[at] === byte))?.type

/** Guarda el logo, que llega como «data:image/png;base64,…»; con null, lo quita. */
export async function setLogo(user: CurrentUser, image: string | null) {
  const data = image === null ? null : Buffer.from(/^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(image)?.[1] ?? "", "base64")
  if (data && !formatOf(data)) throw new AppError("El logo tiene que ser una imagen PNG o JPG")
  if (data && data.length > LOGO_BYTES) throw new AppError("El logo no puede pesar más de 400 KB")
  await getDb().transaction(async (tx) => {
    await tx.update(settings).set({ logo: data?.toString("base64") ?? null, logoVersion: sql`${settings.logoVersion} + 1` })
    await record(tx, user, "junta.logo", { removed: !data })
  })
}

export async function getLogo(): Promise<{ type: string; data: Buffer } | null> {
  const [row] = await getDb().select({ logo: settings.logo }).from(settings)
  if (!row?.logo) return null
  const data = Buffer.from(row.logo, "base64")
  return { type: formatOf(data)!, data }
}

const stored = async () => (await getDb().select({ certificate: settings.certificate, password: settings.certificatePassword, csc: settings.csc, cscId: settings.cscId, production: settings.sifenProduction }).from(settings))[0]

/** Con qué se firma y se envía; null si falta cargar algo. */
export async function sifenConfig(): Promise<SifenConfig | null> {
  const row = await stored()
  if (!row?.certificate || !row.password || !row.csc) return null
  return { p12: unseal(row.certificate), password: unseal(row.password), cscId: row.cscId, csc: unseal(row.csc), production: row.production }
}

/** De quién es el certificado cargado y cuándo vence; null si no hay. */
export async function storedCertificate() {
  const row = await stored()
  if (!row?.certificate || !row.password) return null
  try {
    return certificateInfo({ p12: unseal(row.certificate), password: unseal(row.password) })
  } catch (error) {
    return { error: (error as Error).message }
  }
}

/** Guarda lo que se cargó y deja lo demás como estaba; con null, quita todo y apaga el envío. */
export async function saveSifenAccess(user: CurrentUser, access: { certificate?: string; password?: string; csc?: string; cscId?: string } | null) {
  if (access?.certificate) openCertificate({ p12: access.certificate, password: access.password ?? "" })
  const values = access ? {
    ...(access.certificate && { certificate: seal(access.certificate), certificatePassword: seal(access.password ?? "") }),
    ...(access.csc && { csc: seal(access.csc), cscId: access.cscId || "0001" }),
  } : { certificate: null, certificatePassword: null, csc: null, sifenSending: false }
  if (!Object.keys(values).length) throw new AppError("Elegí el archivo del certificado o escribí el CSC")
  await getDb().transaction(async (tx) => {
    await tx.update(settings).set(values)
    const what = [access?.certificate && "el certificado", access?.csc && "el CSC"].filter(Boolean).join(" y ")
    await record(tx, user, "junta.certificado", access ? { what } : { removed: true })
  })
}
