import { addDays, daysBetween, localDate, localDateTime } from "@/lib/domain/dates"
import type { BillDetail } from "@/lib/domain/bill"
import { checkData, exemption, lineCode, signatureTime } from "@/lib/domain/fiscal"
import { isCompany } from "@/lib/domain/identity"
import { INVOICE, type PaymentMethod, type TaxKind } from "@/lib/domain/labels"
import { periodName } from "@/lib/domain/periods"
import { catalogCode, readProcurement } from "@/lib/domain/procurement"
import { AppError } from "@/lib/errors"
import type { DocumentDetail } from "@/lib/services/document-queries"
import { missingData } from "@/lib/services/settings"
import { generator } from "./generator"

type Source = Pick<DocumentDetail, "document" | "junta" | "lines" | "cash" | "related">

/** Códigos de SIFEN: forma de pago (E606), unidad de medida y cómo se afecta el IVA (E731) */
const paymentCodes: Record<PaymentMethod, number> = { efectivo: 1, cheque: 2, tarjeta: 3, transferencia: 5, qr: 21 }
const ADVANCE = 11
const units = { m3: 110, uni: 77 }
const taxes: Record<TaxKind, { ivaTipo: number; ivaProporcion: number; iva: number }> = {
  gravado: { ivaTipo: 1, ivaProporcion: 100, iva: 10 }, exonerado: { ivaTipo: 2, ivaProporcion: 0, iva: 0 }, exento: { ivaTipo: 3, ivaProporcion: 0, iva: 0 },
}
/** Una factura de todos los meses es una operación cíclica; las demás se hacen en persona. */
const CYCLIC = 6, IN_PERSON = 1

const clean = (text: string) => text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim()
/** SIFEN pide nombres de al menos cuatro letras */
const named = (text: string) => clean(text).padEnd(4, ".")

function readingText({ meter, reading }: BillDetail) {
  if (!reading) return null
  const { previous, current, carried, m3, estimated } = reading
  return `Medidor ${meter ?? "sin número"}. ${estimated ? "Consumo estimado" : `Lectura anterior ${previous}, actual ${current}. Consumo`}: ${m3} m3${carried ? `, con ${carried} del medidor anterior` : ""}`
}

/** Tipo de operación (D202): con una empresa, con una persona o con el Estado */
const B2B = 1, B2C = 2, B2G = 3
const toState = ({ detail }: Source["document"]) => detail.procurement !== undefined

function buyer(document: Source["document"]) {
  const { customerRuc, customerIdentity, customerIdentityType, customerName } = document
  if (customerRuc) {
    const company = isCompany(customerRuc), state = toState(document)
    return { contribuyente: true, ruc: customerRuc, razonSocial: named(customerName), tipoOperacion: state ? B2G : company ? B2B : B2C, tipoContribuyente: company || state ? 2 : 1, pais: "PRY" }
  }
  const common = { contribuyente: false, tipoOperacion: B2C, pais: "PRY" }
  return customerIdentity ? { ...common, razonSocial: named(customerName), documentoTipo: customerIdentityType, documentoNumero: customerIdentity } : { ...common, razonSocial: "Sin Nombre", documentoTipo: 5, documentoNumero: "0" }
}

/** Mientras la junta no carga el código de la contratación: sin ese grupo la DNIT rechaza una factura al Estado (códigos 1400 y 1402). */
const UNKNOWN = { modality: "11", entity: "11111", year: "11", sequence: "1111111" }
/** De qué contratación es una factura al Estado */
function contract({ detail: { procurement }, issuedAt }: Source["document"]) {
  const found = procurement ? readProcurement(procurement.code) : null, { modality, entity, year, sequence } = found ?? UNKNOWN
  return { modalidad: modality, entidad: entity, año: year, secuencia: sequence, fecha: found ? procurement!.on : addDays(-1, issuedAt) }
}
/** Cómo figura en el catálogo de la DNCP lo que se le vende */
function catalogued(text: string) {
  const code = catalogCode(text)
  if (!code) throw new AppError("Para facturarle al Estado falta en Ajustes el código del agua en el catálogo de la DNCP, como 83101501-001")
  return { codigoNivelGeneral: code.general, codigoNivelEspecifico: code.specific }
}

/** Al contado, a crédito, o pagada con lo que el socio ya tenía a favor */
function condition({ document, cash }: Source) {
  const { total, cashMethod, appliedCredit, issuedAt, dueOn } = document
  const paid = (tipo: number, monto: number, more = {}) => ({ tipo, monto, moneda: "PYG", cambio: 0, ...more })
  if (cashMethod) {
    const check = cashMethod === "cheque" ? checkData(cash?.reference ?? "") : null
    if (cashMethod === "cheque" && !check) throw new AppError("Falta el número del cheque o el banco")
    return { tipo: 1, entregas: [paid(paymentCodes[cashMethod], total, { ...(cashMethod === "tarjeta" && { infoTarjeta: { tipo: 99, tipoDescripcion: "Otra tarjeta", medioPago: 1 } }), ...(check && { infoCheque: { numeroCheque: check.number, banco: clean(check.bank) } }) })] }
  }
  const entregas = appliedCredit ? [paid(ADVANCE, appliedCredit)] : [], days = daysBetween(localDate(issuedAt), dueOn!)
  return appliedCredit === total ? { tipo: 1, entregas } : { tipo: 2, credito: { tipo: 1, plazo: `${days} ${days === 1 ? "día" : "días"}` }, entregas }
}

/** Lo propio de una factura. El saldo anterior va informado en su campo: no forma parte del total. */
function invoiceData(source: Source) {
  const { document, junta } = source, { period, dueOn, previousBalance, exonerated, detail: { account, cycle } } = document, observacion = readingText(document.detail)
  return {
    factura: { presencia: period ? CYCLIC : IN_PERSON }, condicion: condition(source), ...(toState(document) && { dncp: contract(document) }), ...(observacion && { observacion: clean(observacion) }), ...(exonerated && { descripcion: clean(exemption(junta.vatRuling)) }),
    sectorAdicional: { numeroContrato: account, ...(dueOn && { vencimientoPago: dueOn }), ...(period && { ciclo: periodName(period) }), ...(cycle && { inicioCiclo: cycle.from, finCiclo: cycle.to }), ...(previousBalance && { saldoAnterior: previousBalance }) },
  }
}

export async function buildXml(source: Source): Promise<string> {
  const { document, junta, lines, related } = source, missing = missingData(junta), dncp = toState(document) ? catalogued(junta.dncpCode) : null
  if (missing.length) throw new AppError(`Falta completar en Ajustes: ${missing.join(", ")}`)
  if (document.timbrado !== junta.timbrado) throw new AppError(`Es del timbrado ${document.timbrado}, que ya no está en Ajustes: para firmarlo hay que volver a ponerlo, con su fecha de inicio`)
  const district = generator.getDistrito(junta.districtCode), department = generator.getDepartamento(junta.departmentCode)
  const params = {
    version: 150, ruc: `${junta.ruc}-${junta.dv}`, razonSocial: named(junta.legalName), nombreFantasia: named(junta.name),
    actividadesEconomicas: [{ codigo: junta.activityCode, descripcion: clean(junta.activityName) }],
    timbradoNumero: document.timbrado, timbradoFecha: junta.timbradoStart, tipoContribuyente: junta.taxpayerType,
    establecimientos: [{
      codigo: document.establishment, direccion: clean(junta.address), numeroCasa: String(junta.houseNumber), departamento: junta.departmentCode, departamentoDescripcion: department?.descripcion,
      distrito: junta.districtCode, distritoDescripcion: district?.descripcion, ciudad: junta.cityCode, ciudadDescripcion: junta.cityName, telefono: junta.phone, email: junta.email,
    }],
  }
  const data = {
    tipoDocumento: document.documentType, establecimiento: document.establishment, punto: document.point, numero: String(document.number).padStart(7, "0"), codigoSeguridadAleatorio: document.securityCode,
    // 2: prestación de servicios
    fecha: localDateTime(document.issuedAt), tipoEmision: 1, tipoTransaccion: 2, tipoImpuesto: 1, moneda: "PYG", cliente: buyer(document),
    ...(document.documentType === INVOICE ? invoiceData(source) : { notaCreditoDebito: { motivo: document.reason }, documentoAsociado: { formato: 1, cdc: related!.cdc } }),
    items: lines.map((line) => ({ codigo: lineCode(line), descripcion: clean(line.description), unidadMedida: units[line.unit], cantidad: line.quantity, precioUnitario: line.unitPrice, descuento: 0, ...taxes[line.tax], ...(dncp && { dncp }) })),
  }
  // Sin redondeo: la biblioteca calcularía el suyo, que no cuenta lo que ya se debía. Va el de la factura, más abajo
  const generated: string = await generator.generateXMLDE(params, data, { redondeoSedeco: false, test: false, sum0_000001SuffixBeforeToFixed: false }).catch((error: Error) => { throw new AppError(`El XML no cumple las reglas de SIFEN: ${error.message}`) })
  // La biblioteca deja vacíos los opcionales que no se informan, y el esquema no lo permite
  const xml = generated.replace(/<(\w+)\s*\/>|<(\w+)><\/\2>/g, "")
    // Pone la hora del servidor, que en AWS es UTC: SIFEN espera la de Paraguay
    .replace(/<dFecFirma>[^<]*</, `<dFecFirma>${signatureTime()}<`)
    .replace(/<dRedon>[^<]*</, `<dRedon>${document.rounding}<`).replace(/<dTotGralOpe>[^<]*</, `<dTotGralOpe>${document.total}<`)
  // La DNIT rechaza el que no cumple total = suma de las líneas − redondeo
  const amounts = { dTotOpe: document.total + document.rounding, dRedon: document.rounding, dTotGralOpe: document.total }
  for (const [name, amount] of Object.entries(amounts)) if (!xml.includes(`<${name}>${amount}</${name}>`)) throw new AppError("Los importes del XML no coinciden con los del comprobante")
  // El CDC ya está impreso en la factura: el XML no puede llevar otro
  if (!xml.includes(`Id="${document.cdc}"`)) throw new AppError("El CDC del XML no coincide con el del comprobante: revisá si cambiaron los datos de la junta en Ajustes")
  return xml
}
