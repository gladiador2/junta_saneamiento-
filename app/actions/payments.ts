"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { staff, viewers } from "@/lib/domain/labels"
import { run } from "@/lib/run-action"
import { countCash } from "@/lib/services/cash"
import { registerPayment } from "@/lib/services/payments"
import { context, id, method, money, number, optionalText, picked, rowsOf } from "@/lib/validation"

export async function registerPaymentAction(connectionId: number, values: Record<string, string>, save: SaveContext) {
  return run(staff, (user) => registerPayment(user, { requestId: context.parse(save).requestId, connectionId: id.parse(connectionId), ...z.object({ amount: number(money), method, reference: optionalText(80) }).parse(values) }))
}

const pieces = number(z.int().min(0).max(1_000_000))
/** Cada `cantidad-20000` es cuántos había de ese billete o moneda, y `seen` lo que decían los libros en la pantalla */
export async function countCashAction(values: Record<string, string>, save: SaveContext) {
  return run(viewers, (user) => {
    const { requestId, confirmed } = context.parse(save)
    return countCash(user, { requestId, detail: Object.fromEntries(rowsOf(values, "cantidad").map(({ key, value }) => [picked.parse(key), pieces.parse(value)])), note: optionalText(300).parse(values.note), seen: z.coerce.number().int().parse(values.seen) }, confirmed)
  })
}
