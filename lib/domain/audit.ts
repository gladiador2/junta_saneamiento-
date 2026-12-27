import { gapText } from "./cash"
import { formatDay } from "./dates"
import {
  accountCode, accountKindLabels, connectionLabels, counted, customerKindLabels, cutChargeLabels, documentTitle, feeBillingLabels, feeMomentLabels, feeTaxLabels, identityLabels, meterCauseLabels, minimumModeLabels, roleLabels, sendModeLabels,
  type AccountKind, type ConnectionStatus, type CustomerKind, type CutCharge, type FeeBilling, type FeeMoment, type FeeTax, type MeterCause, type MinimumMode, type Role, type SendMode,
} from "./labels"
import { formatM3, formatPercent, gs } from "./money"
import { periodName } from "./periods"

export const auditGroups = { socios: "Socios y conexiones", lecturas: "Lecturas y períodos", facturacion: "Facturación", cobros: "Cobros y cortes", contabilidad: "Contabilidad", aranceles: "Aranceles", acceso: "Usuarios y ajustes" }
export type AuditGroup = keyof typeof auditGroups

type Detail = Record<string, unknown>
/** Nombres de lo que el detalle guarda solo por número */
export type AuditNames = { account?: number | null; customer?: string | null; person?: string | null }
type Entry = {
  group: AuditGroup
  label: string
  /** Sobre qué o quién se hizo */
  subject?: (detail: Detail, names: AuditNames) => unknown
  text?: (detail: Detail) => string
  href?: (detail: Detail) => string
}

const money = (value: unknown) => gs(Number(value ?? 0))
const cubic = (value: unknown) => formatM3(Number(value ?? 0))
const percent = (value: unknown) => formatPercent(Number(value ?? 0))
const yesNo = (value: unknown) => (value ? "sí" : "no")
const plain = (value: unknown) => (value === null || value === undefined || value === "" ? "sin dato" : String(value))
const month = (value: unknown) => (value ? periodName(String(value)) : "sin límite")
const day = (value: unknown) => formatDay(String(value))

type Fields = Record<string, [label: string, show?: (value: unknown) => string]>
/** «dirección: de Ruta 1 a Ruta 2», a partir de lo que había antes y después */
const changes = (fields: Fields) => (detail: Detail) => {
  const before = (detail.before ?? {}) as Detail, after = (detail.after ?? {}) as Detail
  return Object.entries(fields).filter(([key]) => key in after && before[key] !== after[key]).map(([key, [label, show = plain]]) => `${label}: de ${show(before[key])} a ${show(after[key])}`).join(" · ") || "sin cambios"
}

const connection = {
  subject: (_: Detail, { account, customer }: AuditNames) => (account ? `Cuenta ${accountCode("", account)} · ${customer}` : ""),
  href: ({ connectionId }: Detail) => `/socios/${connectionId}`,
}
const fiscal = { subject: ({ number }: Detail) => number, href: ({ documentId }: Detail) => `/comprobantes/${documentId}` }
const person = { subject: (_: Detail, names: AuditNames) => names.person, href: () => "/ajustes?seccion=usuarios" }
const tariffs = { subject: ({ name }: Detail) => name, href: () => "/aranceles" }
const books = { href: () => "/contabilidad" }

const feeFields: Fields = {
  name: ["nombre"], amount: ["importe", money], tax: ["IVA", (value) => feeTaxLabels[value as FeeTax]], erssan: ["entra en la tasa ERSSAN", yesNo], billing: ["se cobra", (value) => feeBillingLabels[value as FeeBilling].toLowerCase()], fine: ["es multa", yesNo],
  moment: ["se propone", (value) => (value ? feeMomentLabels[value as FeeMoment] : "nunca")], active: ["en uso", yesNo],
}
const minimumText = (d: Detail) => (d.enabled ? `${minimumModeLabels[d.mode as MinimumMode].toLowerCase()}, ${money(d.amount)} hasta ${cubic(d.m3)}` : "sin consumo mínimo")

/** Lo que queda registrado en la auditoría: en qué tema se busca y cómo se cuenta. Una operación nueva se agrega acá. */
const entries = {
  "conexion.alta": { group: "socios", label: "Conexión nueva", ...connection, text: (d) => `${connectionLabels[d.status as ConnectionStatus]}, plan ${d.plan}` },
  "conexion.cambio": { group: "socios", label: "Datos de la conexión", ...connection, text: changes({ zone: ["zona"], address: ["dirección"], reference: ["referencia"], billedFrom: ["se factura desde", month], meterNumber: ["medidor"], lastReading: ["última lectura", cubic] }) },
  "conexion.titular": { group: "socios", label: "Cambio de titular", ...connection, text: (d) => `de ${d.before} a ${d.after}` },
  "conexion.contrato": { group: "socios", label: "Contrato", ...connection, text: (d) => (d.signedOn ? `firmado el ${day(d.signedOn)}` : "sin firmar") },
  "conexion.plan": { group: "socios", label: "Cambio de plan", ...connection, text: (d) => `de ${d.before} a ${d.after}` },
  "conexion.medidor": { group: "socios", label: "Medidor", ...connection, text: (d) => `${d.oldMeter ? `${d.oldMeter}, ${d.finalReading === null ? "sin lectura final" : `que quedó en ${cubic(d.finalReading)}`}, por ` : ""}${d.newMeter ?? "ninguno"}, que empieza en ${cubic(d.initialReading)}${d.cause ? `. ${meterCauseLabels[d.cause as MeterCause]}` : ""}${d.charge ? `: ${money(d.charge)} por su cuenta` : ""}` },
  "conexion.medidor_sin_cobro": { group: "socios", label: "Liquidación del medidor sin efecto", ...connection, text: (d) => money(d.total) },
  "conexion.estado": { group: "socios", label: "Estado de la conexión", ...connection, text: (d) => `de ${connectionLabels[d.before as ConnectionStatus].toLowerCase()} a ${connectionLabels[d.after as ConnectionStatus].toLowerCase()}` },
  "conexion.servicio": { group: "socios", label: "Servicio mensual", ...connection, text: (d) => `${d.fee}, desde ${month(d.fromPeriod)}${d.untilPeriod ? ` hasta ${month(d.untilPeriod)}` : ""}` },
  "conexion.servicio_fin": { group: "socios", label: "Servicio mensual terminado", ...connection, text: (d) => String(d.fee) },
  "conexion.cargo": { group: "socios", label: "Cargo para la próxima factura", ...connection, text: (d) => `${d.fee} por ${money(d.amount)}` },
  "conexion.cargo_anulado": { group: "socios", label: "Cargo quitado", ...connection, text: (d) => `${d.fee} por ${money(d.amount)}` },
  "conexion.saldo_anterior": { group: "socios", label: "Saldo anterior al sistema", ...connection, text: (d) => (d.dueOn ? `debe ${money(d.amount)}, vencido el ${day(d.dueOn)}` : `${money(d.amount)} a favor`) },
  "conexion.saldo_anulado": { group: "socios", label: "Saldo anterior anulado", ...connection, text: (d) => money(d.amount) },
  "socio.cambio": { group: "socios", label: "Datos del socio", ...connection, text: changes({ name: ["nombre"], kind: ["tipo", (value) => customerKindLabels[value as CustomerKind]], ruc: ["RUC"], identityType: ["documento", (value) => identityLabels[Number(value)] ?? "ninguno"], identity: ["número"], procurement: ["código de contratación"], procurementOn: ["fecha del código", (value) => (value ? day(value) : "ninguna")], phone: ["teléfono"], email: ["correo"] }) },
  "socios.importacion": { group: "socios", label: "Planilla de socios", subject: () => "Padrón", href: () => "/socios", text: (d) => counted(Number(d.count), "conexión cargada", "conexiones cargadas") },

  "periodo.apertura": { group: "lecturas", label: "Período abierto", subject: (d) => month(d.period), href: () => "/lecturas", text: (d) => `del ${day(d.startsOn)} al ${day(d.endsOn)}` },
  "periodo.fechas": { group: "lecturas", label: "Días del período", subject: (d) => month(d.period), href: () => "/lecturas", text: changes({ startsOn: ["empieza", day], endsOn: ["termina", day] }) },
  "periodo.deshecho": { group: "lecturas", label: "Apertura deshecha", subject: (d) => month(d.period), href: () => "/lecturas" },
  "lectura.cambio": { group: "lecturas", label: "Lectura corregida", ...connection, text: (d) => `${month(d.period)}: de ${cubic(d.before)} a ${cubic(d.after)} de consumo` },
  "lectura.borrada": { group: "lecturas", label: "Lectura borrada", ...connection, text: (d) => `${month(d.period)}, ${cubic(d.m3)}` },
  "lecturas.importacion": { group: "lecturas", label: "Planilla de lecturas", subject: (d) => month(d.period), href: () => "/lecturas", text: (d) => counted(Number(d.count), "lectura cargada", "lecturas cargadas") },

  "factura.emision": { group: "facturacion", label: "Facturas emitidas", subject: (d) => month(d.period), href: (d) => `/comprobantes?periodo=${d.period}`, text: (d) => `${counted(Number(d.count), "factura", "facturas")} por ${money(d.total)}${d.fines ? `, y ${counted(Number(d.fines), "multa", "multas")} por ${money(d.finesTotal)}` : ""}` },
  "factura.aparte": { group: "facturacion", label: "Factura aparte", ...fiscal, text: (d) => `${money(d.total)}${d.cash ? ", cobrada en el momento" : ""}` },
  "factura.nota": { group: "facturacion", label: "Nota de crédito", ...fiscal, text: (d) => `${money(d.total)} de la factura ${d.invoice}` },
  "factura.debito": { group: "facturacion", label: "Nota de débito", ...fiscal, text: (d) => `${money(d.total)} sobre la factura ${d.invoice}` },
  "factura.cancelacion": { group: "facturacion", label: "Comprobante cancelado", ...fiscal, text: (d) => `${documentTitle(Number(d.documentType))} por ${money(d.total)}` },
  "factura.nominacion": { group: "facturacion", label: "Comprador informado", ...fiscal, text: (d) => String(d.name) },
  "numeracion.cambio": { group: "facturacion", label: "Numeración", subject: (d) => documentTitle(Number(d.documentType)), href: () => "/ajustes?seccion=sifen", text: (d) => `timbrado ${d.timbrado}: el próximo número pasó de ${d.before} a ${d.after}` },
  "numeracion.inutilizacion": { group: "facturacion", label: "Números inutilizados", subject: (d) => documentTitle(Number(d.documentType)), href: () => "/ajustes?seccion=sifen", text: (d) => `timbrado ${d.timbrado}: del ${d.first} al ${d.last}` },

  "cobro.anulacion": { group: "cobros", label: "Cobro anulado", ...connection, text: (d) => `recibo ${d.receipt} por ${money(d.amount)}` },
  "corte.aviso": { group: "cobros", label: "Aviso de corte", ...connection, text: (d) => `debe ${money(d.debt)}; se puede cortar desde el ${day(d.cutOn)}` },
  "corte.aviso_anulado": { group: "cobros", label: "Aviso de corte sin efecto", ...connection },
  "corte.realizado": { group: "cobros", label: "Corte", ...connection, text: (d) => `debía ${money(d.debt)}` },
  "corte.reconexion": { group: "cobros", label: "Reconexión", ...connection, text: (d) => (d.debt ? `con una deuda de ${money(d.debt)}` : "al día") },

  "caja.arqueo": { group: "contabilidad", label: "Arqueo de caja", subject: (d) => `Arqueo ${d.countId}`, href: (d) => `/cobros/arqueo/${d.countId}`, text: (d) => `se contaron ${money(d.counted)}: ${gapText(Number(d.counted) - Number(d.expected))}` },
  "erssan.deposito": { group: "contabilidad", label: "Depósito a ERSSAN", subject: (d) => month(d.month), ...books, text: (d) => `${money(d.amount)}, ${d.reference}` },
  "erssan.deposito_anulado": { group: "contabilidad", label: "Depósito a ERSSAN anulado", subject: (d) => month(d.month), ...books, text: (d) => `${money(d.amount)}, ${d.reference}` },
  "asiento.manual": { group: "contabilidad", label: "Asiento manual", subject: (d) => `Asiento ${d.entryId}`, ...books, text: (d) => `${d.concept}, por ${money(d.total)}` },
  "asiento.anulacion": { group: "contabilidad", label: "Asiento anulado", subject: (d) => `Asiento ${d.entryId}`, ...books, text: (d) => String(d.concept) },
  "cuenta.alta": { group: "contabilidad", label: "Cuenta contable nueva", subject: (d) => `${d.code} ${d.name}`, ...books, text: (d) => accountKindLabels[d.kind as AccountKind] },
  "cuenta.cambio": { group: "contabilidad", label: "Cuenta contable", subject: (d) => d.account, ...books, text: changes({ code: ["código"], name: ["nombre"], active: ["en uso", yesNo] }) },

  "plan.alta": { group: "aranceles", label: "Plan nuevo", ...tariffs, text: (d) => `${d.metered ? "con medidor" : "sin medidor"}, categoría ${d.category}` },
  "plan.cambio": { group: "aranceles", label: "Plan", subject: (d) => d.plan, href: tariffs.href, text: changes({ name: ["nombre"], category: ["categoría"], active: ["en uso", yesNo] }) },
  "plan.precio": { group: "aranceles", label: "Precio de un plan", ...tariffs, text: (d) => `desde ${month(d.fromPeriod)}: ${money(d.amount)}${d.metered ? ` hasta ${cubic(d.includedM3)} y ${money(d.excessPrice)} por m³ de más` : ""}` },
  "plan.precio_quitado": { group: "aranceles", label: "Precio quitado", ...tariffs, text: (d) => `el que iba a regir desde ${month(d.fromPeriod)}` },
  "minimo.cambio": { group: "aranceles", label: "Consumo mínimo", subject: () => "General", href: tariffs.href, text: (d) => `desde ${month(d.fromPeriod)}: ${minimumText(d)}` },
  "arancel.alta": { group: "aranceles", label: "Arancel nuevo", ...tariffs, text: (d) => money(d.amount) },
  "arancel.cambio": { group: "aranceles", label: "Arancel", subject: (d) => d.fee, href: tariffs.href, text: changes(feeFields) },
  "zona.cambio": { group: "aranceles", label: "Zona", subject: (d) => d.name, href: () => "/ajustes?seccion=zonas", text: (d) => (d.before ? `antes, ${d.before}` : "nueva") },
  "categoria.cambio": { group: "aranceles", label: "Categoría", subject: (d) => d.name, href: () => "/ajustes?seccion=zonas", text: (d) => (d.before ? `antes, ${d.before}` : "nueva") },

  "usuario.alta": { group: "acceso", label: "Usuario nuevo", ...person, text: (d) => roleLabels[d.role as Role] },
  "usuario.cambio": { group: "acceso", label: "Usuario", ...person, text: changes({ role: ["rol", (value) => roleLabels[value as Role]], active: ["activo", yesNo] }) },
  "usuario.contraseña": { group: "acceso", label: "Contraseña cambiada", ...person },
  "usuario.bloqueo": { group: "acceso", label: "Acceso bloqueado", ...person, text: () => "varios intentos seguidos con otra contraseña" },
  "junta.logo": { group: "acceso", label: "Logo", subject: () => "Junta", href: () => "/ajustes", text: (d) => (d.removed ? "quitado" : "cambiado") },
  "junta.cambio": { group: "acceso", label: "Datos y reglas de la junta", subject: () => "Junta", href: () => "/ajustes", text: changes({
    name: ["nombre"], legalName: ["razón social"], ruc: ["RUC"], taxpayerType: ["tipo de contribuyente", (value) => (value === 1 ? "persona física" : "persona jurídica")], address: ["dirección"], houseNumber: ["número de casa"], cityName: ["ciudad"],
    phone: ["teléfono"], email: ["correo"], activityCode: ["código de actividad"], activityName: ["actividad"], color: ["color"], accountPrefix: ["letras de las cuentas"],
    vatRegime: ["IVA", (value) => (value === "exonerada" ? "exonerada" : "gravada 10 %")], vatRuling: ["consulta vinculante"], pricesIncludeVat: ["precios con IVA incluido", yesNo], erssanRate: ["tasa ERSSAN", percent], erssanTax: ["IVA de la tasa", (value) => feeTaxLabels[value as FeeTax]],
    dueDays: ["días para pagar"], lateRate: ["mora anual", percent], lateGraceDays: ["días de gracia"], warnInvoices: ["facturas para el último aviso"], cutInvoices: ["facturas para cortar"], cutNoticeDays: ["días de aviso"], cutCharge: ["cargo durante el corte", (value) => cutChargeLabels[value as CutCharge]],
    paymentPlaces: ["dónde pagar"], claims: ["reclamos"], erssanContact: ["contacto de ERSSAN"], invoiceMessage: ["mensaje de la factura"], waterPoint: ["dónde retirar agua"], cashLimit: ["tope de efectivo en la caja", (value) => (value ? money(value) : "ninguno")],
    timbrado: ["timbrado"], timbradoStart: ["inicio del timbrado"], establishment: ["establecimiento"], point: ["punto de expedición"], sendMode: ["forma de envío", (value) => sendModeLabels[value as SendMode]],
    sifenProduction: ["ambiente", (value) => (value ? "producción" : "prueba")], sifenSending: ["envío a la DNIT", (value) => (value ? "encendido" : "apagado")], cscId: ["número del CSC"], dncpCode: ["código del agua en el catálogo de la DNCP"],
  }) },
  "junta.contrato": { group: "acceso", label: "Texto del contrato", subject: () => "Junta", href: () => "/ajustes?seccion=contrato", text: (d) => (d.own ? `uno propio, de ${counted(Number(d.words), "palabra", "palabras")}` : "el original del sistema") },
  "junta.certificado": { group: "acceso", label: "Certificado y CSC", subject: () => "Junta", href: () => "/ajustes?seccion=sifen", text: (d) => (d.removed ? "quitados" : `cargado ${d.what}`) },
} satisfies Record<string, Entry>

export type AuditAction = keyof typeof entries
const all: Record<string, Entry | undefined> = entries
export const actionsOf = (group: AuditGroup) => Object.keys(entries).filter((action) => all[action]!.group === group)

/** Cómo se llama una operación y en qué tema está */
export const actionName = (action: string) => ({ group: all[action]?.group ?? null, label: all[action]?.label ?? action })
/** Una operación contada en palabras, con el enlace a lo que se tocó. */
export function describeAudit(action: string, detail: Detail, names: AuditNames = {}) {
  const entry = all[action]
  return { ...actionName(action), subject: String(entry?.subject?.(detail, names) ?? ""), text: entry?.text?.(detail) ?? "", reason: String(detail.reason || ""), href: entry?.href?.(detail) ?? null }
}
