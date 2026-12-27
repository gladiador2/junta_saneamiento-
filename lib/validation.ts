import { z } from "zod"
import { validDay } from "@/lib/domain/dates"
import { paymentMethods } from "@/lib/domain/labels"
import { isPeriod } from "@/lib/domain/periods"
import { AppError } from "@/lib/errors"

/** Piezas comunes para validar lo que llega de los formularios. */
export const id = z.int().positive()
/** Lo que se eligió de una lista: llega como texto */
export const picked = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number)
/** Guaraníes enteros */
export const money = z.int().min(0).max(100_000_000_000)
/** Metros cúbicos: un medidor domiciliario llega a cinco cifras y uno industrial a siete */
export const cubic = z.int().min(0).max(99_999_999)
export const text = (min: number, max: number) => z.string().trim().min(min).max(max)
/** Una casilla de texto que puede quedar vacía */
export const optionalText = (max: number) => z.string().trim().max(max).default("")
export const day = z.string().refine((value) => validDay(value) === value)
export const period = z.string().refine(isPeriod)
/** Se escribe «2» o «1,75» y se guardan centésimas */
export const percent = (max: number) => z.string().trim().regex(/^\d{1,3}([.,]\d{1,2})?$/).transform((value) => Math.round(Number(value.replace(",", ".")) * 100)).pipe(z.int().min(0).max(max * 100))
/** Tres dígitos: así pide la DNIT los establecimientos y los puntos de expedición */
export const point = z.string().trim().regex(/^\d{3}$/).refine((value) => value !== "000")
export const username = z.string().trim().regex(/^[a-z0-9._-]{3,30}$/i)
export const password = z.string().min(10).max(200)
/** Pueden quedar vacíos. La DNIT acepta hasta 15 caracteres en el teléfono de quien factura y 80 en el correo. */
export const phone = (max: number) => z.string().trim().max(max).regex(/^(|[\d +()/-]{6,})$/).default("")
export const email = z.union([z.literal(""), z.email().max(80)]).default("")
/** Lo que se pregunta al instalar y se corrige en Ajustes. La DNIT acepta hasta 255 letras en cada uno. */
export const boardFields = { name: text(3, 80), legalName: text(4, 250), address: text(1, 255) }
export const method = z.enum(paymentMethods)
/** Lo que agrega cada formulario: identificador contra duplicados y si ya se aceptó la advertencia */
export const context = z.object({ requestId: z.uuid(), confirmed: z.boolean() })
/** Los formularios mandan texto. «12.500» y «12 500» son miles: en guaraníes y en m³ no hay decimales. */
export const number = <T extends z.ZodType<unknown, number>>(schema: T) => z.string().trim().regex(/^\d{1,3}([. ]\d{3})+$|^\d+$/).transform((value) => Number(value.replace(/[. ]/g, ""))).pipe(schema)
/** Un número que puede faltar */
export const optionalNumber = <T extends z.ZodType<unknown, number>>(schema: T) => z.union([z.literal("").transform(() => null), number(schema)])
/** Una casilla marcada llega como «on»; sin marcar, no llega */
export const checkbox = z.string().optional().transform((value) => value === "on")

/** Campos con el mismo prefijo y algo escrito: `importe-3` llega como la clave 3. */
export const rowsOf = (values: Record<string, string>, prefix: string) =>
  Object.entries(values).flatMap(([name, value]) => (name.startsWith(`${prefix}-`) && value.trim() ? [{ key: name.slice(prefix.length + 1), value }] : []))

/** Cada arancel propuesto con el importe que se dejó; uno vacío no se cobra */
export const chosenFees = (values: Record<string, string>) => rowsOf(values, "importe").map(({ key, value }) => ({ feeId: picked.parse(key), amount: number(money).parse(value) })).filter((fee) => fee.amount > 0)

export function requiredReason(value: string | undefined) {
  const reason = z.string().trim().max(500).parse(value ?? "")
  if (reason.length < 5) throw new AppError("Escribí el motivo, de 5 a 500 caracteres")
  return reason
}
