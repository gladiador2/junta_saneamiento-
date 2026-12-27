"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { parseRuc } from "@/lib/domain/fiscal"
import { adminOnly, documentTypes, type Role } from "@/lib/domain/labels"
import { AppError } from "@/lib/errors"
import { run } from "@/lib/run-action"
import * as accounts from "@/lib/services/accounts"
import { saveCategory, saveZone } from "@/lib/services/catalog"
import { setNextNumber, voidDocumentNumber, voidNumbers } from "@/lib/services/numbering"
import { saveContract } from "@/lib/services/papers"
import { saveSifenAccess, setLogo, updateSettings, type SettingsInput } from "@/lib/services/settings"
import { cityOf } from "@/lib/sifen/cities"
import { boardFields, checkbox, day, email, id, money, number, optionalText, password, percent, phone, point, requiredReason, text, username } from "@/lib/validation"

type Values = Record<string, string>

const small = (max: number) => number(z.int().min(0).max(max))

async function boardInput(values: Values): Promise<SettingsInput> {
  const { ruc, cityCode, ...input } = z.object({
    ...boardFields, ruc: text(3, 15), taxpayerType: z.enum(["1", "2"]).transform((value) => Number(value) as 1 | 2), houseNumber: small(999_999), cityCode: z.coerce.number().int().min(0),
    phone: phone(15), email, activityCode: z.string().trim().regex(/^(|\d{4,8})$/), activityName: optionalText(300), accountPrefix: z.string().trim().regex(/^[A-Za-z]{0,4}$/).transform((value) => value.toUpperCase()), color: z.string().regex(/^#[0-9a-f]{6}$/i).transform((value) => value.toLowerCase()),
  }).parse(values)
  const found = parseRuc(ruc)
  if (!found) throw new AppError("El RUC no es válido: revisá el número y el dígito verificador")
  const city = cityCode ? await cityOf(cityCode) : null
  return { ...input, ruc: found.number, dv: found.dv, ...(city && { cityCode: city.cityCode, cityName: city.cityName, districtCode: city.districtCode, departmentCode: city.departmentCode }) }
}

/** Cada tarjeta de Ajustes guarda solo lo suyo. */
const parts = {
  junta: boardInput,
  iva: z.object({ vatRegime: z.enum(["exonerada", "gravada"]), vatRuling: optionalText(120), pricesIncludeVat: z.enum(["si", "no"]).optional().transform((value) => (value === undefined ? undefined : value === "si")) }).parse,
  erssan: z.object({ erssanRate: percent(100), erssanTax: z.enum(["regimen", "exento"]), erssanContact: optionalText(300) }).parse,
  mora: z.object({ dueDays: small(90), lateRate: percent(200), lateGraceDays: small(90) }).parse,
  cortes: z.object({ warnInvoices: number(z.int().min(1).max(24)), cutInvoices: number(z.int().min(1).max(24)), cutNoticeDays: number(z.int().min(1).max(90)), cutCharge: z.enum(["minimo", "plan", "nada"]) }).parse,
  agua: z.object({ waterPoint: optionalText(200) }).parse,
  caja: z.object({ cashLimit: number(money) }).parse,
  factura: z.object({ paymentPlaces: optionalText(400), claims: optionalText(400), invoiceMessage: optionalText(400) }).parse,
  timbrado: z.object({ timbrado: z.string().trim().regex(/^\d{8}$/), timbradoStart: day, establishment: point, point }).parse,
  estado: z.object({ dncpCode: z.string().trim().regex(/^\d{8}-\d{3,4}$/) }).parse,
  envio: z.object({ sendMode: z.enum(["automatico", "sincrono", "lote"]), sifenProduction: z.enum(["prueba", "produccion"]).transform((value) => value === "produccion"), sifenSending: checkbox }).parse,
} satisfies Record<string, (values: Values) => SettingsInput | Promise<SettingsInput>>
export type SettingsPart = keyof typeof parts

export async function saveSettingsAction(part: SettingsPart, values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, async (user) => {
    if (!Object.hasOwn(parts, part)) throw new AppError("Esa parte de los ajustes no existe")
    await updateSettings(user, await parts[part](values), confirmed === true)
    return null
  })
}

/** Vacío, vuelve al que trae el sistema */
export async function saveContractAction(values: Values) {
  return run(adminOnly, async (user) => { await saveContract(user, z.string().max(60_000).parse(values.contract)); return null })
}

export async function saveLogoAction(image: string | null) {
  return run(adminOnly, async (user) => { await setLogo(user, z.string().max(1_000_000).nullable().parse(image)); return null })
}

const access = z.object({ certificate: z.string().max(200_000).regex(/^[A-Za-z0-9+/=]*$/).default(""), password: z.string().max(200).default(""), csc: z.string().trim().max(64).default(""), cscId: z.string().trim().regex(/^\d{0,4}$/).default("") })
export async function saveSifenAccessAction(values: Values) {
  return run(adminOnly, async (user) => {
    const input = access.parse(values)
    await saveSifenAccess(user, { ...input, cscId: input.cscId && input.cscId.padStart(4, "0") })
    return null
  })
}
export async function removeSifenAccessAction() {
  return run(adminOnly, async (user) => { await saveSifenAccess(user, null); return null })
}

const documentType = z.int().refine((value) => documentTypes.includes(value))
/** SIFEN admite siete cifras */
const documentNumber = number(z.int().min(1).max(9_999_999))
export async function setNextNumberAction(type: number, values: Values) {
  return run(adminOnly, async (user) => { await setNextNumber(user, { documentType: documentType.parse(type), next: documentNumber.parse(values.next) }); return null })
}
export async function voidNumbersAction(values: Values) {
  return run(adminOnly, async (user) => {
    const input = z.object({ documentType: z.coerce.number().pipe(documentType), first: documentNumber, last: documentNumber }).parse(values)
    await voidNumbers(user, { ...input, reason: requiredReason(values.reason) })
    return null
  })
}
export async function voidDocumentNumberAction(documentId: number, values: Values) {
  return run(adminOnly, async (user) => { await voidDocumentNumber(user, { documentId: id.parse(documentId), reason: requiredReason(values.reason) }); return null })
}

const named = (values: Values, itemId: number | null) => ({ name: text(2, 60).parse(values.name), ...(itemId !== null && { id: id.parse(itemId) }) })
export async function saveZoneAction(zoneId: number | null, values: Values) {
  return run(adminOnly, async (user) => { await saveZone(user, named(values, zoneId)); return null })
}
export async function saveCategoryAction(categoryId: number | null, values: Values) {
  return run(adminOnly, async (user) => { await saveCategory(user, named(values, categoryId)); return null })
}

const role = z.enum(["administrador", "operador", "lecturista", "contador"]) satisfies z.ZodType<Role>
export async function createUserAction(values: Values) {
  return run(adminOnly, async (user) => { await accounts.createUser(user, z.object({ username, name: text(2, 80), role, password }).parse(values)); return null })
}
export async function updateUserAction(userId: number, values: Values) {
  return run(adminOnly, async (user) => { await accounts.updateUser(user, id.parse(userId), z.object({ role, active: checkbox }).parse(values)); return null })
}
export async function resetPasswordAction(userId: number, values: Values) {
  return run(adminOnly, async (user) => { await accounts.resetPassword(user, id.parse(userId), password.parse(values.password)); return null })
}
