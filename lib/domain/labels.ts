import { formatGs } from "./money"

export type Role = "administrador" | "operador" | "lecturista" | "contador"
/** `solicitada`: todavía sin agua. `suspendida`: la pidió el socio. */
export type ConnectionStatus = "solicitada" | "activa" | "cortada" | "suspendida" | "baja"
export type VatRegime = "exonerada" | "gravada"
/** `piso`: el mínimo reemplaza al plan mientras no se pase. `sumado`: se agrega siempre. */
export type MinimumMode = "piso" | "sumado"
/** De dónde sale el consumo mínimo de un plan */
export type MinimumUse = "general" | "propio" | "ninguno"
export type CutCharge = "minimo" | "plan" | "nada"
export type FeeTax = "regimen" | "gravado" | "exento"
export type FeeBilling = "mensual" | "aparte"
/** Cuándo se propone un arancel */
export type FeeMoment = "conexion" | "corte" | "reconexion" | "mora" | "medidor"
/** Por qué se cambió un medidor. Solo el que destruyó o perdió el socio va por su cuenta (Reglamento de Calidad, art. 27). */
export type MeterCause = "averia" | "vida_util" | "vuelta" | "robo" | "destruido" | "otro"
/** Los días que tiene el socio para pagar el medidor que destruyó (Reglamento de Calidad, art. 27) */
export const DAMAGE_DAYS = 30
export type TaxKind = "gravado" | "exonerado" | "exento"
export type LineKind = "minimo" | "plan" | "excedente" | "ajuste" | "mora" | "arancel" | "tasa"
export type EstimateReason = "sin acceso" | "medidor averiado"
/** Lo que se elige al cobrar */
export const paymentMethods = ["efectivo", "transferencia", "cheque", "tarjeta", "qr"] as const
export type PaymentMethod = (typeof paymentMethods)[number]
/** `anterior`: saldo a favor que el socio ya tenía al empezar a usar el sistema. No es dinero que entra. */
export type PaymentOrigin = PaymentMethod | "anterior"
export type DocumentPurpose = "mensual" | "aparte" | "nota"
/** Qué le dice la factura del mes a quien debe: `ultimo_aviso`, que está por llegar al corte; `desconexion`, que ya se le puede cortar */
export type BillStage = "normal" | "ultimo_aviso" | "desconexion"
export type DocumentStatus = "pendiente" | "enviado" | "aprobado" | "rechazado" | "cancelado" | "inutilizado"
/** `automatico`: de a uno, salvo que haya muchos esperando, como al facturar el mes */
export type SendMode = "automatico" | "sincrono" | "lote"
export type EventKind = "envio" | "consulta" | "cancelacion" | "nominacion" | "inutilizacion"
export type EventOutcome = "aceptado" | "en proceso" | "rechazado" | "error"
/** `factura`: la del mes. `multa`: la que se agrega sola por cada factura impaga. `anterior`: lo que se debía antes de usar el sistema. */
export type ReceivableKind = "factura" | "aparte" | "multa" | "debito" | "anterior"
/** Las del servicio: por no pagarlas se puede cortar (Reglamento de Calidad, art. 81) */
export const serviceDebts: ReceivableKind[] = ["factura", "anterior"]
/** Al Estado se le factura distinto: SIFEN lo llama operación B2G */
export type CustomerKind = "fisica" | "juridica" | "estado"
export type ServiceEventKind = "solicitud" | "alta" | "corte" | "reconexion" | "suspension" | "reactivacion" | "baja" | "plan" | "medidor" | "titular"
export type AccountKind = "activo" | "pasivo" | "patrimonio" | "ingreso" | "gasto"
/** Las cuentas que usan los asientos automáticos */
export type AccountKey = "caja" | "banco" | "cobrar" | "tasa" | "iva" | "favor" | "patrimonio" | "servicio" | "aranceles" | "mora" | "multas" | "redondeo" | "arqueo"
export type EntryKind = "factura" | "nota" | "cobro" | "favor" | "anulacion" | "apertura" | "deposito" | "manual" | "arqueo"

export const roleLabels: Record<Role, string> = { administrador: "Administrador", operador: "Operador", lecturista: "Lecturista", contador: "Contador" }
export const roleHelp: Record<Role, string> = {
  administrador: "Todo, incluso ajustes y usuarios",
  operador: "Socios, lecturas, facturación, cobros y cortes",
  lecturista: "Solo carga lecturas",
  contador: "Consulta todo y registra asientos",
}
export const adminOnly: Role[] = ["administrador"]
/** Quienes atienden: socios, facturación, cobros y cortes */
export const staff: Role[] = ["administrador", "operador"]
/** Quienes pueden cargar lecturas */
export const readers: Role[] = [...staff, "lecturista"]
/** Quienes consultan lo de la administración */
export const viewers: Role[] = [...staff, "contador"]
export const bookkeepers: Role[] = ["administrador", "contador"]
export const allRoles: Role[] = ["administrador", "operador", "lecturista", "contador"]
export const homeFor = (role: Role) => (role === "lecturista" ? "/lecturas" : role === "contador" ? "/contabilidad" : "/resumen")

export const connectionLabels: Record<ConnectionStatus, string> = { solicitada: "Solicitada", activa: "Activa", cortada: "Cortada", suspendida: "Suspendida", baja: "De baja" }
/** Quien tiene la conexión así es socio de la junta, aunque hoy no reciba agua */
export const memberStatuses: ConnectionStatus[] = ["activa", "cortada", "suspendida"]
export const minimumModeLabels: Record<MinimumMode, string> = { piso: "Como piso", sumado: "Sumado al plan" }
export const cutChargeLabels: Record<CutCharge, string> = { minimo: "El consumo mínimo (si no hay, el plan básico)", plan: "El plan básico", nada: "Nada" }
export const minimumUseLabels: Record<MinimumUse, string> = { general: "El de la junta", propio: "Uno propio de este plan", ninguno: "No lo paga" }
export const feeBillingLabels: Record<FeeBilling, string> = { mensual: "Con la factura del mes", aparte: "En una factura aparte" }
export const feeTaxLabels: Record<FeeTax, string> = { regimen: "El mismo de la junta", gravado: "Gravado 10 %", exento: "Exento" }
export const feeMomentLabels: Record<FeeMoment, string> = { conexion: "Al dar de alta una conexión", corte: "Al cortar", reconexion: "Al reconectar", mora: "Por cada factura vencida sin pagar", medidor: "Cuando el socio destruye el medidor" }
export const meterCauseLabels: Record<MeterCause, string> = { averia: "Se averió o marca mal", vida_util: "Cumplió su vida útil", vuelta: "Dio la vuelta: sigue el mismo", robo: "Robado o roto por otros", destruido: "Destruido o perdido por el socio", otro: "Otro motivo" }
export const taxKindLabels: Record<TaxKind, string> = { gravado: "IVA 10 %", exonerado: "Exonerado", exento: "Exento" }
export const paymentLabels: Record<PaymentOrigin, string> = { efectivo: "Efectivo", transferencia: "Transferencia bancaria", cheque: "Cheque", tarjeta: "Tarjeta", qr: "QR", anterior: "Saldo a favor anterior al sistema" }
export const accountKindLabels: Record<AccountKind, string> = { activo: "Activo", pasivo: "Pasivo", patrimonio: "Patrimonio", ingreso: "Ingresos", gasto: "Gastos" }
export const entryKindLabels: Record<EntryKind, string> = { factura: "Factura", nota: "Nota", cobro: "Cobro", favor: "Saldo a favor aplicado", anulacion: "Anulación", apertura: "Saldo inicial", deposito: "Depósito ERSSAN", manual: "Manual", arqueo: "Arqueo de caja" }
export const entryKinds = Object.keys(entryKindLabels) as EntryKind[]
export const serviceEventLabels: Record<ServiceEventKind, string> = {
  solicitud: "Solicitud de conexión", alta: "Conexión activada", corte: "Corte por mora", reconexion: "Reconexión", suspension: "Suspensión pedida por el socio", reactivacion: "Servicio reactivado",
  baja: "Baja", plan: "Cambio de plan", medidor: "Medidor", titular: "Cambio de titular",
}

export const customerKindLabels: Record<CustomerKind, string> = { fisica: "Persona", juridica: "Empresa o institución", estado: "Entidad del Estado" }
/** Documentos de un comprador sin RUC, con los códigos de SIFEN */
export const identityLabels: Record<number, string> = { 1: "Cédula", 2: "Pasaporte", 3: "Cédula extranjera", 4: "Carnet de residencia" }

export const stageLabels: Record<BillStage, string> = { normal: "Normal", ultimo_aviso: "Último aviso", desconexion: "Desconexión" }
export const documentStatusLabels: Record<DocumentStatus, string> = { pendiente: "Pendiente de envío", enviado: "En proceso en la DNIT", aprobado: "Aprobado", rechazado: "Rechazado", cancelado: "Cancelado", inutilizado: "Número inutilizado" }
/** Sin efecto: ni se deben ni suman en los libros */
export const voidStatuses: DocumentStatus[] = ["cancelado", "inutilizado"]
export const sendModeLabels: Record<SendMode, string> = { automatico: "Automático: por lote cuando hay muchos", sincrono: "Siempre de a uno (respuesta inmediata)", lote: "Siempre por lote (respuesta a los minutos)" }
export const eventLabels: Record<EventKind, string> = { envio: "Envío", consulta: "Consulta", cancelacion: "Cancelación", nominacion: "Nominación", inutilizacion: "Inutilización" }

export const INVOICE = 1
export const CREDIT_NOTE = 5
export const DEBIT_NOTE = 6
export const documentTypes = [INVOICE, CREDIT_NOTE, DEBIT_NOTE]
export const documentTypeLabels: Record<number, string> = { [INVOICE]: "Factura electrónica", [CREDIT_NOTE]: "Nota de crédito electrónica", [DEBIT_NOTE]: "Nota de débito electrónica" }
/** «Factura», «Nota de crédito»…, donde se sabe que todas son electrónicas */
export const documentTitle = (type: number) => documentTypeLabels[type].replace(" electrónica", "")
/** Lo mismo, para nombrarla en una frase */
export const documentName = (type: number) => documentTitle(type).toLowerCase()
/** Hasta cuántas horas después de aprobada se cancela cada una (Resolución SET 23/2019, art. 22; reglas 4009 y 4010). Una nota de crédito se corrige con una de débito. */
export const cancelHours: Record<number, number> = { [INVOICE]: 48, [DEBIT_NOTE]: 168 }

/** Motivos con los códigos y textos del esquema SIFEN v150 */
export const creditReasons: Record<number, string> = { 1: "Devolución y Ajuste de precios", 2: "Devolución", 3: "Descuento", 4: "Bonificación", 8: "Ajuste de precio" }
export const debitReasons: Record<number, string> = { 8: "Ajuste de precio", 7: "Recupero de gasto", 6: "Recupero de costo" }

export const counted = (count: number, one: string, many: string) => `${formatGs(count)} ${count === 1 ? one : many}`
/** Lo vencido de una cuenta: las facturas del servicio y, si hay, lo demás que debe */
export const overdueText = (invoices: number, others: number) => `${counted(invoices, "factura vencida", "facturas vencidas")}${others ? " y otras deudas" : ""}`
/** Cómo va la carga de lecturas del mes; en una junta sin medidores no hay ninguna que cargar */
export const readingsLeft = ({ read, total }: { read: number; total: number }) => (!total ? "No hay medidores que leer" : read < total ? `${total - read === 1 ? "Falta" : "Faltan"} ${total - read} de ${total}` : "Todos los medidores leídos")
/** SC-0012 */
export const accountCode = (prefix: string, number: number) => `${prefix ? `${prefix}-` : ""}${String(number).padStart(4, "0")}`
