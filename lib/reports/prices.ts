import { feeBillingLabels, feeMomentLabels } from "@/lib/domain/labels"
import { formatM3, formatPercent, gs } from "@/lib/domain/money"
import { reportsOf, type ReportParams, type RowStyle } from "@/lib/domain/report"
import { generalMinimum, listFees, listPlans, type FeeRow } from "@/lib/services/catalog"
import { getSettings } from "@/lib/services/settings"

type Line = { name: string; detail?: string; amount?: number; extra?: number; style?: RowStyle; taxes?: string }
const feeLines = (title: string, fees: FeeRow[]): Line[] => (fees.length ? [{ name: title, style: "title" }, ...fees.map((fee) => ({ name: fee.name, detail: fee.moment ? feeMomentLabels[fee.moment] : feeBillingLabels[fee.billing], amount: fee.amount }))] : [])

/** Lo que cuesta cada cosa en un mes, como está cargado: los impuestos van en la nota. */
async function priceList({ period }: ReportParams): Promise<Line[]> {
  const [plans, general, fees, junta] = await Promise.all([listPlans(period), generalMinimum(period), listFees(), getSettings()]), used = fees.filter((fee) => fee.active)
  const vat = junta.vatRegime === "exonerada" ? "Exonerado de IVA" : junta.pricesIncludeVat ? "Con el IVA incluido" : "A estos precios se les suma el IVA de 10 %"
  return [
    { name: "Agua", style: "title", taxes: `${vat}.${junta.erssanRate ? ` Al agua se le suma la tasa ERSSAN, de ${formatPercent(junta.erssanRate)}.` : ""}` },
    ...plans.filter((plan) => plan.active && plan.rate).map((plan): Line => ({
      name: plan.name, amount: plan.rate!.amount, extra: plan.metered ? plan.rate!.excessPrice : undefined,
      detail: `${plan.category}, ${plan.metered ? `con medidor: hasta ${formatM3(plan.rate!.includedM3)}` : "importe fijo"}${plan.stored?.minimumUse === "propio" && plan.minimum ? `. Consumo mínimo propio: ${gs(plan.minimum.amount)}${plan.minimum.mode === "piso" ? ` hasta ${formatM3(plan.minimum.m3)}` : ""}` : ""}`,
    })),
    ...(general?.enabled ? [{ name: "Consumo mínimo", detail: general.mode === "piso" ? `Hasta ${formatM3(general.m3)}, en lugar del plan` : "Se suma al plan todos los meses", amount: general.amount }] : []),
    ...feeLines("Otros servicios", used.filter((fee) => !fee.fine)), ...feeLines("Multas", used.filter((fee) => fee.fine)),
  ]
}

export const prices = [
  reportsOf("facturacion")({
    key: "tarifario", title: "Tarifario", detail: "Los planes, los servicios y las multas con su precio, para exhibir en la oficina", filters: ["periodo"], rows: priceList, footer: false, style: (row) => row.style,
    columns: [["Concepto", "text", (row) => row.name], ["Detalle", "text", (row) => row.detail], ["Guaraníes", "number", (row) => row.amount], ["Por cada m³ de más", "number", (row) => row.extra]],
    note: ([first]) => first.taxes!,
  }),
]
