import { z } from "zod"
import { NO_IDENTITY, RUC, identify, type Identified } from "./identity"
import type { CustomerKind } from "./labels"
import { formatGs } from "./money"
import { kindOf, kindProblem } from "./procurement"
import { parseAmount, parseDay, parseSheet, type SheetProblem } from "./sheet"
import { plainText } from "./words"

/** Cuántas filas de una vez: va todo en una sola operación, y AWS corta a los 60 segundos */
export const MAX_MEMBERS = 1_500
export const MAX_METERS = 1_000

const numberColumn = /^((n )?(cuenta|conexion)|(cuenta|conexion|socio|usuario|abonado|cliente) n|n (socio|usuario|abonado|cliente)|codigo( (cuenta|socio|usuario|abonado|cliente))?)$/
const meterColumn = /^(n |serie )?medidor( n| serie)?$/

type MemberField = "number" | "name" | "surname" | "document" | "kind" | "phone" | "email" | "address" | "reference" | "zone" | "plan" | "meter" | "reading" | "readOn" | "debt" | "erssan" | "dueOn" | "favor" | "status"
/** Lo que dice el alta de las que vinieron en una planilla: su fecha es la de ese día, no la de cuando empezaron a tener agua */
export const IMPORTED = "Cargada desde una planilla"

/** Cómo suelen llamarse las columnas en las planillas de las juntas */
const memberColumns: [MemberField, RegExp][] = [
  ["number", numberColumn],
  ["name", /^(nombres?( (completo|socio|titular|razon social))?|nombres? apellidos?|apellidos? nombres?|socio|usuario|abonado|titular|cliente|(socio )?razon social)$/],
  ["surname", /^apellidos?$/],
  ["document", /^(n )?(documento( identidad)?|cedula( identidad)?|c i|ci|ruc)( (ruc|cedula|ci|c i))?$/],
  ["kind", /^tipo( (socio|persona|usuario|cliente|contribuyente))?$/],
  ["phone", /^(n )?(telefono|celular|tel|cel|whatsapp)( celular)?$/],
  ["email", /^(correo( electronico)?|email|mail)$/],
  ["address", /^(direccion|domicilio)$/],
  ["reference", /^referencias?$/],
  ["zone", /^(zona|barrio|sector|compania)( (zona|barrio|sector|compania))*$/],
  ["plan", /^(plan|tarifa)$/],
  ["meter", meterColumn],
  ["reading", /^(ultima )?lectura( (anterior|actual|ultima|medidor|inicial))?$/],
  ["readOn", /^(fecha (ultima )?lectura|leido)$/],
  ["debt", /^(deuda( anterior)?|debe|saldo( (anterior|pendiente|deudor))?|monto anterior)$/],
  ["erssan", /^(tasa( erssan)?|erssan)( incluida)?$/],
  ["dueOn", /^(vence|vencimiento|fecha vencimiento)( deuda)?$/],
  ["favor", /^(saldo )?a favor$/],
  ["status", /^(estado|situacion)( conexion| servicio)?$/],
]

export type ImportedStatus = "activa" | "cortada" | "suspendida"
export type MemberRow = {
  row: number; number: number; name: string; document: Identified; kind: CustomerKind; phone: string; email: string; address: string; reference: string; zone: string; plan: string
  meterNumber: string; /** Null si no la trae */ reading: number | null; readOn: string | null; status: ImportedStatus; debt: number; /** Qué parte de la deuda es tasa */ erssan: number; dueOn: string | null; favor: number
}
type Sheet<Row> = { rows: Row[]; problems: SheetProblem[] }

const shown = (text: string) => `«${text.length > 40 ? `${text.slice(0, 40)}…` : text}»`
/** Excel muestra así los números que no entran en la columna o que son muy largos */
const mangled = /^#+$|^\d([.,]\d+)?E\+\d+$/i

/** «12», «0012» o «SC-0012» */
const account = (text: string) => Number(/^(?:[a-z][a-z0-9 ]*-|[a-z]+\s*)?0*(\d{1,6})$/i.exec(text.replace(/\.(?=\d{3}$)/, ""))?.[1] ?? 0) || null
const sized = (min: number, max: number) => (text: string) => (text.length >= min && text.length <= max ? text : null)
const amount = (text: string) => { const value = parseAmount(text); return value !== null && Number.isInteger(value) && value <= 100_000_000_000 ? value : null }
/** Con coma no: «234,567» son litros para unos y miles para otros */
const cubic = (text: string) => { const value = /^\d{1,3}(\.\d{3})+$|^\d+$/.test(text) ? Number(text.replaceAll(".", "")) : NaN; return value <= 99_999_999 ? value : null }
const meter = (text: string) => (mangled.test(text) ? null : sized(1, 30)(text))
/** Excel le saca el cero de adelante */
const phone = (text: string) => { const full = /^9\d{8}$/.test(text) ? `0${text}` : text; return /^[\d +()/-]{6,25}$/.test(full) ? full : null }
const email = (text: string) => (z.email().max(80).safeParse(text).success ? text : null)
const states: [RegExp, ImportedStatus][] = [[/^(activ|conectad|al dia|normal)/, "activa"], [/^cort/, "cortada"], [/^suspen/, "suspendida"]]
const matching = <T>(options: [RegExp, T][]) => (text: string) => options.find(([pattern]) => pattern.test(plainText(text)))?.[1] ?? null
const status = matching(states)
const kind = matching<CustomerKind>([[/estado|estatal|gobierno|gubernament|public/, "estado"], [/^(persona )?juridic|empresa|institucion|sociedad|comercio|organizacion/, "juridica"], [/^(persona|fisic|particular)/, "fisica"]])

const wrongReading = "la lectura * tiene que ser el número entero de m³ que marca el medidor, sin decimales"
const wrongMeter = "el medidor llegó como *: en Excel dale formato de texto a esa columna y revisá que se lea entero"
const wrongAccount = "la cuenta * tiene que ser un número"

/** Lee las celdas de una fila y junta lo que está mal. Una celda vacía no dice nada: queda en null. */
function reader<Field extends string>(cell: (field: Field) => string) {
  const problems: string[] = []
  const read = <T>(field: Field, parse: (text: string) => T | null, problem: string) => {
    const text = cell(field), value = text ? parse(text) : null
    if (text && value === null) problems.push(problem.replace("*", () => shown(text)))
    return value
  }
  return { problems, read }
}

function documentOf(text: string, problems: string[]): Identified {
  const plain = text.replace(/[.\s]/g, ""), none = identify(NO_IDENTITY, "")!
  if (!plain) return none
  const found = plain.includes("-") ? identify(RUC, plain) : /^\d+$/.test(plain) && !/^80\d{6}$/.test(plain) ? identify(1, plain) : null
  if (!found) problems.push(plain.includes("-") ? `el RUC ${shown(text)} no es válido: revisá el número y el dígito verificador` : /^80\d{6}$/.test(plain) ? `${shown(text)} es un RUC y le falta el dígito verificador` : `el documento ${shown(text)} no es una cédula ni un RUC. Si es de otro país, dejalo vacío y cargalo después en su cuenta`)
  return found ?? none
}

/** Avisa si algo que no se puede repetir ya estaba en otra fila */
function once(noun: string) {
  const seen = new Map<string, number>()
  return (value: string | number | null, row: number, problems: string[]) => {
    if (!value) return
    const key = String(value).toLowerCase(), first = seen.get(key)
    if (first) problems.push(`${noun} ${value} ya está en la fila ${first}`)
    else seen.set(key, row)
  }
}

/** El padrón de una junta que empieza a usar el sistema: cada fila es una conexión con su titular, su medidor y lo que debe. */
export function readMembers(text: string): Sheet<MemberRow> & { ignored: string[] } {
  const { rows: written, problems, problem, ignored, has } = parseSheet(text, memberColumns), rows: MemberRow[] = []
  if (!has("number")) problem("falta la columna Cuenta. Si no las numeran, poné 1, 2, 3… hacia abajo")
  if (!has("name")) problem("falta la columna Nombre")
  if (!has("plan")) problem("falta la columna Plan, con el nombre que tiene en Aranceles")
  if (!problems.length && !written.length) problem("la planilla no tiene ningún socio debajo de los títulos")
  if (written.length > MAX_MEMBERS) problem(`la planilla trae ${formatGs(written.length)} conexiones: cargala en partes de hasta ${formatGs(MAX_MEMBERS)}`)
  if (problems.length) return { rows, problems, ignored }

  const sameNumber = once("la cuenta"), sameMeter = once("el medidor"), owners = new Map<string, { name: string; row: number }>()
  for (const { row, cell } of written) {
    const { problems: wrong, read } = reader(cell), name = [cell("name"), cell("surname")].filter(Boolean).join(" ")
    const number = read("number", account, wrongAccount), plan = cell("plan")
    if (!cell("number")) wrong.push("falta el número de cuenta")
    if (!sized(3, 250)(name)) wrong.push(name ? `el nombre ${shown(name)} tiene que tener entre 3 y 250 letras` : "falta el nombre")
    if (!plan) wrong.push("falta el plan")
    const document = documentOf(cell("document"), wrong), typed = read("kind", kind, "el tipo * tiene que ser Persona, Empresa o Estado") ?? kindOf(document.ruc), mismatch = kindProblem(typed, document)
    if (mismatch) wrong.push(mismatch.replace(/^\p{Lu}/u, (letter) => letter.toLowerCase()))
    const member = {
      row, number: number ?? 0, name, document, kind: typed, plan, zone: cell("zone"),
      phone: read("phone", phone, "el teléfono * no es válido: van solo números, hasta 25") ?? "", email: read("email", email, "el correo * no es válido") ?? "",
      address: read("address", sized(1, 250), "la dirección * es demasiado larga") ?? "", reference: read("reference", sized(1, 250), "la referencia * es demasiado larga") ?? "",
      meterNumber: read("meter", (text) => (/^sin( medidor)?$/i.test(text) ? "" : meter(text)), wrongMeter) ?? "", reading: read("reading", cubic, wrongReading), readOn: read("readOn", parseDay, "la fecha de lectura * no existe: se escribe 15/11/2026"),
      status: read("status", status, "el estado * tiene que ser Activa, Cortada o Suspendida. Las que se dieron de baja no se cargan") ?? "activa",
      debt: read("debt", amount, "la deuda * no es un importe en guaraníes. Lo que tenga a favor va en la columna «A favor»") ?? 0, erssan: read("erssan", amount, "la tasa * no es un importe en guaraníes") ?? 0,
      dueOn: read("dueOn", parseDay, "el vencimiento * no existe: se escribe 15/11/2026"), favor: read("favor", amount, "el saldo a favor * no es un importe en guaraníes") ?? 0,
    }
    if (member.erssan > member.debt) wrong.push("la tasa ERSSAN no puede ser mayor que la deuda que la incluye")
    if (member.debt && member.favor) wrong.push("tiene deuda y saldo a favor: dejá solo la diferencia")
    sameNumber(number, row, wrong)
    sameMeter(member.meterNumber, row, wrong)
    const identity = document.ruc ?? document.identity, owner = identity ? owners.get(identity) : undefined
    if (owner && plainText(owner.name) !== plainText(name)) wrong.push(`el documento ${identity} es de «${owner.name}», de la fila ${owner.row}`)
    else if (identity && !owner) owners.set(identity, { name, row })
    for (const text of wrong) problem(text, row)
    if (!wrong.length) rows.push(member)
  }
  return { rows, problems, ignored }
}

export type MeterRow = { row: number; number: number | null; meterNumber: string; reading: number }
/** Las lecturas de un período. A quien no tiene nada escrito no se lo leyó. */
export function readMeters(text: string): Sheet<MeterRow> {
  const { rows: written, problems, problem, has } = parseSheet<"number" | "meter" | "reading">(text, [["number", numberColumn], ["meter", meterColumn], ["reading", /^lectura( (actual|nueva|hoy|mes))?$/]]), rows: MeterRow[] = []
  if (!has("number") && !has("meter")) problem("falta la columna Cuenta, o la columna Medidor")
  if (!has("reading")) problem("falta la columna «Lectura actual»")
  const taken = written.filter(({ cell }) => cell("reading"))
  if (!problems.length && !taken.length) problem("la planilla no trae ninguna lectura cargada")
  if (taken.length > MAX_METERS) problem(`la planilla trae ${formatGs(taken.length)} lecturas: cargala en partes de hasta ${formatGs(MAX_METERS)}`)
  if (problems.length) return { rows, problems }

  const sameNumber = once("la cuenta"), sameMeter = once("el medidor")
  for (const { row, cell } of taken) {
    const { problems: wrong, read } = reader(cell)
    const number = read("number", account, wrongAccount), meterNumber = read("meter", meter, wrongMeter) ?? "", reading = read("reading", cubic, wrongReading)
    if (!cell("number") && !cell("meter")) wrong.push("falta la cuenta o el medidor")
    sameNumber(number, row, wrong)
    sameMeter(meterNumber, row, wrong)
    for (const text of wrong) problem(text, row)
    if (!wrong.length) rows.push({ row, number, meterNumber, reading: reading! })
  }
  return { rows, problems }
}
