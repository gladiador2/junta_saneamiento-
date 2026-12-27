import { sql } from "drizzle-orm"
import { bigint, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core"
import type { BillDetail } from "../domain/bill"
import type { CashDetail } from "../domain/cash"
import type { ReceiptDetail } from "../domain/receivable"
import type {
  AccountKey, AccountKind, BillStage, ConnectionStatus, CustomerKind, CutCharge, DocumentPurpose, DocumentStatus, EntryKind, EstimateReason, EventKind, EventOutcome, FeeBilling, FeeMoment, FeeTax, LineKind, MeterCause, MinimumMode, MinimumUse,
  PaymentMethod, PaymentOrigin, ReceivableKind, Role, SendMode, ServiceEventKind, TaxKind, VatRegime,
} from "../domain/labels"

const id = () => integer("id").primaryKey().generatedAlwaysAsIdentity()
const at = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => at("created_at").notNull().defaultNow()
/** AAAA-MM-DD, en hora de Paraguay */
const day = (name: string) => date(name, { mode: "string" })
/** Guaraníes enteros */
const gs = (name: string) => bigint(name, { mode: "number" })
/** Metros cúbicos enteros, como los marca el medidor */
const m3 = (name: string) => integer(name)
/** Porcentaje en centésimas: 200 es 2 % */
const percent = (name: string) => integer(name)
/** AAAA-MM */
const period = (name: string) => text(name)
const isPeriod = (column: AnyPgColumn) => sql`${column} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`

/** La junta: una instalación atiende a una sola, así que hay una sola fila. */
export const settings = pgTable("settings", {
  id: smallint("id").primaryKey().default(1),
  name: text("name").notNull(),
  legalName: text("legal_name").notNull(),
  ruc: text("ruc").notNull(),
  dv: smallint("dv").notNull(),
  taxpayerType: smallint("taxpayer_type").$type<1 | 2>().notNull().default(2),
  address: text("address").notNull().default(""),
  houseNumber: integer("house_number").notNull().default(0),
  departmentCode: smallint("department_code").notNull().default(0),
  districtCode: integer("district_code").notNull().default(0),
  cityCode: integer("city_code").notNull().default(0),
  cityName: text("city_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  activityCode: text("activity_code").notNull().default(""),
  activityName: text("activity_name").notNull().default(""),

  /** Imagen en base64: en Amplify no hay un disco propio que perdure */
  logo: text("logo"),
  /** Cambia con cada logo, para que el navegador no muestre el anterior */
  logoVersion: integer("logo_version").notNull().default(0),
  color: text("color").notNull().default("#087f78"),
  accountPrefix: text("account_prefix").notNull().default(""),

  vatRegime: text("vat_regime").$type<VatRegime>().notNull().default("exonerada"),
  /** Número de la consulta vinculante propia: la respuesta de la DNIT solo vale para quien consultó */
  vatRuling: text("vat_ruling").notNull().default(""),
  pricesIncludeVat: boolean("prices_include_vat").notNull().default(true),
  erssanRate: percent("erssan_rate").notNull().default(200),
  erssanTax: text("erssan_tax").$type<Exclude<FeeTax, "gravado">>().notNull().default("exento"),

  dueDays: smallint("due_days").notNull().default(15),
  /** Interés anual por mora. En cero, no se cobra. */
  lateRate: percent("late_rate").notNull().default(0),
  lateGraceDays: smallint("late_grace_days").notNull().default(0),
  /** Con cuántas facturas vencidas la del mes sale como último aviso. Igual que las del corte: no hay último aviso. */
  warnInvoices: smallint("warn_invoices").notNull().default(2),
  cutInvoices: smallint("cut_invoices").notNull().default(3),
  cutNoticeDays: smallint("cut_notice_days").notNull().default(15),
  cutCharge: text("cut_charge").$type<CutCharge>().notNull().default("nada"),

  /** Lo que se imprime en la factura */
  paymentPlaces: text("payment_places").notNull().default(""),
  claims: text("claims").notNull().default(""),
  erssanContact: text("erssan_contact").notNull().default(""),
  invoiceMessage: text("invoice_message").notNull().default(""),
  /** Dónde y cuándo se puede retirar agua, aunque se corte el servicio. Vacío: en la oficina */
  waterPoint: text("water_point").notNull().default(""),
  /** El contrato de la junta. Vacío: el que trae el sistema */
  contract: text("contract"),
  /** Con más efectivo que esto en la caja, avisa. En cero, nunca. */
  cashLimit: gs("cash_limit").notNull().default(0),

  timbrado: text("timbrado").notNull().default(""),
  timbradoStart: text("timbrado_start").notNull().default(""),
  establishment: text("establishment").notNull().default("001"),
  point: text("point").notNull().default("001"),
  sendMode: text("send_mode").$type<SendMode>().notNull().default("automatico"),
  sifenProduction: boolean("sifen_production").notNull().default(false),
  /** Apagado, nada sale hacia la DNIT */
  sifenSending: boolean("sifen_sending").notNull().default(false),
  /** Los tres, cifrados con CLAVE_SECRETOS */
  certificate: text("certificate"),
  certificatePassword: text("certificate_password"),
  csc: text("csc"),
  cscId: text("csc_id").notNull().default("0001"),
  /** Cómo figura el agua en el catálogo de la DNCP: va en cada renglón de una factura al Estado */
  dncpCode: text("dncp_code").notNull().default("83101501-000"),
}, (t) => [check("settings_single", sql`${t.id} = 1`), check("settings_logo", sql`length(${t.logo}) <= 600000`)])

export const users = pgTable("users", {
  id: id(),
  username: text("username").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").$type<Role>().notNull(),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: at("locked_until"),
})

export const sessions = pgTable("sessions", {
  /** El resumen: con una copia de la base no se puede entrar */
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  expiresAt: at("expires_at").notNull(),
}, (t) => [index("sessions_user").on(t.userId)])

/** Quién hizo qué. Solo se agregan filas. */
export const auditLog = pgTable("audit_log", {
  id: id(),
  userId: integer("user_id").references(() => users.id),
  action: text("action").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
}, (t) => [index("audit_log_action").on(t.action, t.id)])

/** Próximos números que no son fiscales: cuentas y recibos */
export const counters = pgTable("counters", { name: text("name").primaryKey(), value: integer("value").notNull() })

export const zones = pgTable("zones", { id: id(), name: text("name").notNull().unique() })
export const categories = pgTable("categories", { id: id(), name: text("name").notNull().unique() })

export const plans = pgTable("plans", {
  id: id(),
  name: text("name").notNull().unique(),
  categoryId: integer("category_id").notNull().references(() => categories.id),
  /** Sin medidor se paga siempre el importe fijo */
  metered: boolean("metered").notNull(),
  active: boolean("active").notNull().default(true),
})

/** Lo que vale un plan desde un período. Lo ya facturado conserva su precio. */
export const planRates = pgTable("plan_rates", {
  id: id(),
  planId: integer("plan_id").notNull().references(() => plans.id),
  fromPeriod: period("from_period").notNull(),
  amount: gs("amount").notNull(),
  includedM3: m3("included_m3").notNull().default(0),
  excessPrice: gs("excess_price").notNull().default(0),
  minimumUse: text("minimum_use").$type<MinimumUse>().notNull().default("general"),
  /** Solo si el plan tiene su propio mínimo */
  minimumM3: m3("minimum_m3").notNull().default(0),
  minimumAmount: gs("minimum_amount").notNull().default(0),
}, (t) => [
  unique("plan_rates_period").on(t.planId, t.fromPeriod), check("plan_rates_from", isPeriod(t.fromPeriod)),
  check("plan_rates_positive", sql`${t.amount} >= 0 and ${t.includedM3} >= 0 and ${t.excessPrice} >= 0 and ${t.minimumM3} >= 0 and ${t.minimumAmount} >= 0`),
])

/** El consumo mínimo general, también desde un período */
export const minimumRates = pgTable("minimum_rates", {
  id: id(),
  fromPeriod: period("from_period").notNull().unique(),
  enabled: boolean("enabled").notNull(),
  mode: text("mode").$type<MinimumMode>().notNull(),
  m3: m3("m3").notNull(),
  amount: gs("amount").notNull(),
}, (t) => [check("minimum_rates_from", isPeriod(t.fromPeriod)), check("minimum_rates_positive", sql`${t.m3} >= 0 and ${t.amount} >= 0`)])

/** Todo lo que se cobra además del agua: conexión nueva, medidor, reconexión, multas… */
export const fees = pgTable("fees", {
  id: id(),
  name: text("name").notNull().unique(),
  amount: gs("amount").notNull(),
  tax: text("tax").$type<FeeTax>().notNull().default("regimen"),
  /** Si entra en la base de la tasa ERSSAN: solo el servicio regulado */
  erssan: boolean("erssan").notNull().default(false),
  billing: text("billing").$type<FeeBilling>().notNull().default("mensual"),
  /** Una multa nunca va en la factura mensual (Reglamento de Calidad, art. 77) */
  fine: boolean("fine").notNull().default(false),
  moment: text("moment").$type<FeeMoment>(),
  active: boolean("active").notNull().default(true),
}, (t) => [check("fees_amount", sql`${t.amount} >= 0`), check("fees_fine", sql`not ${t.fine} or (${t.billing} = 'aparte' and not ${t.erssan})`), check("fees_unpaid", sql`${t.moment} is distinct from 'mora' or ${t.fine}`)])

export const customers = pgTable("customers", {
  id: id(),
  name: text("name").notNull(),
  ruc: text("ruc"),
  dv: smallint("dv"),
  /** Sin RUC: tipo y número de su documento. Puede faltar todo. */
  identityType: smallint("identity_type"),
  identity: text("identity"),
  kind: text("kind").$type<CustomerKind>().notNull().default("fisica"),
  /** Solo del Estado: el código que la DNCP le dio a la contratación, y su fecha */
  procurement: text("procurement").notNull().default(""),
  procurementOn: day("procurement_on"),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("customers_ruc").on(t.ruc).where(sql`ruc is not null`), uniqueIndex("customers_identity").on(t.identityType, t.identity).where(sql`identity is not null`),
  check("customers_document", sql`(${t.ruc} is null) = (${t.dv} is null) and (${t.identity} is null) = (${t.identityType} is null) and (${t.ruc} is null or ${t.identity} is null)`),
  check("customers_state", sql`(${t.kind} <> 'estado' or ${t.ruc} is not null) and (${t.procurement} = '' or (${t.kind} = 'estado' and ${t.procurementOn} is not null))`),
])

/** La cuenta de un socio: tiene su número, su plan y su deuda. */
export const connections = pgTable("connections", {
  id: id(),
  number: integer("number").notNull().unique(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  zoneId: integer("zone_id").notNull().references(() => zones.id),
  planId: integer("plan_id").notNull().references(() => plans.id),
  /** El plan sin medidor que tenía: durante dos períodos paga lo que sea menor (Reglamento de Calidad, art. 69) */
  previousPlanId: integer("previous_plan_id").references(() => plans.id),
  meteredSince: period("metered_since"),
  address: text("address").notNull(),
  /** Cómo encontrarla */
  reference: text("reference").notNull().default(""),
  meterNumber: text("meter_number"),
  status: text("status").$type<ConnectionStatus>().notNull(),
  /** Desde qué período se factura todos los meses; vacío mientras no está conectada */
  billedFrom: period("billed_from"),
  /** Lo último que se leyó de verdad */
  lastReading: m3("last_reading").notNull().default(0),
  lastReadOn: day("last_read_on"),
  /** Lo que marcó el medidor anterior y falta facturar */
  pendingM3: m3("pending_m3").notNull().default(0),
  /** Cuándo firmó el contrato quien es titular ahora */
  contractOn: day("contract_on"),
  createdAt: createdAt(),
}, (t) => [
  index("connections_customer").on(t.customerId), index("connections_zone").on(t.zoneId, t.number), index("connections_status").on(t.status),
  uniqueIndex("connections_meter").on(t.meterNumber).where(sql`status <> 'baja'`), check("connections_reading", sql`${t.lastReading} >= 0 and ${t.pendingM3} >= 0`),
])

/** Lo que una conexión paga todos los meses además del agua */
export const connectionServices = pgTable("connection_services", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  feeId: integer("fee_id").notNull().references(() => fees.id),
  fromPeriod: period("from_period").notNull(),
  /** El último que se cobra; vacío, sin límite */
  untilPeriod: period("until_period"),
}, (t) => [index("connection_services_connection").on(t.connectionId), check("connection_services_period", sql`${isPeriod(t.fromPeriod)} and (${t.untilPeriod} is null or ${t.untilPeriod} >= ${t.fromPeriod})`)])

/** Lo que le pasó a una conexión, para verlo en su cuenta */
export const serviceEvents = pgTable("service_events", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  kind: text("kind").$type<ServiceEventKind>().notNull(),
  note: text("note").notNull().default(""),
  happenedOn: day("happened_on").notNull(),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("service_events_connection").on(t.connectionId, t.id)])

export const meterChanges = pgTable("meter_changes", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  changedOn: day("changed_on").notNull(),
  oldMeter: text("old_meter"),
  /** Vacía si estaba averiado y no se pudo leer */
  finalReading: m3("final_reading"),
  newMeter: text("new_meter"),
  initialReading: m3("initial_reading").notNull(),
  /** Sin dato, en el primer medidor y en los cambios de antes de que se preguntara */
  cause: text("cause").$type<MeterCause>(),
  reason: text("reason").notNull(),
  /** La liquidación que se le presenta al socio que lo destruyó, con esos precios: queda para facturar hasta que tenga su factura o se deje sin efecto */
  charge: jsonb("charge").$type<{ feeId: number; amount: number }[]>(),
  documentId: integer("document_id").references(() => documents.id),
  waivedOn: day("waived_on"),
  waivedReason: text("waived_reason"),
  requestId: uuid("request_id").unique(),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("meter_changes_connection").on(t.connectionId), check("meter_changes_charge", sql`${t.charge} is null or ${t.cause} = 'destruido'`), check("meter_changes_settled", sql`${t.documentId} is null or ${t.waivedOn} is null`)])

/** Un mes de facturación. Hay uno solo abierto para cargar lecturas. */
export const periods = pgTable("periods", {
  period: period("period").primaryKey(),
  startsOn: day("starts_on").notNull(),
  endsOn: day("ends_on").notNull(),
  closedAt: at("closed_at"),
  createdAt: createdAt(),
}, (t) => [check("periods_period", isPeriod(t.period)), check("periods_days", sql`${t.startsOn} <= ${t.endsOn}`), uniqueIndex("periods_open").on(sql`(closed_at is null)`).where(sql`closed_at is null`)])

export const readings = pgTable("readings", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  period: period("period").notNull().references(() => periods.period),
  previous: m3("previous").notNull(),
  previousOn: day("previous_on"),
  /** El que se leyó: puede cambiarse antes de facturar */
  meterNumber: text("meter_number"),
  /** Vacía si no se pudo leer. En un estimado por medidor averiado, lo que marcaba el nuevo. */
  current: m3("current"),
  /** Lo que había marcado un medidor que se cambió */
  carried: m3("carried").notNull().default(0),
  /** Lo que corresponde a este período: si antes hubo períodos estimados, lo que marcó el medidor se reparte con ellos */
  m3: m3("m3").notNull(),
  estimateReason: text("estimate_reason").$type<EstimateReason>(),
  /** Consumo real de un período estimado, cuando después se pudo leer */
  realM3: m3("real_m3"),
  /** Un estimado que ya no se corrige: su diferencia ya se facturó o se devolvió, o el medidor estaba averiado */
  settled: boolean("settled").notNull().default(false),
  /** La factura o la nota de crédito que llevó esa diferencia */
  adjustedBy: integer("adjusted_by").references((): AnyPgColumn => documents.id),
  readOn: day("read_on").notNull(),
  /** La factura que la cobró */
  documentId: integer("document_id").references((): AnyPgColumn => documents.id),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  unique("readings_period").on(t.connectionId, t.period), index("readings_by_period").on(t.period), index("readings_document").on(t.documentId).where(sql`document_id is not null`), index("readings_adjusted").on(t.adjustedBy).where(sql`adjusted_by is not null`),
  check("readings_estimated", sql`${t.current} is not null or ${t.estimateReason} is not null`), check("readings_m3", sql`${t.m3} >= 0 and ${t.carried} >= 0 and (${t.realM3} is null or ${t.realM3} >= 0)`),
])

/** Aranceles que esperan la próxima factura mensual */
export const charges = pgTable("charges", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  feeId: integer("fee_id").notNull().references(() => fees.id),
  note: text("note").notNull().default(""),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: gs("unit_price").notNull(),
  documentId: integer("document_id").references((): AnyPgColumn => documents.id),
  voidedAt: at("voided_at"),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("charges_connection").on(t.connectionId), index("charges_document").on(t.documentId).where(sql`document_id is not null`), check("charges_amount", sql`${t.quantity} > 0 and ${t.unitPrice} >= 0`)])

/** La numeración es propia de cada timbrado: al cambiarlo arranca otra. */
export const documentCounters = pgTable("document_counters", {
  documentType: smallint("document_type").notNull(),
  timbrado: text("timbrado").notNull(),
  establishment: text("establishment").notNull(),
  point: text("point").notNull(),
  lastNumber: integer("last_number").notNull(),
}, (t) => [primaryKey({ columns: [t.documentType, t.timbrado, t.establishment, t.point] })])

/** Un comprobante fiscal. Lo emitido no se modifica: se corrige con una nota o se cancela. */
export const documents = pgTable("documents", {
  id: id(),
  documentType: smallint("document_type").notNull(),
  purpose: text("purpose").$type<DocumentPurpose>().notNull(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  /** El mes que factura; vacío si no es la mensual */
  period: period("period").references(() => periods.period),
  /** Solo en una multa por falta de pago: con la factura de qué mes salió */
  withPeriod: period("with_period").references(() => periods.period),
  stage: text("stage").$type<BillStage>().notNull().default("normal"),
  /** La factura que corrige una nota */
  relatedDocumentId: integer("related_document_id").references((): AnyPgColumn => documents.id),
  /** Motivo de una nota, con los códigos de SIFEN */
  reason: smallint("reason"),
  timbrado: text("timbrado").notNull(),
  establishment: text("establishment").notNull(),
  point: text("point").notNull(),
  number: integer("number").notNull(),
  cdc: text("cdc").notNull().unique(),
  securityCode: text("security_code").notNull(),
  issuedAt: at("issued_at").notNull(),
  /** Vacío si se cobró en el momento */
  dueOn: day("due_on"),
  cashMethod: text("cash_method").$type<PaymentMethod>(),
  customerName: text("customer_name").notNull(),
  customerRuc: text("customer_ruc"),
  customerIdentityType: smallint("customer_identity_type"),
  customerIdentity: text("customer_identity"),
  /** Lo que se paga: la suma de las líneas menos el redondeo */
  total: gs("total").notNull(),
  /** Lo que se descuenta para poder pagarla en efectivo (SEDECO) */
  rounding: gs("rounding").notNull().default(0),
  vat: gs("vat").notNull(),
  taxed: gs("taxed").notNull(),
  exonerated: gs("exonerated").notNull(),
  exempt: gs("exempt").notNull(),
  erssanBase: gs("erssan_base").notNull(),
  erssan: gs("erssan").notNull(),
  /** Lo que ya se debía al emitirla: un dato, no parte del total */
  previousBalance: gs("previous_balance").notNull().default(0),
  appliedCredit: gs("applied_credit").notNull().default(0),
  detail: jsonb("detail").$type<BillDetail>().notNull(),
  requestId: uuid("request_id").unique(),
  userId: integer("user_id").references(() => users.id),
  status: text("status").$type<DocumentStatus>().notNull().default("pendiente"),
  /** XML firmado tal como se imprime y se transmite: no se vuelve a generar */
  signedXml: text("signed_xml"),
  qrUrl: text("qr_url"),
  /** Último intento de envío: reserva el documento para que no salga dos veces a la vez */
  sentAt: at("sent_at"),
  batchNumber: text("batch_number"),
  sifenMessage: text("sifen_message"),
  approvedAt: at("approved_at"),
}, (t) => [
  uniqueIndex("documents_number").on(t.timbrado, t.documentType, t.establishment, t.point, t.number),
  uniqueIndex("documents_monthly").on(t.connectionId, t.period).where(sql`purpose = 'mensual' and status not in ('cancelado', 'inutilizado')`),
  index("documents_connection").on(t.connectionId, t.id), index("documents_status").on(t.status), index("documents_issued").on(t.issuedAt), index("documents_period").on(t.period),
  index("documents_related").on(t.relatedDocumentId).where(sql`related_document_id is not null`), index("documents_with_period").on(t.withPeriod).where(sql`with_period is not null`),
  check("documents_monthly_period", sql`(${t.purpose} = 'mensual') = (${t.period} is not null)`), check("documents_stage", sql`${t.stage} = 'normal' or ${t.purpose} = 'mensual'`), check("documents_total", sql`${t.total} > 0 and ${t.rounding} between 0 and 49 and ${t.total} + ${t.rounding} = ${t.taxed} + ${t.exonerated} + ${t.exempt}`),
])

export const documentLines = pgTable("document_lines", {
  id: id(),
  documentId: integer("document_id").notNull().references(() => documents.id),
  kind: text("kind").$type<LineKind>().notNull(),
  description: text("description").notNull(),
  /** En metros cúbicos o por unidad */
  unit: text("unit").$type<"m3" | "uni">().notNull(),
  quantity: integer("quantity").notNull(),
  /** Con el IVA incluido */
  unitPrice: gs("unit_price").notNull(),
  total: gs("total").notNull(),
  tax: text("tax").$type<TaxKind>().notNull(),
  vat: gs("vat").notNull(),
  /** Si entró en la base de la tasa ERSSAN */
  erssan: boolean("erssan").notNull(),
  fine: boolean("fine").notNull().default(false),
  feeId: integer("fee_id").references(() => fees.id),
  /** En una nota, la línea de la factura que corrige */
  invoiceLineId: integer("invoice_line_id").references((): AnyPgColumn => documentLines.id),
}, (t) => [index("document_lines_document").on(t.documentId), index("document_lines_invoice").on(t.invoiceLineId).where(sql`invoice_line_id is not null`), check("document_lines_total", sql`${t.quantity} > 0 and ${t.total} = ${t.quantity} * ${t.unitPrice}`)])

/** Todo lo que pasó con la DNIT: envíos, consultas y eventos. Solo se agregan filas. */
export const documentEvents = pgTable("document_events", {
  id: id(),
  documentId: integer("document_id").references(() => documents.id),
  cdc: text("cdc"),
  kind: text("kind").$type<EventKind>().notNull(),
  outcome: text("outcome").$type<EventOutcome>().notNull(),
  message: text("message").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("document_events_document").on(t.documentId, t.id)])

/** Rangos que la DNIT aceptó como no utilizados */
export const voidedRanges = pgTable("voided_ranges", {
  id: id(),
  documentType: smallint("document_type").notNull(),
  timbrado: text("timbrado").notNull(),
  establishment: text("establishment").notNull(),
  point: text("point").notNull(),
  firstNumber: integer("first_number").notNull(),
  lastNumber: integer("last_number").notNull(),
  reason: text("reason").notNull(),
  userId: integer("user_id").notNull().references(() => users.id),
  createdAt: createdAt(),
})

/** Lo que se debe. Sale de una factura, de una nota de débito, o es de antes de usar el sistema. */
export const receivables = pgTable("receivables", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  kind: text("kind").$type<ReceivableKind>().notNull(),
  documentId: integer("document_id").unique().references(() => documents.id),
  reference: text("reference").notNull(),
  issuedOn: day("issued_on").notNull(),
  dueOn: day("due_on").notNull(),
  total: gs("total").notNull(),
  /** Qué parte es tasa ERSSAN: es lo primero que se cubre al cobrar */
  erssan: gs("erssan").notNull(),
  paid: gs("paid").notNull().default(0),
  /** Desde qué día corre la mora que falta facturar */
  lateFrom: day("late_from").notNull(),
  /** Mora de lo que ya se pagó tarde, que va en la próxima factura */
  lateAccrued: gs("late_accrued").notNull().default(0),
  /** Desde cuándo ya no le corresponde multa por falta de pago, y la factura que se la cobró, si la hubo. No se borra: una factura la lleva una sola vez. */
  finedOn: day("fined_on"),
  finedBy: integer("fined_by").references(() => documents.id),
  voidedAt: at("voided_at"),
}, (t) => [
  index("receivables_connection").on(t.connectionId, t.dueOn), index("receivables_owed").on(t.dueOn).where(sql`paid < total and voided_at is null`),
  check("receivables_paid", sql`${t.paid} between 0 and ${t.total}`), check("receivables_erssan", sql`${t.erssan} between 0 and ${t.total}`), check("receivables_late", sql`${t.lateAccrued} >= 0`),
])

export const payments = pgTable("payments", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  /** Número de recibo; vacío si es un saldo a favor de antes de usar el sistema */
  receipt: integer("receipt").unique(),
  amount: gs("amount").notNull(),
  method: text("method").$type<PaymentOrigin>().notNull(),
  reference: text("reference").notNull().default(""),
  paidAt: at("paid_at").notNull(),
  /** Lo que dice el recibo: no cambia aunque después se mueva la cuenta */
  detail: jsonb("detail").$type<ReceiptDetail>().notNull(),
  /** La factura al contado que se cobró al emitirla */
  documentId: integer("document_id").references(() => documents.id),
  requestId: uuid("request_id").unique(),
  userId: integer("user_id").references(() => users.id),
  voidedAt: at("voided_at"),
  voidReason: text("void_reason"),
}, (t) => [index("payments_connection").on(t.connectionId, t.id), index("payments_paid").on(t.paidAt), check("payments_amount", sql`${t.amount} > 0`), check("payments_receipt", sql`(${t.receipt} is null) = (${t.method} = 'anterior')`)])

/**
 * Qué cobro cubrió qué deuda. Solo se agregan filas: lo que se deshace entra en negativo, con su fecha.
 * La suma de `erssan` de un mes es lo que hay que depositar.
 */
export const allocations = pgTable("allocations", {
  id: id(),
  paymentId: integer("payment_id").notNull().references(() => payments.id),
  receivableId: integer("receivable_id").notNull().references(() => receivables.id),
  amount: gs("amount").notNull(),
  erssan: gs("erssan").notNull(),
  at: at("at").notNull(),
}, (t) => [index("allocations_payment").on(t.paymentId), index("allocations_receivable").on(t.receivableId), index("allocations_at").on(t.at)])

export const cutoffNotices = pgTable("cutoff_notices", {
  id: id(),
  connectionId: integer("connection_id").notNull().references(() => connections.id),
  /** La factura de desconexión con la que se avisó; vacío si el aviso se hizo aparte */
  documentId: integer("document_id").references(() => documents.id),
  issuedOn: day("issued_on").notNull(),
  /** Desde qué día se puede cortar */
  cutOn: day("cut_on").notNull(),
  invoices: smallint("invoices").notNull(),
  /** Esas facturas vencidas y su mora a ese día: es lo que habilita el corte */
  debt: gs("debt").notNull(),
  late: gs("late").notNull().default(0),
  /** Lo demás que debe vencido, en un aviso aparte: multas, trabajos y notas de débito. No cuenta para cortar. */
  others: gs("others").notNull().default(0),
  /** Cuando se pagó, se cortó o se dejó sin efecto */
  closedOn: day("closed_on"),
  userId: integer("user_id").references(() => users.id),
}, (t) => [index("cutoff_notices_connection").on(t.connectionId), index("cutoff_notices_document").on(t.documentId).where(sql`document_id is not null`), uniqueIndex("cutoff_notices_open").on(t.connectionId).where(sql`closed_on is null`)])

export const erssanDeposits = pgTable("erssan_deposits", {
  id: id(),
  /** El mes de los cobros que se depositan */
  month: period("month").notNull(),
  amount: gs("amount").notNull(),
  depositedOn: day("deposited_on").notNull(),
  reference: text("reference").notNull(),
  requestId: uuid("request_id").unique(),
  userId: integer("user_id").references(() => users.id),
  voidedAt: at("voided_at"),
}, (t) => [index("erssan_deposits_month").on(t.month), check("erssan_deposits_amount", sql`${t.amount} > 0`), check("erssan_deposits_period", isPeriod(t.month))])

export const accounts = pgTable("accounts", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  kind: text("kind").$type<AccountKind>().notNull(),
  /** Las que usa el sistema en sus asientos; las demás son para los manuales */
  key: text("key").$type<AccountKey>().unique(),
  active: boolean("active").notNull().default(true),
})

export const journalEntries = pgTable("journal_entries", {
  id: id(),
  date: day("date").notNull(),
  kind: text("kind").$type<EntryKind>().notNull(),
  concept: text("concept").notNull(),
  documentId: integer("document_id").references(() => documents.id),
  paymentId: integer("payment_id").references(() => payments.id),
  depositId: integer("deposit_id").references(() => erssanDeposits.id),
  /** Solo si es un saldo de antes de usar el sistema: lo demás se encuentra por su comprobante */
  receivableId: integer("receivable_id").references(() => receivables.id),
  /** El asiento que anula */
  reversesId: integer("reverses_id").unique().references((): AnyPgColumn => journalEntries.id),
  requestId: uuid("request_id").unique(),
  userId: integer("user_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("journal_entries_date").on(t.date, t.id), index("journal_entries_document").on(t.documentId).where(sql`document_id is not null`), index("journal_entries_payment").on(t.paymentId).where(sql`payment_id is not null`)])

export const journalLines = pgTable("journal_lines", {
  id: id(),
  entryId: integer("entry_id").notNull().references(() => journalEntries.id),
  accountId: integer("account_id").notNull().references(() => accounts.id),
  debit: gs("debit").notNull().default(0),
  credit: gs("credit").notNull().default(0),
}, (t) => [index("journal_lines_entry").on(t.entryId), index("journal_lines_account").on(t.accountId), check("journal_lines_side", sql`${t.debit} >= 0 and ${t.credit} >= 0 and (${t.debit} = 0) <> (${t.credit} = 0)`)])

/** Un arqueo: el efectivo que se contó, contra lo que decían los libros. No se corrige ni se borra: si se contó mal, se hace otro. */
export const cashCounts = pgTable("cash_counts", {
  id: id(),
  countedAt: at("counted_at").notNull(),
  detail: jsonb("detail").$type<CashDetail>().notNull(),
  counted: gs("counted").notNull(),
  /** Lo que decían los libros antes de contar */
  expected: gs("expected").notNull(),
  /** El último asiento que abarca, contando el de su diferencia: los que siguen son del próximo */
  upTo: integer("up_to").notNull(),
  /** El asiento de la diferencia, si la hubo */
  entryId: integer("entry_id").unique().references(() => journalEntries.id),
  note: text("note").notNull().default(""),
  requestId: uuid("request_id").notNull().unique(),
  userId: integer("user_id").references(() => users.id),
}, (t) => [check("cash_counts_counted", sql`${t.counted} >= 0`), check("cash_counts_entry", sql`(${t.entryId} is null) = (${t.counted} = ${t.expected})`)])
