import { waterGuarantee } from "@/lib/domain/contract"
import { daysBetween, formatDateTime, formatDay, localDate } from "@/lib/domain/dates"
import { exemption, lineCode, numberOf, spacedCdc } from "@/lib/domain/fiscal"
import { buyerDocument } from "@/lib/domain/identity"
import { counted, CREDIT_NOTE, creditReasons, debitReasons, documentTypeLabels, INVOICE, paymentLabels, voidStatuses } from "@/lib/domain/labels"
import { costText, formatGs, formatM3, formatPercent, gs } from "@/lib/domain/money"
import { daysRange, periodName, shortPeriod } from "@/lib/domain/periods"
import { amountInWords } from "@/lib/domain/words"
import type { DocumentDetail } from "@/lib/services/document-queries"

/** Un dato con su nombre y cuántos de los cuatro lugares de su renglón ocupa */
export type Fact = [label: string, value: string, span?: 2]
/** La fecha o la aclaración va debajo del número. */
type Measure = [label: string, value: string, note: string]

/** «Nota de Crédito Electrónica», como la nombra la DNIT */
const official = (type: number) => documentTypeLabels[type].split(" ").map((word) => (word === "de" ? word : word[0].toUpperCase() + word.slice(1))).join(" ")
const DEBTS = 6

function factsOf({ document, cash, related }: DocumentDetail): Fact[] {
  const { documentType, detail, total, appliedCredit, reason } = document
  const operation: Fact[] = documentType === INVOICE
    ? [["Condición de venta", cash ? "Contado" : appliedCredit === total ? "Contado, con su saldo a favor" : "Crédito"], ...(cash ? [["Pago", `${paymentLabels[cash.method]}${cash.reference && ` (${cash.reference})`}`, 2] satisfies Fact] : [])]
    : [["Motivo", (documentType === CREDIT_NOTE ? creditReasons : debitReasons)[reason!]], ["Factura asociada", numberOf(related!)], ["CDC de la factura", spacedCdc(related!.cdc), 2]]
  return [
    ["Nombre o razón social", document.customerName, 2], buyerDocument(document) ?? ["RUC o cédula", "Sin informar"], ["Cuenta", detail.account],
    ["Dirección del servicio", `${detail.address}, ${detail.zone}`, 2], ...(detail.meter !== undefined ? [["Medidor", detail.meter ?? "Sin número"] satisfies Fact] : []), ...(detail.category ? [["Categoría", detail.category] satisfies Fact] : []),
    ["Fecha y hora de emisión", formatDateTime(document.issuedAt)], ["Moneda", "Guaraníes"], ...operation,
  ]
}

/** Qué pasa después con un consumo estimado (Reglamento de Calidad, art. 68) */
const estimateNotes = { pendiente: "Se ajusta cuando se pueda leer el medidor", sabido: "Es la parte de este mes en lo que marcó después", definitivo: "Es definitivo: no hay una lectura con qué corregirlo" }

/** El período facturado, sus lecturas y lo consumido antes */
function consumptionOf({ document: { period, detail: { cycle, reading, terms, history = [] } } }: DocumentDetail) {
  if (!period || !cycle) return null
  const read = reading && reading.current !== null ? reading.current - reading.previous + reading.carried : null
  const notes = reading && [
    reading.estimated && estimateNotes[reading.settled ?? "pendiente"], reading.carried > 0 && `Incluye ${formatM3(reading.carried)} del medidor anterior`,
    !reading.estimated && read !== null && read !== reading.m3 && `De los ${formatM3(read)} medidos desde la última lectura; el resto es de meses anteriores`,
  ].filter(Boolean).join(". ")
  const measures: Measure[] = reading
    ? [["Lectura anterior", formatGs(reading.previous), reading.previousOn ? formatDay(reading.previousOn) : ""], ["Lectura actual", reading.current === null ? "sin leer" : formatGs(reading.current), formatDay(reading.readOn)], [reading.estimated ? "Consumo estimado" : "Consumo", formatM3(reading.m3), notes || ""]]
    : [["Consumo", terms?.metered ? "Servicio cortado, sin lectura" : "Cuota fija, sin medidor", ""]]
  return {
    period: periodName(period), days: `${daysRange(cycle.from, cycle.to)} (${daysBetween(cycle.from, cycle.to) + 1} días)`, measures,
    history: terms?.metered ? [...history, ...(reading ? [{ period, m3: reading.m3 }] : [])].map((row) => ({ label: shortPeriod(row.period), m3: row.m3 })) : [],
  }
}

/** Lo que se le avisa a quien debe, arriba de todo. La de desconexión lleva lo que pide el Reglamento de Calidad (art. 81). */
function alertOf({ document: { stage, detail: { notice } } }: DocumentDetail) {
  if (stage === "normal" || !notice) return null
  const { invoices, overdue, late, limit, cut } = notice, owes = `Tiene ${counted(invoices, "factura vencida", "facturas vencidas")}: debe ${gs(overdue)}${late ? `, más ${gs(late)} de interés que va en esta factura` : ""}.`
  if (!cut) return { stage, title: "ÚLTIMO AVISO", lines: [`${owes} Con ${counted(limit, "factura vencida", "facturas vencidas")} se le puede cortar el servicio: pague lo vencido para evitarlo.`] }
  const from = `se le puede cortar el servicio desde el ${formatDay(cut.on)} (Reglamento de Calidad, art. 81)`, costs = [...cut.corte, ...cut.reconexion].map(costText).join(" · ")
  return {
    stage, title: "AVISO DE DESCONEXIÓN", lines: [
      `${owes} ${cut.days ? `Tiene ${counted(cut.days, "día", "días")} desde que recibe esta factura para pagar todo lo vencido. Si no paga, ${from}.` : `Ya se le avisó: si no paga todo lo vencido, ${from}.`}`,
      `${costs ? `Si se corta, se suman estos cargos: ${costs}. ` : ""}El servicio vuelve dentro de las 24 horas de pagar todo lo que debe.`,
      "Si el atraso se debe a una causa de la junta, avísenos dentro de las 24 horas de recibir esta factura.",
      ...(cut.waterAt ? [waterGuarantee(cut.waterAt)] : []),
    ],
  }
}

/** Cuánto hay que pagar en total. El saldo anterior se suma recién acá: ya se facturó con su IVA y su tasa. */
function paymentOf({ document: { documentType, issuedAt, total, dueOn, withPeriod, previousBalance, appliedCredit, detail: { debts = [] } } }: DocumentDetail) {
  if (!dueOn || appliedCredit === total) return null
  const issuedOn = localDate(issuedAt), unpaid = debts.filter((debt) => !debt.fine), fined = debts.filter((debt) => debt.fine), fines = fined.reduce((sum, debt) => sum + debt.owed, 0)
  const rows = ([[documentType === INVOICE ? "Esta factura" : "Esta nota", total], ["Saldo anterior", previousBalance - fines], ["Multas por falta de pago", fines], ["Saldo a favor", -appliedCredit]] satisfies [string, number][]).filter(([, amount]) => amount).map(([label, amount]) => [label, formatGs(amount)] as const)
  const list = unpaid.slice(0, DEBTS).map((debt) => `${debt.reference}, ${debt.dueOn < issuedOn ? "venció" : "vence"} el ${formatDay(debt.dueOn)}: ${gs(debt.owed)}`), others = unpaid.length - list.length
  // De las multas alcanza con cuáles son: cuánto suman está al lado, y lo demás lo dice cada una
  const finesText = fined.length ? [`Multas: ${fined.slice(0, DEBTS).map((debt) => debt.reference.replace("Multa ", "")).join(", ")}${fined.length > DEBTS ? ` y ${fined.length - DEBTS} más` : ""}`] : []
  return {
    rows, toPay: formatGs(total + previousBalance - appliedCredit), due: `Vence el ${formatDay(dueOn)}`,
    debts: [...list, ...(others > 0 ? [`y ${others} más`] : []), ...finesText], note: withPeriod ? `Ya está sumada en el total a pagar de la factura de ${periodName(withPeriod)}.` : previousBalance ? "El saldo anterior ya se facturó: no vuelve a pagar IVA ni tasa ERSSAN." : null,
  }
}

/** Lo que el Reglamento de Calidad (art. 76) pide informar además de los importes */
function infoOf({ document, junta, lines }: DocumentDetail, owes: boolean) {
  const { lateRate, lateGraceDays, cutInvoices, cutNoticeDays } = junta, { byMeter, reading, unpaidFine, notice } = document.detail, invoice = document.documentType === INVOICE, has = (kind: string) => lines.some((line) => line.kind === kind)
  const interest = lateRate ? ` Se suma un interés de ${formatPercent(lateRate)} anual por los días de atraso${lateGraceDays ? `, después de ${lateGraceDays} de gracia` : ""}, que va en la factura siguiente.` : "", fine = unpaidFine ? ` Por cada factura que quede sin pagar se cobra además una multa de ${gs(unpaidFine)}.` : ""
  // Al que ya se le avisa arriba no hace falta repetírselo
  const cut = notice ? "" : ` Con ${counted(cutInvoices, "factura vencida", "facturas vencidas")} se puede cortar el servicio${cutNoticeDays ? `, con un aviso de ${counted(cutNoticeDays, "día", "días")}` : ""}.`
  const law = [
    document.exonerated ? `${exemption(junta.vatRuling)}.` : "", has("tasa") ? "Tasa ERSSAN: Ley 1614/2000, art. 22." : "", has("mora") ? "Interés por pago fuera de término: Reglamento de Calidad, art. 78." : "",
  ].filter(Boolean).join(" ")
  const blocks: [string, string][] = [
    ["Dónde pagar", owes ? junta.paymentPlaces : ""],
    ["Si paga después del vencimiento", owes ? `Puede pagar en los mismos lugares.${interest}${fine}${cut}` : ""],
    ["Medidor nuevo", byMeter ? `Por los ${formatM3(reading!.m3)} que marcó su medidor, esta factura sería de ${gs(byMeter)}. En los dos primeros meses con medidor se cobra lo que ya pagaba, si es menos (Reglamento de Calidad, art. 69).` : ""],
    ["Consultas y reclamos", junta.claims],
    ["ERSSAN", invoice ? `Es el ente que regula y controla este servicio, y recibe los reclamos en segunda instancia. ${junta.erssanContact}`.trim() : ""],
    ["Normas que se aplican", law], ["Para tener en cuenta", invoice ? junta.invoiceMessage : ""],
  ]
  return blocks.filter(([, text]) => text)
}

/** Desde cuándo vale el timbrado: lo que se firmó manda sobre lo que hoy digan los ajustes. */
function stampStart({ document: { signedXml, timbrado }, junta }: DocumentDetail) {
  const day = /<dFeIniT>([^<]+)/.exec(signedXml ?? "")?.[1] ?? (timbrado === junta.timbrado ? junta.timbradoStart : "")
  return day ? formatDay(day) : "sin cargar"
}

/** Lo que dice un comprobante, para el PDF y para la pantalla. */
export function kudeContent(detail: DocumentDetail) {
  const { document, junta, lines } = detail, { status, signedXml, qrUrl } = document, name = official(document.documentType), test = qrUrl ? qrUrl.includes("/consultas-test/") : !junta.sifenProduction
  const payment = paymentOf(detail), column = (tax: (typeof lines)[number]["tax"], total: number) => formatGs(tax === "gravado" ? total : 0)
  return {
    name, title: `KuDE de ${name}`, number: numberOf(document), cdc: spacedCdc(document.cdc), status,
    legalName: junta.legalName,
    issuer: [junta.name.toLowerCase() !== junta.legalName.toLowerCase() && junta.name, junta.activityName, [junta.address, junta.cityName].filter(Boolean).join(", "), [junta.phone && `Tel. ${junta.phone}`, junta.email].filter(Boolean).join(" · ")].filter(Boolean) as string[],
    fiscal: [`RUC: ${junta.ruc}-${junta.dv}`, `Timbrado N.º ${document.timbrado}`, `Inicio de vigencia: ${stampStart(detail)}`],
    alert: alertOf(detail), facts: factsOf(detail), consumption: consumptionOf(detail),
    /** Código, descripción, unidad, cantidad, precio, descuento, exentas, 5 % y 10 % */
    rows: lines.map((line) => [lineCode(line), line.description, line.unit === "m3" ? "m³" : "UNI", formatGs(line.quantity), formatGs(line.unitPrice), "0", formatGs(line.tax === "gravado" ? 0 : line.total), "0", column(line.tax, line.total)]),
    subtotals: [formatGs(document.exonerated + document.exempt), "0", formatGs(document.taxed)], rounding: document.rounding ? formatGs(-document.rounding) : null,
    total: gs(document.total), words: amountInWords(document.total), vat: `5 %: 0 · 10 %: ${formatGs(document.vat)} · Total: ${formatGs(document.vat)}`,
    payment, info: infoOf(detail, payment !== null),
    consult: `Consulte la validez de esta ${name} con el número de CDC impreso abajo en:`, url: `https://ekuatia.set.gov.py/consultas${test ? "-test" : ""}/`, qrUrl,
    notice: "Este documento es una representación gráfica de un documento electrónico (XML)",
    correction: "Si su documento electrónico presenta algún error, podrá solicitar la modificación dentro de las 72 horas siguientes de la emisión de este comprobante.",
    warning: voidStatuses.includes(status) ? "COMPROBANTE CANCELADO: SIN VALIDEZ" : status === "rechazado" ? "RECHAZADO POR LA DNIT: SIN VALIDEZ" : !signedXml ? "Sin firmar: no tiene validez fiscal" : status !== "aprobado" ? "Este comprobante todavía no lo aprobó la DNIT" : test ? "Emitido en ambiente de prueba: sin validez fiscal" : null,
  }
}
export type Kude = ReturnType<typeof kudeContent>
export const kudeColumns = ["Código", "Descripción", "Unid.", "Cant.", "Precio", "Desc.", "Exentas", "5 %", "10 %"]
