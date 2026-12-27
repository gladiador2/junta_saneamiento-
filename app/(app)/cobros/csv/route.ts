import type { NextRequest } from "next/server"
import { csvRequest, csvResponse } from "@/lib/csv-response"
import { formatDateTime } from "@/lib/domain/dates"
import { accountCode, paymentLabels, viewers } from "@/lib/domain/labels"
import { everyPayment } from "@/lib/services/payments"
import { getSettings } from "@/lib/services/settings"

export async function GET(request: NextRequest) {
  const asked = await csvRequest(request, viewers)
  if (asked instanceof Response) return asked
  const [rows, { accountPrefix }] = await Promise.all([everyPayment(asked.range), getSettings()])
  return csvResponse(`cobros-${asked.range.fromText}-${asked.range.toText}`, [
    ["Recibo", "Fecha", "Cuenta", "Socio", "Forma de pago", "Comprobante", "Importe", "Anulado", "Cobró"],
    ...rows.map((row) => [row.receipt, formatDateTime(row.paidAt), accountCode(accountPrefix, row.number), row.customer, paymentLabels[row.method], row.reference, row.voidedAt ? 0 : row.amount, row.voidedAt ? "Sí" : "", row.user ?? ""]),
  ])
}
