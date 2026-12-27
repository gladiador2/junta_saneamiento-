import type { Field } from "@/components/quick-form"
import type { MinimumMode } from "@/lib/domain/labels"
import { feeBillingLabels, feeMomentLabels, feeTaxLabels, minimumUseLabels } from "@/lib/domain/labels"
import { formatM3, gs } from "@/lib/domain/money"
import { periodName, periodsBetween, shiftPeriod } from "@/lib/domain/periods"
import type { FeeRow, listMinimums, PlanRow } from "@/lib/services/catalog"

export type MinimumRow = Awaited<ReturnType<typeof listMinimums>>[number]
/** `period`: el que se está facturando o el que sigue. `start`: desde cuál conviene que rija un cambio. */
export type Moment = { period: string; start: string }

/** Desde cuándo rige un precio. El que ya está en uso se corrige eligiendo su mismo mes. */
const fromField = ({ period, start }: Moment, inForce?: string): Field => ({
  name: "fromPeriod", label: "Rige desde", value: start, wide: true, help: "Lo ya facturado no cambia",
  options: [...new Set([...(inForce ? [inForce] : []), ...periodsBetween(period, shiftPeriod(period, 12))])].map((option) => [option, option === inForce ? `${periodName(option)}: corregir el que rige ahora` : periodName(option)]),
})

/** De qué mínimo se trata: el que rige o, si se está por empezar a usar uno, ese */
export const minimumInUse = (minimums: MinimumRow[], period: string) => minimums.find((row) => row.fromPeriod <= period && row.enabled) ?? minimums.findLast((row) => row.fromPeriod > period && row.enabled) ?? null
export const minimumText = ({ mode, m3, amount }: { mode: MinimumMode; m3: number; amount: number }) => (mode === "piso" ? `${gs(amount)} hasta ${formatM3(m3)}` : gs(amount))

type Stored = PlanRow["stored"]
/** El mínimo de un plan. Como piso, sin medidor no hay contra qué compararlo. */
function minimumFields(general: MinimumRow | null, stored: Stored, metered: boolean | null): Field[] {
  const values = { use: stored?.minimumUse ?? "general", m3: stored?.minimumM3 ?? 0, amount: stored?.minimumAmount ?? 0 }
  if (!general || (general.mode === "piso" && metered === false)) return [{ name: "minimumUse", label: "", type: "hidden", value: values.use }, { name: "minimumM3", label: "", type: "hidden", value: values.m3 }, { name: "minimumAmount", label: "", type: "hidden", value: values.amount }]
  return [
    { name: "minimumUse", label: "Consumo mínimo", value: values.use, wide: true, options: [["general", `${minimumUseLabels.general}: ${minimumText(general)}`], ["propio", minimumUseLabels.propio], ["ninguno", minimumUseLabels.ninguno]] },
    { name: "minimumAmount", label: "Importe del mínimo", type: "number", unit: "Gs.", value: values.amount || null, when: ["minimumUse", "propio"] },
    ...(general.mode === "piso" ? [{ name: "minimumM3", label: "Cubre hasta", type: "number" as const, unit: "m³", value: values.m3 || null, when: ["minimumUse", "propio"] as [string, string] }] : []),
  ]
}

const meteredPrice = (stored: Stored, when?: [string, string]): Field[] => [
  { name: "includedM3", label: "m³ incluidos", type: "number", unit: "m³", value: stored?.includedM3, when, help: "Mientras no se pase, paga solo el plan básico" },
  { name: "excessPrice", label: "Excedente", type: "number", unit: "Gs.", value: stored?.excessPrice, when, help: "Por cada m³ que pase" },
]

export const rateFields = (plan: PlanRow, moment: Moment, general: MinimumRow | null): Field[] => [
  fromField(moment, plan.stored?.fromPeriod),
  { name: "amount", label: plan.metered ? "Plan básico" : "Importe por mes", type: "number", unit: "Gs.", value: plan.stored?.amount, wide: true },
  ...(plan.metered ? meteredPrice(plan.stored) : []),
  ...minimumFields(general, plan.stored, plan.metered),
]

type Category = { id: number; name: string }
const categoryField = (categories: Category[], value?: number): Field => ({ name: "categoryId", label: "Categoría", value, options: categories.map((category) => [category.id, category.name]) })

export const newPlanFields = (categories: Category[], moment: Moment, general: MinimumRow | null): Field[] => [
  { name: "name", label: "Nombre", placeholder: "Familiar" }, categoryField(categories),
  { name: "metered", label: "Cómo se cobra", options: [["si", "Con medidor: plan básico más el excedente"], ["no", "Sin medidor: un importe fijo por mes"]], wide: true },
  { name: "amount", label: "Importe por mes", type: "number", unit: "Gs.", wide: true, help: "Con medidor, es el plan básico" },
  ...meteredPrice(null, ["metered", "si"]),
  ...minimumFields(general, null, null),
  // Todavía no lo tiene nadie: puede regir desde el período que se está facturando
  fromField({ ...moment, start: moment.period }),
]
export const planFields = (plan: PlanRow, categories: Category[]): Field[] => [
  { name: "name", label: "Nombre", value: plan.name }, categoryField(categories, plan.categoryId),
  { name: "active", label: "Se ofrece para conexiones nuevas", type: "checkbox", value: plan.active, wide: true, help: "Si lo desactivás, quienes ya lo tienen lo siguen pagando" },
]

export const generalFields = (moment: Moment, inForce: MinimumRow | undefined): Field[] => [
  { name: "enabled", label: "¿La junta cobra un consumo mínimo?", value: inForce?.enabled === false ? "no" : "si", options: [["si", "Sí"], ["no", "No: cada uno paga solo su plan"]], wide: true },
  { name: "mode", label: "Cómo se aplica", value: inForce?.mode, options: [["piso", "Como piso: quien gasta poco paga solo el mínimo, en lugar del plan"], ["sumado", "Sumado: se agrega siempre al plan y al excedente"]], wide: true, when: ["enabled", "si"] },
  { name: "amount", label: "Importe", type: "number", unit: "Gs.", value: inForce?.amount || null, when: ["enabled", "si"] },
  { name: "m3", label: "Cubre hasta", type: "number", unit: "m³", value: inForce?.m3 || null, when: [["enabled", "si"], ["mode", "piso"]] },
  fromField(moment, inForce?.fromPeriod),
]

/** Lo del corte y la reconexión va con la factura del mes, y ahí no puede ir una multa; por falta de pago, en cambio, solo se cobra una multa */
const momentsOf = (fine: boolean) => Object.entries(feeMomentLabels).filter(([moment]) => (fine ? moment !== "corte" && moment !== "reconexion" : moment !== "mora"))

export const feeFields = (fee?: FeeRow): Field[] => [
  { name: "name", label: "Nombre", value: fee?.name, placeholder: "Conexión nueva", help: "Así sale en la factura" },
  { name: "amount", label: "Importe", type: "number", unit: "Gs.", value: fee?.amount, help: "Con 0, se escribe al cobrarlo" },
  { name: "fine", label: "Qué es", value: fee?.fine ? "si" : "no", options: [["no", "Un servicio"], ["si", "Una multa: se factura siempre aparte"]] },
  { name: "moment", label: "Cuándo se propone", value: fee?.moment, options: momentsOf(false), optional: true, when: ["fine", "no"], help: "Vacío: solo cuando alguien lo elija" },
  { name: "moment", label: "Cuándo se cobra", value: fee?.moment, options: momentsOf(true), optional: true, when: ["fine", "si"], help: "La que es por no pagar sale sola al emitir el mes. Vacío: solo cuando alguien la elija" },
  // Al cortar y al reconectar se suma siempre a la factura que sigue
  { name: "billing", label: "Cómo se cobra", value: fee?.billing ?? "aparte", options: Object.entries(feeBillingLabels), wide: true, when: [["fine", "no"], ["moment", "", "conexion"]], help: "Los que van con la factura del mes también se pueden cobrar todos los meses" },
  { name: "tax", label: "IVA", value: fee?.tax, options: Object.entries(feeTaxLabels), wide: true, help: "La exoneración es para el servicio de agua: preguntale a tu contador por los demás" },
  { name: "erssan", label: "Paga la tasa ERSSAN", type: "checkbox", value: fee?.erssan, wide: true, when: ["fine", "no"], help: "Solo el servicio regulado: no la conexión, el corte, la reconexión ni los medidores" },
  { name: "active", label: "Se usa", type: "checkbox", value: fee?.active ?? true, wide: true, help: "Si lo desactivás deja de ofrecerse. Quienes ya lo pagan todos los meses lo siguen pagando." },
]
