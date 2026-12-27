"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { adminOnly } from "@/lib/domain/labels"
import { run } from "@/lib/run-action"
import { createPlan, removePlanRate, saveFee, saveMinimum, savePlan, savePlanRate } from "@/lib/services/catalog"
import { checkbox, cubic, id, money, number, period, picked, text } from "@/lib/validation"

type Values = Record<string, string>

const yes = z.enum(["si", "no"]).transform((value) => value === "si")
/** Los casilleros que no se ven no llegan: sin medidor no hay m³, y sin mínimo propio no hay importe */
const orZero = <T extends z.ZodType<unknown, number>>(schema: T) => number(schema).optional().transform((value) => Number(value ?? 0))
const name = text(2, 80)
const rate = z.object({ fromPeriod: period, amount: number(money), includedM3: orZero(cubic), excessPrice: orZero(money), minimumUse: z.enum(["general", "propio", "ninguno"]), minimumM3: orZero(cubic), minimumAmount: orZero(money) })

export async function createPlanAction(values: Values) {
  return run(adminOnly, (user) => createPlan(user, rate.extend({ name, categoryId: picked, metered: yes }).parse(values)))
}
export async function updatePlanAction(planId: number, metered: boolean, values: Values) {
  return run(adminOnly, (user) => savePlan(user, { id: id.parse(planId), metered: z.boolean().parse(metered), ...z.object({ name, categoryId: picked, active: checkbox }).parse(values) }))
}
export async function savePlanRateAction(planId: number, values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, (user) => savePlanRate(user, { planId: id.parse(planId), ...rate.parse(values) }, confirmed === true))
}
export async function removePlanRateAction(rateId: number) {
  return run(adminOnly, (user) => removePlanRate(user, id.parse(rateId)))
}

export async function saveMinimumAction(values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, (user) => saveMinimum(user, z.object({ fromPeriod: period, enabled: yes, mode: z.enum(["piso", "sumado"]).default("piso"), m3: orZero(cubic), amount: orZero(money) }).parse(values), confirmed === true))
}

const fee = z.object({ name, amount: number(money), fine: yes, moment: z.union([z.literal("").transform(() => null), z.enum(["conexion", "corte", "reconexion", "mora", "medidor"])]), billing: z.enum(["mensual", "aparte"]).default("mensual"), tax: z.enum(["regimen", "gravado", "exento"]), erssan: checkbox, active: checkbox })
export async function saveFeeAction(feeId: number | null, values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, (user) => saveFee(user, { id: feeId === null ? undefined : id.parse(feeId), ...fee.parse(values) }, confirmed === true))
}
