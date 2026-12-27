import { daysAfter, fullMonths } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { stageLabels } from "@/lib/domain/labels"
import { reportsOf, type ReportParams } from "@/lib/domain/report"
import { listCutoffs, type CutStage } from "@/lib/services/cutoffs"
import { billsOf, documentHref } from "./issued"
import { accountColumns, accountHref, accountsIn, eventColumns, eventsIn, lastUntil, statusStory } from "./shared"

const report = reportsOf("cortes")
const stages: Record<CutStage, string> = { avisar: "Para avisar", "en plazo": "Avisada, en plazo", cortar: "Para cortar", cortada: "Cortada" }
/** Cuántos meses cortada tiene que pasar para que se le pueda retirar el medidor (Reglamento de Calidad, art. 31) */
const REMOVAL_MONTHS = 6

export const cuts = [
  report({
    key: "situacion-de-cortes", title: "Situación de los cortes", detail: "Las cuentas que deben tanto como para cortarles, en qué paso está cada una, y las que ya están cortadas", filters: ["zona"], wide: true,
    rows: ({ today, zoneId }: ReportParams) => listCutoffs({ day: today, zoneId }), href: accountHref,
    columns: [
      ...accountColumns, ["Situación", "text", (row) => stages[row.stage]], ["Teléfono", "code", (row) => row.phone], ["Facturas vencidas", "number", (row) => row.invoices || null, false], ["Vencido", "number", (row) => row.overdue || null],
      ["Avisada el", "day", (row) => row.issuedOn], ["Se puede cortar desde", "day", (row) => row.cutOn],
    ],
  }),
  report({
    key: "orden-de-corte", title: "Lista para salir a cortar", detail: "Las que ya se pueden cortar, con su dirección y lugar para anotar la lectura", filters: ["zona"], wide: true,
    rows: async ({ today, zoneId }: ReportParams) => (await listCutoffs({ day: today, zoneId })).filter((row) => row.stage === "cortar"), href: accountHref,
    columns: [...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Medidor", "code", (row) => row.meterNumber], ["Vencido", "number", (row) => row.overdue], ["Lectura", "blank"], ["Cortada el", "blank"], ["Observaciones", "blank"]],
    note: "Antes de cortar hay que ver si no pagó después de imprimir la lista. El agua no se le niega a nadie: aunque se le corte, el socio puede retirarla de donde indique la junta.",
  }),
  report({
    key: "para-reconectar", title: "Para reconectar", detail: "Las cortadas que ya no deben nada vencido", filters: ["zona"], wide: true,
    rows: async ({ today, zoneId }: ReportParams) => {
      const last = lastUntil(await statusStory(), today)
      return (await listCutoffs({ day: today, zoneId })).filter((row) => row.stage === "cortada" && !row.overdue).map((row) => ({ ...row, since: last.get(row.connectionId)?.on }))
    },
    href: accountHref, columns: [...accountColumns, ["Dirección", "text", (row) => row.address], ["Referencia", "text", (row) => row.reference], ["Medidor", "code", (row) => row.meterNumber], ["Teléfono", "code", (row) => row.phone], ["Cortada desde", "day", (row) => row.since]],
    note: "La reconexión se hace dentro de las 24 horas de pedida (Reglamento de Calidad, art. 81).",
  }),
  report({ key: "cortes-y-reconexiones", title: "Cortes y reconexiones", detail: "Los que se hicieron entre dos fechas, cuánto debía cada uno y quién los cargó", filters: ["rango"], rows: ({ range }: ReportParams) => eventsIn(range, ["corte", "reconexion"]), href: accountHref, columns: eventColumns("Detalle", true) }),
  report({
    key: "cortadas-hace-seis-meses", title: "Cortadas hace más de seis meses", detail: "A estas la junta les puede retirar el medidor para que no se dañe", filters: ["zona"], wide: true,
    rows: async ({ today, zoneId }: ReportParams) => {
      const last = lastUntil(await statusStory(), today), yesterday = daysAfter(today, -1)
      return (await accountsIn(zoneId)).filter((row) => row.status === "cortada" && row.meterNumber).map((row) => ({ ...row, on: last.get(row.id)?.on ?? today })).filter((row) => fullMonths(row.on, yesterday) >= REMOVAL_MONTHS).map((row) => ({ ...row, months: fullMonths(row.on, today) }))
    },
    href: accountHref, columns: [...accountColumns, ["Dirección", "text", (row) => row.address], ["Medidor", "code", (row) => row.meterNumber], ["Cortada desde", "day", (row) => row.on], ["Meses", "number", (row) => row.months, false], ["Debe", "number", (row) => row.owed || null]],
    note: "Lo permite el Reglamento de Calidad (art. 31) cuando se cortó con un precinto en la válvula. En un corte definitivo se retira la conexión completa.",
  }),
  report({
    key: "avisos-en-la-factura", title: "Avisos en la factura del mes", detail: "A quiénes su factura les avisó que están por llegar al corte, o que ya se les puede cortar", filters: ["periodo", "zona"], wide: true,
    rows: async ({ period, zoneId }: ReportParams) => (await billsOf(period, zoneId)).filter((row) => row.stage !== "normal"), href: documentHref,
    columns: [
      ["Factura", "code", (row) => numberOf(row.own)], ...accountColumns, ["Aviso", "text", (row) => stageLabels[row.stage]], ["Facturas vencidas", "number", (row) => row.notice?.invoices, false], ["Vencido", "number", (row) => row.notice?.overdue], ["Interés", "number", (row) => row.notice?.late || null],
      ["Se puede cortar desde", "day", (row) => row.notice?.cut?.on],
    ],
    note: "Es lo que decía la factura al emitirse: lo que se pagó después no está descontado.",
  }),
]
