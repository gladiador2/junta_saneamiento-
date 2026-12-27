import { lookupRucAction } from "@/app/actions/members"
import type { Field } from "@/components/quick-form"
import { addDays, localDate } from "@/lib/domain/dates"
import { documentOptions, identityFields, NO_IDENTITY, RUC, type Identified } from "@/lib/domain/identity"
import { customerKindLabels, DAMAGE_DAYS, meterCauseLabels, type CustomerKind, type MeterCause } from "@/lib/domain/labels"
import { formatGs } from "@/lib/domain/money"
import { periodName, shiftPeriod, startingPeriod } from "@/lib/domain/periods"

type Condition = [string, ...string[]]
export type PlanOption = { id: number; name: string; metered: boolean; active: boolean }
type Person = Identified & { name: string; kind: CustomerKind; procurement: string; procurementOn: string | null; phone: string; email: string }

/** Trae la razón social de la DNIT. Va después de `documentNumber`; hace falta el certificado de la junta. */
export const rucLookup = (...when: Condition[]): Field => ({ name: "lookup", label: "Traer el nombre de la DNIT", type: "lookup", from: "documentNumber", find: lookupRucAction, when })

/** De quién es la cuenta para la DNIT: qué es, si es contribuyente y con qué documento */
function documentFields(lookup: boolean, person: Person | undefined, when: Condition[]): Field[] {
  const document = person && identityFields(person), others = documentOptions.filter(([type]) => type !== RUC), numbered = others.filter(([type]) => type !== NO_IDENTITY).map(([type]) => String(type))
  const private_: Condition = ["kind", "fisica", "juridica"], state: Condition = ["kind", "estado"], taxpayer: Condition = ["taxpayer", "si"], other: Condition = ["taxpayer", "no"]
  // Al Estado no se le pregunta: siempre es contribuyente. El casillero del RUC es el mismo, con otra condición
  const ruc = (...conditions: Condition[]): Field[] => [
    { name: "documentNumber", label: "RUC", value: person?.ruc ? document?.number : undefined, placeholder: "80012345-6", help: "Con el dígito verificador", when: [...when, ...conditions] },
    ...(lookup ? [rucLookup(...when, ...conditions)] : []),
  ]
  return [
    { name: "kind", label: "Tipo de socio", value: person?.kind, options: Object.entries(customerKindLabels), help: "Escuelas, municipalidades y hospitales son del Estado", when },
    { name: "taxpayer", label: "¿Es contribuyente?", value: person?.ruc ? "si" : "no", options: [["no", "No: no tiene RUC"], ["si", "Sí: tiene RUC"]], when: [...when, private_] },
    { name: "documentType", label: "Documento", value: person?.ruc ? 1 : document?.type ?? 1, options: others, when: [...when, private_, other] },
    { name: "documentNumber", label: "Número", value: person?.ruc ? undefined : document?.number, placeholder: "4.125.890", when: [...when, private_, other, ["documentType", ...numbered]] },
    ...ruc(private_, taxpayer), ...ruc(state),
    { name: "procurement", label: "Código de contratación", value: person?.procurement, optional: true, placeholder: "CD-12001-26-152345", help: "El que da la DNCP a su contrato: la DNIT lo pide en cada factura al Estado", when: [...when, state] },
    { name: "procurementOn", label: "Fecha del código", type: "date", value: person?.procurementOn ?? "", max: localDate(new Date()), optional: true, when: [...when, state] },
  ]
}

export function personFields(lookup: boolean, person?: Person, ...when: Condition[]): Field[] {
  return [
    ...documentFields(lookup, person, when),
    { name: "name", label: "Nombre o razón social", value: person?.name, wide: true, placeholder: "Ej. María González", when },
    { name: "phone", label: "Teléfono", type: "tel", value: person?.phone, optional: true, placeholder: "0981 123 456", when },
    { name: "email", label: "Correo", type: "email", value: person?.email, optional: true, when },
  ]
}

/** El titular: alguien nuevo, o quien ya tiene otra conexión */
export const holderFields = (lookup: boolean): Field[] => [
  { name: "holder", label: "Titular", options: [["nuevo", "Alguien que todavía no está en el padrón"], ["padron", "Alguien que ya está en el padrón"]], wide: true },
  { name: "customerId", label: "Persona", type: "search", url: "/buscar/socios", wide: true, placeholder: "Nombre, cédula o RUC", when: ["holder", "padron"] },
  ...personFields(lookup, undefined, ["holder", "nuevo"]),
]

export const placeFields = (zones: { id: number; name: string }[], place?: { zoneId: number; address: string; reference: string }): Field[] => [
  { name: "zoneId", label: "Barrio o zona", value: place?.zoneId, options: zones.map((zone) => [zone.id, zone.name]) },
  { name: "address", label: "Dirección", value: place?.address },
  { name: "reference", label: "Referencia", value: place?.reference, optional: true, wide: true, placeholder: "Casa amarilla, frente a la escuela" },
]

/** El medidor, para arreglar lo que se cargó mal. Su lectura, solo mientras siga siendo la de arranque. */
export const meterCorrection = ({ meterNumber, lastReading }: { meterNumber: string | null; lastReading: number }, starting: boolean): Field[] => [
  { name: "meterNumber", label: "N.º de medidor", value: meterNumber ?? "", help: "Para corregirlo. Si se puso otro, va por «Cambiar medidor»", wide: !starting },
  ...(starting ? [{ name: "lastReading", label: "Lectura de arranque", type: "number" as const, unit: "m³", value: lastReading, help: "Desde acá se cuenta su primer consumo" }] : []),
]

export const planOptions = (plans: PlanOption[]): [number, string][] => plans.map(({ id, name, metered }) => {
  const kind = metered ? "con medidor" : "sin medidor"
  return [id, name.toLowerCase().includes(kind) ? name : `${name} · ${kind}`]
})
const metersOf = (plans: PlanOption[]): Condition => ["planId", ...plans.filter((plan) => plan.metered).map((plan) => String(plan.id))]

/** Desde qué mes se puede facturar algo nuevo: el que está abierto o los que siguen */
export const nextPeriods = (open: string | undefined, months = 3): [string, string][] => Array.from({ length: months }, (_, at) => shiftPeriod(startingPeriod(open, localDate(new Date())), at)).map((period) => [period, periodName(period)])

const meterFields = (when?: Condition[]): Field[] => [
  { name: "meterNumber", label: "N.º de medidor", placeholder: "AQU-04829", when },
  { name: "initialReading", label: "Lectura inicial", type: "number", unit: "m³", value: 0, when },
]

/** Con qué empieza a recibir agua */
export const activationFields = (open: string | undefined, metered: boolean, ...when: Condition[]): Field[] => [
  { name: "on", label: "Tiene agua desde", type: "date", value: localDate(new Date()), max: localDate(new Date()), when },
  { name: "billedFrom", label: "Se factura desde", options: nextPeriods(open), when },
  ...(metered ? meterFields(when) : []),
]

export const newConnectionFields = (plans: PlanOption[], zones: { id: number; name: string }[], open: string | undefined, lookup: boolean): Field[] => {
  const current = plans.filter((plan) => plan.active), ready: Condition = ["ready", "si"]
  return [
    ...holderFields(lookup),
    { name: "place", label: "La conexión", type: "heading" },
    ...placeFields(zones),
    { name: "planId", label: "Plan", options: planOptions(current) },
    { name: "number", label: "N.º de cuenta", type: "number", optional: true, help: "Vacío: el que sigue" },
    { name: "ready", label: "¿Ya tiene agua?", options: [["no", "No: hay que instalarla"], ["si", "Sí: está conectada"]], wide: true },
    ...activationFields(open, false, ready),
    ...meterFields([ready, metersOf(current)]),
  ]
}

export const installFields = (plans: PlanOption[]): Field[] => [
  { name: "planId", label: "Plan con medidor", options: planOptions(plans.filter((plan) => plan.metered && plan.active)), wide: true },
  ...meterFields(),
  { name: "installedOn", label: "Fecha de instalación", type: "date", value: localDate(new Date()), max: localDate(new Date()) },
]

const causes = Object.keys(meterCauseLabels) as MeterCause[]
/** El vencimiento que corresponde al facturarle un medidor destruido */
export const damageDue = (): Field => ({ name: "dueOn", label: "Vence el", type: "date", value: addDays(DAMAGE_DAYS), help: `${DAMAGE_DAYS} días (Reglamento de Calidad, art. 27)` })

/** `fees`: lo que se le cobra a quien destruyó su medidor */
export const meterChangeFields = ({ lastReading, meterNumber }: { lastReading: number; meterNumber: string | null }, fees: { id: number; name: string; amount: number }[]): Field[] => [
  { name: "cause", label: "Por qué se cambia", options: causes.map((cause) => [cause, meterCauseLabels[cause]]), wide: true },
  { name: "readable", label: "El medidor viejo", options: [["si", "Se pudo leer al sacarlo"], ["no", "No se puede leer"]], wide: true },
  { name: "finalReading", label: "Marcaba al sacarlo", type: "number", unit: "m³", placeholder: formatGs(lastReading), help: `La última lectura fue ${formatGs(lastReading)}. Lo que marcó de más va en la próxima factura.`, when: ["readable", "si"], wide: true },
  { name: "newMeter", label: "N.º del medidor nuevo", when: ["cause", ...causes.filter((cause) => cause !== "vuelta")] },
  { name: "newMeter", label: "N.º del medidor", value: meterNumber, when: ["cause", "vuelta"] },
  { name: "initialReading", label: "Marca al ponerlo", type: "number", unit: "m³", value: 0 },
  { name: "changedOn", label: "Fecha", type: "date", value: localDate(new Date()), max: localDate(new Date()) },
  { name: "reason", label: "Detalle", optional: true, wide: true, when: ["cause", ...causes.filter((cause) => cause !== "destruido" && cause !== "otro")] },
  { name: "reason", label: "Qué pasó", wide: true, when: ["cause", "destruido", "otro"] },
  { name: "cost", label: fees.length ? "Lo que paga el socio" : "Para cobrárselo, poné en uso en Aranceles uno que se proponga cuando el socio destruye el medidor", type: "heading", when: ["cause", "destruido"] },
  ...fees.map((fee): Field => ({ name: `importe-${fee.id}`, label: fee.name, type: "number", unit: "Gs.", value: fee.amount || null, optional: true, help: "Vacío, no se cobra", when: ["cause", "destruido"] })),
  ...(fees.length ? [
    { name: "charge", label: "Cómo se le cobra", options: [["ahora", "Facturarlo ahora, en una factura aparte"], ["despues", "Presentarle la liquidación y facturarlo cuando la acepte"]], wide: true, when: ["cause", "destruido"] },
    { ...damageDue(), when: [["cause", "destruido"], ["charge", "ahora"]] },
  ] satisfies Field[] : []),
]
