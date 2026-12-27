"use server"

import { after } from "next/server"
import { z } from "zod"
import type { Found, SaveContext } from "@/components/quick-form"
import { RUC } from "@/lib/domain/identity"
import { adminOnly, meterCauseLabels, staff, type MeterCause } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { ask, run } from "@/lib/run-action"
import * as customers from "@/lib/services/customers"
import * as meters from "@/lib/services/meters"
import { addOpening, voidOpening } from "@/lib/services/openings"
import { signContract } from "@/lib/services/papers"
import { voidPayment } from "@/lib/services/payments"
import { lookupRuc, syncDocuments } from "@/lib/services/transmission"
import { chosenFees, context, cubic, day, email, id, money, number, optionalNumber, optionalText, period, phone, picked, requiredReason, text } from "@/lib/validation"

type Values = Record<string, string>

/** El tipo de documento solo se elige cuando no es contribuyente: si no, es el RUC */
const person = z.object({
  name: text(3, 250), kind: z.enum(["fisica", "juridica", "estado"]), documentType: z.coerce.number().int().default(RUC), documentNumber: optionalText(30), procurement: optionalText(40), procurementOn: z.union([z.literal(""), day]).default(""), phone: phone(25), email,
})
/** Alguien nuevo, o quien ya está en el padrón */
const holder = (values: Values) => (values.holder === "padron" ? { customerId: z.object({ customerId: picked }).parse(values).customerId } : { customer: person.parse(values) })
/** Sin medidor no se escriben ni su número ni lo que marca */
const activation = z.object({ on: day, billedFrom: period, meterNumber: optionalText(30), initialReading: number(cubic).optional().transform((value) => value ?? 0) })
const place = z.object({ zoneId: picked, address: text(1, 250), reference: optionalText(250) })

/** Cómo tiene anotado la DNIT a un contribuyente, para no escribir su nombre a mano */
export async function lookupRucAction(ruc: string) {
  return ask(staff, async (): Promise<Found> => {
    const found = await lookupRuc(z.string().max(30).parse(ruc))
    if (!found) throw new AppError("La DNIT no tiene ese RUC. Si la persona no es contribuyente, cargala con su cédula")
    const active = found.state.toUpperCase() === "ACTIVO"
    return { values: { name: found.name, documentNumber: found.ruc }, note: active ? "Activo en la DNIT" : `La DNIT lo tiene como ${found.state.toLowerCase()}: puede rechazar sus facturas`, warning: !active }
  })
}

export async function createConnectionAction(values: Values, { confirmed }: SaveContext) {
  return run(staff, async (user) => {
    const input = z.object({ planId: picked, number: optionalNumber(z.int().min(1).max(999_999)).optional() }).extend(place.shape).parse(values)
    return customers.createConnection(user, { ...input, number: input.number ?? undefined, ...holder(values), active: values.ready === "si" ? activation.parse(values) : null }, confirmed === true)
  })
}

const member = <T>(connectionId: number, operation: (user: Parameters<Parameters<typeof run<T>>[1]>[0], connectionId: number) => Promise<T>) => run(staff, (user) => operation(user, id.parse(connectionId)))

export async function activateConnectionAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.activateConnection(user, { connectionId, ...activation.parse(values) }))
}
export async function updateCustomerAction(connectionId: number, customerId: number, values: Values, { confirmed }: SaveContext) {
  return member(connectionId, (user, connectionId) => customers.updateCustomer(user, { connectionId, customerId: id.parse(customerId), ...person.parse(values) }, confirmed === true))
}
export async function updateConnectionAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.updateConnection(user, { connectionId, ...place.extend({ meterNumber: text(1, 30).optional(), lastReading: number(cubic).optional() }).parse(values) }))
}
export async function changeHolderAction(connectionId: number, values: Values, { confirmed }: SaveContext) {
  return member(connectionId, (user, connectionId) => customers.changeHolder(user, { connectionId, ...holder(values) }, confirmed === true))
}

/** Vacío: todavía no lo firmó */
export async function signContractAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => signContract(user, { connectionId, ...z.object({ signedOn: z.union([z.literal("").transform(() => null), day]) }).parse(values) }))
}

export async function suspendAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.suspendConnection(user, { connectionId, reason: requiredReason(values.reason) }))
}
export async function reactivateAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.reactivateConnection(user, { connectionId, reason: optionalText(500).parse(values.reason) }))
}
export async function terminateAction(connectionId: number, values: Values, { confirmed }: SaveContext) {
  return member(connectionId, (user, connectionId) => customers.terminateConnection(user, { connectionId, reason: requiredReason(values.reason) }, confirmed === true))
}

export async function changePlanAction(connectionId: number, values: Values, { confirmed }: SaveContext) {
  return member(connectionId, (user, connectionId) => meters.changePlan(user, { connectionId, ...z.object({ planId: picked }).parse(values) }, confirmed === true))
}
export async function installMeterAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => meters.installMeter(user, { connectionId, ...z.object({ planId: picked, meterNumber: text(1, 30), initialReading: number(cubic), installedOn: day }).parse(values) }))
}
const causes = Object.keys(meterCauseLabels) as MeterCause[]
export async function changeMeterAction(connectionId: number, values: Values, save: SaveContext) {
  return run(staff, async (user) => {
    const { requestId, confirmed } = context.parse(save), change = z.object({ changedOn: day, newMeter: text(1, 30), initialReading: number(cubic), cause: z.enum(causes), reason: optionalText(200) }).parse(values), destroyed = change.cause === "destruido"
    if (!change.reason && (destroyed || change.cause === "otro")) throw new AppError("Contá qué pasó con el medidor")
    const changeId = await meters.changeMeter(user, {
      requestId, connectionId: id.parse(connectionId), ...change,
      // Averiado y sin poder leerse, no hay con qué cobrar lo último
      finalReading: values.readable === "no" ? null : z.object({ finalReading: number(cubic) }).parse(values).finalReading,
      damage: destroyed ? { lines: chosenFees(values), dueOn: values.charge === "ahora" ? z.object({ dueOn: day }).parse(values).dueOn : null } : null,
    }, confirmed)
    if (values.charge === "ahora") after(() => syncDocuments())
    return changeId
  })
}
export async function billDamageAction(changeId: number, values: Values, save: SaveContext) {
  return run(staff, async (user) => {
    const { requestId, confirmed } = context.parse(save), documentId = await meters.billDamage(user, { changeId: id.parse(changeId), requestId, ...z.object({ dueOn: day }).parse(values) }, confirmed)
    after(() => syncDocuments({ documentId }))
    return documentId
  })
}
export async function waiveDamageAction(changeId: number, values: Values) {
  return run(staff, async (user) => { await meters.waiveDamage(user, { changeId: id.parse(changeId), reason: requiredReason(values.reason) }); return null })
}

export async function addChargeAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.addCharge(user, { connectionId, ...z.object({ feeId: picked, quantity: number(z.int().min(1).max(999)), unitPrice: optionalNumber(money), note: optionalText(120) }).parse(values) }))
}
export async function voidChargeAction(chargeId: number) {
  return run(staff, (user) => customers.voidCharge(user, id.parse(chargeId)))
}
export async function addServiceAction(connectionId: number, values: Values) {
  return member(connectionId, (user, connectionId) => customers.addService(user, { connectionId, ...z.object({ feeId: picked, fromPeriod: period, untilPeriod: z.union([z.literal("").transform(() => null), period]) }).parse(values) }))
}
export async function endServiceAction(serviceId: number, values: Values) {
  return run(staff, (user) => customers.endService(user, { serviceId: id.parse(serviceId), ...z.object({ untilPeriod: period }).parse(values) }))
}

/** Lo que se debía, o había a favor, antes de usar el sistema: solo quien administra */
export async function addOpeningAction(connectionId: number, values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, async (user) => {
    const { amount } = z.object({ amount: number(money) }).parse(values), account = id.parse(connectionId)
    const opening = values.kind === "favor" ? { kind: "favor" as const, amount } : { kind: "deuda" as const, amount, ...z.object({ erssan: optionalNumber(money).transform((value) => value ?? 0), dueOn: day }).parse(values) }
    await addOpening(user, { connectionId: account, ...opening }, confirmed === true)
    return null
  })
}
export async function voidOpeningAction(receivableId: number, values: Values) {
  return run(adminOnly, async (user) => { await voidOpening(user, { receivableId: id.parse(receivableId), reason: requiredReason(values.reason) }); return null })
}
export async function voidPaymentAction(paymentId: number, values: Values) {
  return run(adminOnly, async (user) => { await voidPayment(user, { paymentId: id.parse(paymentId), reason: requiredReason(values.reason) }); return null })
}
