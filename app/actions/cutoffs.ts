"use server"

import { z } from "zod"
import { staff } from "@/lib/domain/labels"
import { run } from "@/lib/run-action"
import { cancelNotice, cutService, issueNotices, reconnect } from "@/lib/services/cutoffs"
import { chosenFees, day, id, optionalText, requiredReason } from "@/lib/validation"

type Values = Record<string, string>

/** Devuelve los avisos hechos, para imprimirlos */
export async function issueNoticesAction(connectionIds: number[], deliveredOn: string) {
  return run(staff, (user) => issueNotices(user, { connectionIds: z.array(id).min(1).max(500).parse(connectionIds), day: day.parse(deliveredOn) }))
}
export async function cancelNoticeAction(connectionId: number, values: Values) {
  return run(staff, (user) => cancelNotice(user, { connectionId: id.parse(connectionId), reason: requiredReason(values.reason) }))
}
export async function cutServiceAction(connectionId: number, values: Values) {
  return run(staff, (user) => cutService(user, { connectionId: id.parse(connectionId), day: day.parse(values.day), fees: chosenFees(values) }))
}
export async function reconnectAction(connectionId: number, values: Values) {
  return run(staff, (user) => reconnect(user, { connectionId: id.parse(connectionId), day: day.parse(values.day), reason: optionalText(500).parse(values.reason), fees: chosenFees(values) }))
}
