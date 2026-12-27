"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { accountKindLabels, bookkeepers, type AccountKind } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { run } from "@/lib/run-action"
import { saveAccount, saveEntry, voidEntry } from "@/lib/services/bookkeeping"
import { registerDeposit, voidDeposit } from "@/lib/services/erssan"
import { context, day, id, money, number, optionalNumber, optionalText, period, picked, requiredReason, rowsOf, text } from "@/lib/validation"

type Values = Record<string, string>

export async function registerDepositAction(month: string, values: Values, save: SaveContext) {
  return run(bookkeepers, (user) => {
    const { requestId, confirmed } = context.parse(save)
    return registerDeposit(user, { requestId, month: period.parse(month), ...z.object({ amount: number(money), depositedOn: day, from: z.enum(["caja", "banco"]), reference: optionalText(80) }).parse(values) }, confirmed)
  })
}
export async function voidDepositAction(depositId: number, values: Values) {
  return run(bookkeepers, (user) => voidDeposit(user, { depositId: id.parse(depositId), reason: requiredReason(values.reason) }))
}

const kind = z.enum(Object.keys(accountKindLabels) as [AccountKind, ...AccountKind[]])
const account = z.object({ code: text(1, 20).regex(/^\d+(\.\d+)*$/), name: text(3, 80), kind, active: z.enum(["si", "no"]).transform((value) => value === "si") })
export async function saveAccountAction(accountId: number | null, values: Values) {
  return run(bookkeepers, (user) => saveAccount(user, { ...(accountId !== null && { id: id.parse(accountId) }), ...account.parse(values) }))
}

const entry = z.object({ date: day, concept: text(3, 200) })
const side = optionalNumber(money).transform((amount) => amount ?? 0)
export async function saveEntryAction(values: Values, save: SaveContext) {
  return run(bookkeepers, (user) => saveEntry(user, {
    requestId: context.parse(save).requestId, ...entry.parse(values),
    lines: rowsOf(values, "cuenta").map(({ key, value }) => ({ accountId: picked.parse(value), debit: side.parse(values[`debe-${key}`] ?? ""), credit: side.parse(values[`haber-${key}`] ?? "") })),
  }))
}
/** Un gasto o un traspaso, sin hablar de debe y haber: en qué se usó y de dónde salió */
export async function saveMoveAction(values: Values, save: SaveContext) {
  return run(bookkeepers, (user) => {
    const { toId, fromId, amount, ...head } = entry.extend({ toId: picked, fromId: picked, amount: number(money) }).parse(values)
    if (toId === fromId) throw new AppError("Elegí dos cuentas distintas: en qué se usó y de dónde salió")
    if (!amount) throw new AppError("Escribí el importe")
    return saveEntry(user, { requestId: context.parse(save).requestId, ...head, lines: [{ accountId: toId, debit: amount, credit: 0 }, { accountId: fromId, debit: 0, credit: amount }] })
  })
}
export async function voidEntryAction(entryId: number, values: Values) {
  return run(bookkeepers, (user) => voidEntry(user, { entryId: id.parse(entryId), reason: requiredReason(values.reason) }))
}
