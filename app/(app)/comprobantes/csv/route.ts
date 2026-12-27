import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import { formatDateTime, formatDay } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { accountCode, documentStatusLabels, documentTitle, stageLabels, viewers, voidStatuses } from "@/lib/domain/labels"
import { periodName } from "@/lib/domain/periods"
import { everyDocument } from "@/lib/services/document-queries"
import { getSettings } from "@/lib/services/settings"
import { filtersOf } from "../filters"

/** Los mismos que muestra la lista con esos filtros. Sin elegir un período ni buscar nada, los emitidos este mes. */
export async function GET(request: NextRequest) {
  const asked = await csvRequest(request, viewers)
  if (asked instanceof Response) return asked
  const filter = filtersOf(Object.fromEntries(asked.params)), range = filter.period || filter.text ? undefined : asked.range
  const [rows, { accountPrefix }] = await Promise.all([everyDocument({ ...filter, range }), getSettings()])
  return csvResponse(`comprobantes-${filter.period ?? (range ? `${range.fromText}-${range.toText}` : "buscados")}`, [
    ["Tipo", "Número", "Fecha", "Cuenta", "Cliente", "RUC o documento", "Período", "Clase", "Vence", "Gravado 10 % (con IVA)", "IVA 10 %", "Exonerado", "Exento", "Redondeo", "Total", "De eso, tasa ERSSAN", "Estado", "CDC"],
    ...rows.map((row) => {
      const amount = (value: number) => (voidStatuses.includes(row.status) ? 0 : value)
      return [documentTitle(row.documentType), numberOf(row), formatDateTime(row.issuedAt), accountCode(accountPrefix, row.account), row.customer, row.ruc ?? row.identity ?? "", row.period ? periodName(row.period) : "", row.period ? stageLabels[row.stage] : "", row.dueOn ? formatDay(row.dueOn) : "", amount(row.taxed), amount(row.vat), amount(row.exonerated), amount(row.exempt), -amount(row.rounding) || 0, amount(row.total), amount(row.erssan), documentStatusLabels[row.status], { exact: row.cdc }]
    }),
  ])
}
