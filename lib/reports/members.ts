import { identification } from "@/lib/domain/identity"
import { connectionLabels, customerKindLabels, memberStatuses, type ConnectionStatus, type CustomerKind } from "@/lib/domain/labels"
import { monthDays, periodName } from "@/lib/domain/periods"
import { looksPublic } from "@/lib/domain/procurement"
import { reportsOf, yearTo, type Column, type ReportParams } from "@/lib/domain/report"
import { accountColumns, accountHref, accountsIn, eventColumns, eventsIn, gather, lastUntil, statusStory, type Account } from "./shared"

const report = reportsOf("socios")

const statuses: [ConnectionStatus, string][] = [["activa", "Activas"], ["cortada", "Cortadas"], ["suspendida", "Suspendidas"], ["solicitada", "Solicitadas"], ["baja", "De baja"]]
const byStatus = (label: string): Column<{ name: string; rows: Account[] }>[] => [
  [label, "text", (row) => row.name], ...statuses.map(([status, title]): Column<{ name: string; rows: Account[] }> => [title, "number", ({ rows }) => rows.filter((row) => row.status === status).length]), ["Total", "number", ({ rows }) => rows.length],
]
const isMember = ({ status }: Account) => memberStatuses.includes(status)

/** Lo que conviene completar: sin eso no se lo puede ubicar, o la DNIT puede rechazar su factura */
function missing({ person }: Account) {
  const { kind, name, ruc, identity, phone, email, procurement } = person
  return [!ruc && !identity && "documento", !phone && !email && "teléfono", kind === "estado" && !procurement && "código de contratación", kind !== "estado" && looksPublic(name) && "tipo de socio: parece una entidad del Estado"].filter(Boolean).join(", ")
}

export const members = [
  report({
    key: "padron", title: "Padrón de socios", detail: "Todas las cuentas que no se dieron de baja, con su documento, su plan y su medidor", filters: ["zona"], wide: true,
    rows: async ({ zoneId }: ReportParams) => (await accountsIn(zoneId)).filter((row) => row.status !== "baja"),
    href: accountHref,
    columns: [
      ["Cuenta", "account", (row) => row.number], ["Socio", "text", (row) => row.customer], ["Documento", "text", (row) => identification(row.person)], ["Teléfono", "code", (row) => row.person.phone], ["Zona", "text", (row) => row.zone],
      ["Dirección", "text", (row) => row.address], ["Plan", "text", (row) => row.plan], ["Medidor", "code", (row) => row.meterNumber], ["Estado", "text", (row) => connectionLabels[row.status]],
    ],
  }),
  report({ key: "socios-por-zona", title: "Conexiones por zona", detail: "Cuántas hay en cada zona, según cómo están", rows: async () => gather(await accountsIn(null), (row) => row.zone), columns: byStatus("Zona") }),
  report({ key: "socios-por-plan", title: "Conexiones por plan", detail: "Cuántas tienen cada plan, según cómo están", rows: async () => gather(await accountsIn(null), (row) => row.plan), columns: byStatus("Plan") }),
  report({
    key: "socios-por-tipo", title: "Socios por tipo", detail: "Personas, empresas y entidades del Estado, y cuántos son contribuyentes. Cada uno cuenta una vez, tenga las conexiones que tenga",
    rows: async () => {
      const people = [...new Map((await accountsIn(null)).filter(isMember).map((row) => [row.customerId, row.person])).values()]
      return (Object.keys(customerKindLabels) as CustomerKind[]).map((kind) => ({ kind, people: people.filter((person) => person.kind === kind) })).filter((row) => row.people.length)
    },
    columns: [
      ["Tipo", "text", (row) => customerKindLabels[row.kind]], ["Con RUC", "number", ({ people }) => people.filter((person) => person.ruc).length], ["Con otro documento", "number", ({ people }) => people.filter((person) => person.identity).length],
      ["Sin documento", "number", ({ people }) => people.filter((person) => !person.ruc && !person.identity).length], ["Total", "number", ({ people }) => people.length],
    ],
  }),
  report({
    key: "socios-mes-a-mes", title: "Socios mes a mes", detail: "Altas, bajas, cortes y reconexiones de doce meses, y cuántos socios había al terminar cada uno", filters: ["doce"], wide: true,
    rows: async ({ month }: ReportParams) => {
      const story = await statusStory(), first = story.reduce((least, row) => (row.on < least ? row.on : least), "9999").slice(0, 7)
      return yearTo(month).filter((at) => at >= first).map((at) => ({ at, during: story.filter((row) => row.on.startsWith(at)), after: [...lastUntil(story, monthDays(at).to).values()] }))
    },
    columns: [
      ["Mes", "text", (row) => periodName(row.at)], ["Altas", "number", ({ during }) => during.filter((row) => row.kind === "alta").length], ["Bajas", "number", ({ during }) => during.filter((row) => row.kind === "baja").length], ["Cortes", "number", ({ during }) => during.filter((row) => row.kind === "corte").length],
      ["Reconexiones", "number", ({ during }) => during.filter((row) => row.kind === "reconexion" || row.kind === "reactivacion").length], ["Suspensiones", "number", ({ during }) => during.filter((row) => row.kind === "suspension").length],
      ["Activas al cierre", "number", ({ after }) => after.filter((row) => row.status === "activa").length, false], ["Cortadas al cierre", "number", ({ after }) => after.filter((row) => row.status === "cortada").length, false], ["Suspendidas al cierre", "number", ({ after }) => after.filter((row) => row.status === "suspendida").length, false],
      ["Socios al cierre", "number", ({ after }) => after.filter((row) => memberStatuses.includes(row.status)).length, false],
    ],
    note: "En «Reconexiones» están también quienes volvieron después de una suspensión que habían pedido. Socios al cierre son las cuentas activas, cortadas y suspendidas.",
  }),
  report({ key: "altas", title: "Altas de conexiones", detail: "Las que empezaron a tener agua entre dos fechas", filters: ["rango"], rows: ({ range }: ReportParams) => eventsIn(range, ["alta"]), href: accountHref, columns: eventColumns("Observación") }),
  report({ key: "bajas-y-suspensiones", title: "Bajas y suspensiones", detail: "Quiénes dejaron el servicio entre dos fechas, por qué, y quiénes volvieron a tenerlo", filters: ["rango"], rows: ({ range }: ReportParams) => eventsIn(range, ["baja", "suspension", "reactivacion"]), href: accountHref, columns: eventColumns("Motivo", true) }),
  report({
    key: "inactivos", title: "Socios sin servicio", detail: "Las cuentas cortadas, suspendidas y de baja: desde cuándo, por qué y cuánto quedaron debiendo", filters: ["zona"],
    rows: async ({ zoneId, today }: ReportParams) => {
      const last = lastUntil(await statusStory(), today)
      return (await accountsIn(zoneId)).filter((row) => ["cortada", "suspendida", "baja"].includes(row.status)).map((row) => ({ ...row, last: last.get(row.id) }))
    },
    href: accountHref, columns: [...accountColumns, ["Estado", "text", (row) => connectionLabels[row.status]], ["Desde", "day", (row) => row.last?.on], ["Motivo", "text", (row) => row.last?.note], ["Debe", "number", (row) => row.owed || null]],
  }),
  report({
    key: "datos-incompletos", title: "Datos para completar", detail: "Socios sin documento o sin teléfono, y entidades del Estado a las que les falta algo para facturarles", filters: ["zona"],
    rows: async ({ zoneId }: ReportParams) => (await accountsIn(zoneId)).filter((row) => row.status !== "baja").map((row) => ({ ...row, missing: missing(row) })).filter((row) => row.missing),
    href: accountHref, columns: [...accountColumns, ["Falta", "text", (row) => row.missing]],
  }),
  report({
    key: "contratos", title: "Contratos firmados", detail: "Quiénes ya firmaron el contrato de adhesión y a quiénes les falta", filters: ["zona"],
    rows: async ({ zoneId }: ReportParams) => (await accountsIn(zoneId)).filter((row) => row.status !== "baja"),
    href: accountHref, columns: [
      ...accountColumns, ["Estado", "text", (row) => connectionLabels[row.status]], ["Firmado el", "day", (row) => row.contractOn],
      ["Contrato", "text", (row) => (row.contractOn ? "Firmado" : "Sin firmar"), (rows) => { const left = rows.filter((row) => !row.contractOn).length; return left ? `${left} sin firmar` : null }],
    ],
  }),
  report({ key: "cambios-de-titular", title: "Cambios de titular", detail: "Las cuentas que pasaron de un socio a otro entre dos fechas", filters: ["rango"], rows: ({ range }: ReportParams) => eventsIn(range, ["titular"]), href: accountHref, columns: eventColumns("Cambio") }),
  report({ key: "cambios-de-plan", title: "Cambios de plan", detail: "Las cuentas que pasaron de un plan a otro entre dos fechas", filters: ["rango"], rows: ({ range }: ReportParams) => eventsIn(range, ["plan"]), href: accountHref, columns: eventColumns("Cambio") }),
]
