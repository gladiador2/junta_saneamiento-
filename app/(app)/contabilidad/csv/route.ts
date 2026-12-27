import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import type { Cell } from "@/lib/domain/csv"
import { formatDay, localDate } from "@/lib/domain/dates"
import { accountCode, accountKindLabels, bookkeepers, documentStatusLabels, documentTitle, entryKindLabels, entryKinds, type EntryKind } from "@/lib/domain/labels"
import { periodName } from "@/lib/domain/periods"
import { choiceParam, idParam } from "@/lib/search-params"
import { accountLedger, listEntries, trialBalance } from "@/lib/services/bookkeeping"
import { erssanMonths } from "@/lib/services/erssan"
import { aging, salesBook } from "@/lib/services/reports"
import { getSettings } from "@/lib/services/settings"
import type { Range } from "../parts"

/** Un código como 1.1.01 Excel lo volvería una fecha */
const code = (value: string): Cell => ({ exact: value })

/** De a tandas y en el orden del libro: un año entero puede ser largo */
async function* journal(range: Range, kind: EntryKind | null): AsyncGenerator<Cell[][]> {
  yield [["Fecha", "Asiento", "Tipo", "Concepto", "Código", "Cuenta", "Debe", "Haber"]]
  for (let page = 1, more = true; more; page++) {
    const { rows, hasMore } = await listEntries({ range, kind, page, size: 500, oldestFirst: true })
    if (rows.length) yield rows.flatMap((row) => row.lines.map((line) => [formatDay(row.date), row.id, entryKindLabels[row.kind], row.concept, code(line.code), line.name, line.debit, line.credit]))
    more = hasMore
  }
}

export async function GET(request: NextRequest) {
  const asked = await csvRequest(request, bookkeepers)
  if (asked instanceof Response) return asked
  const { params, range } = asked, days = `${range.fromText}-${range.toText}`
  switch (params.get("seccion")) {
    case "erssan": {
      const rows = await erssanMonths(range.fromText.slice(0, 7), range.toText.slice(0, 7))
      return csvResponse("tasa-erssan", [["Mes", "Facturas cobradas", "Tasa", "Depositado", "Falta"], ...rows.map((row) => [periodName(row.month), row.collected, row.fee, row.deposited, row.left])])
    }
    case "diario": return csvResponse(`libro-diario-${days}`, journal(range, choiceParam(params.get("tipo") ?? undefined, entryKinds)))
    case "mayor": {
      const book = await accountLedger(idParam(params.get("cuenta") ?? undefined) ?? 0, range)
      if (!book) return new Response("Esa cuenta no existe", { status: 404 })
      return csvResponse(`libro-mayor-${book.account.code}-${days}`, [["Fecha", "Asiento", "Concepto", "Debe", "Haber", "Saldo deudor"], [formatDay(range.fromText), "", "Saldo anterior", "", "", book.opening], ...book.rows.map((row) => [formatDay(row.date), row.entryId, row.concept, row.debit, row.credit, row.balance])])
    }
    case "balance": {
      const { rows, totals } = await trialBalance(range)
      return csvResponse(`sumas-y-saldos-${days}`, [["Código", "Cuenta", "Tipo", "Saldo anterior", "Debe", "Haber", "Saldo deudor", "Saldo acreedor"], ...rows.map((row) => [code(row.code), row.name, accountKindLabels[row.kind], row.opening, row.debit, row.credit, Math.max(0, row.closing), Math.max(0, -row.closing)]), ["", "Totales", "", "", totals.debit, totals.credit, "", ""]])
    }
    case "ventas": {
      const { rows, totals } = await salesBook(range)
      return csvResponse(`libro-de-ventas-${days}`, [["Fecha", "Comprobante", "Número", "Timbrado", "CDC", "Estado", "Cliente", "Documento", "Gravado sin IVA", "IVA 10 %", "Exonerado", "Exento", "Redondeo", "Total"],
        ...rows.map((row) => [formatDay(row.day), documentTitle(row.documentType), row.number, row.timbrado, code(row.cdc), documentStatusLabels[row.status], row.customer, row.document, row.base, row.vat, row.exonerated, row.exempt, -row.rounding || 0, row.total]),
        ["", "", "", "", "", "", "Totales", "", totals.base, totals.vat, totals.exonerated, totals.exempt, -totals.rounding || 0, totals.total]])
    }
    case "antiguedad": {
      const [{ rows, totals }, { accountPrefix }] = await Promise.all([aging(), getSettings()]), amounts = (row: typeof totals) => [row.current, row.days30, row.days60, row.days90, row.older, row.total]
      return csvResponse(`deudas-${localDate(new Date())}`, [["Cuenta", "Socio", "Zona", "Sin vencer", "1 a 30 días", "31 a 60 días", "61 a 90 días", "Más de 90 días", "Total"], ...rows.map((row) => [accountCode(accountPrefix, row.number), row.customer, row.zone, ...amounts(row)]), ["", "Totales", "", ...amounts(totals)]])
    }
    default: return new Response("Esa planilla no existe", { status: 404 })
  }
}
