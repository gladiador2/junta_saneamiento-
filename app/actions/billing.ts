"use server"

import { after } from "next/server"
import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { staff } from "@/lib/domain/labels"
import { ask, run } from "@/lib/run-action"
import { issueBills, issueSeparate } from "@/lib/services/billing"
import { openPeriod, undoPeriod, updatePeriodDays } from "@/lib/services/closing"
import { syncDocuments } from "@/lib/services/transmission"
import { context, day, id, method, money, number, optionalText, period, picked, rowsOf } from "@/lib/validation"

type Values = Record<string, string>
const days = { startsOn: day, endsOn: day }

export async function openPeriodAction(values: Values, { confirmed }: SaveContext) {
  return run(staff, (user) => openPeriod(user, z.object({ period, ...days }).parse(values), confirmed === true))
}
export async function updatePeriodDaysAction(values: Values, { confirmed }: SaveContext) {
  return run(staff, (user) => updatePeriodDays(user, z.object(days).parse(values), confirmed === true))
}
export async function undoPeriodAction() {
  return run(staff, (user) => undoPeriod(user))
}

/** Cuántas se emiten por pedido: así contesta en pocos segundos y se ve el avance. */
const batch = z.object({ period, connectionIds: z.array(id).min(1).max(50), dueOn: day, confirmed: z.boolean() })
/** Una tanda. No actualiza las pantallas: lo hace quien la pide, al terminar todas. */
export async function issueBillsAction(input: z.infer<typeof batch>) {
  return ask(staff, async (user) => {
    const { confirmed, ...bills } = batch.parse(input), { documentIds: _printed, ...result } = await issueBills(user, bills, confirmed)
    return result
  })
}

/** Una factura que no es la del mes: conexión nueva, multa u otro servicio */
export async function issueSeparateAction(connectionId: number, values: Values, save: SaveContext) {
  return run(staff, async (user) => {
    const { requestId, confirmed } = context.parse(save)
    const lines = rowsOf(values, "cantidad").map(({ key, value }) => ({ feeId: picked.parse(key), quantity: number(z.int().min(1).max(999)).parse(value), amount: number(money).parse(values[`importe-${key}`] ?? ""), note: optionalText(120).parse(values[`detalle-${key}`]) }))
    const cash = values.condition === "contado" ? z.object({ method, reference: optionalText(80) }).parse(values) : null
    const documentId = await issueSeparate(user, { requestId, connectionId: id.parse(connectionId), lines, cash, dueOn: cash ? null : z.object({ dueOn: day }).parse(values).dueOn }, confirmed)
    after(() => syncDocuments({ documentId }))
    return documentId
  })
}
