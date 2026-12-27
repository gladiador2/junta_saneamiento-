import { and, eq, inArray, ne, or, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { connections, customers, plans, readings, serviceEvents, zones } from "@/lib/db/schema"
import { localDate } from "@/lib/domain/dates"
import { IMPORTED, readMembers, readMeters, type MemberRow } from "@/lib/domain/imports"
import { accountCode, counted } from "@/lib/domain/labels"
import { formatGs, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { looksPublic } from "@/lib/domain/procurement"
import { problemsText } from "@/lib/domain/sheet"
import { joinWords, plainText, someWords } from "@/lib/domain/words"
import { AppError, confirmAll, ConfirmError } from "@/lib/errors"
import type { CurrentUser } from "./accounts"
import { record } from "./audit"
import { takeAccount } from "./balances"
import { reachNumber } from "./counters"
import { requireBillable } from "./customers"
import { insertOpening } from "./openings"
import { requirePeriod } from "./periods"
import { requirePast, takeReading } from "./readings"
import { getSettings } from "./settings"

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0)
/** Todo en una transacción: si una fila está mal, no se carga ninguna. */
const stop = (problems: Parameters<typeof problemsText>[0]) => { if (problems.length) throw new AppError(problemsText(problems)) }

type Import = { text: string; readOn: string; confirmed?: boolean }

/** Carga el padrón de una planilla. Se reconoce a cada conexión por su número de cuenta: las que ya están no se tocan. `readOn`: cuándo se leyeron los medidores, si la planilla no lo dice. */
export const importConnections = (user: CurrentUser, { text, billedFrom, readOn, confirmed = false }: Import & { billedFrom: string }) => getDb().transaction(async (tx) => {
  requirePast(readOn)
  const { rows, problems, ignored } = readMembers(text), at = new Date(), today = localDate(at)
  // Dos cargas a la vez: la segunda espera y encuentra lo que hizo la primera
  await tx.execute(sql`lock table ${connections} in share row exclusive mode`)
  await requireBillable(tx, billedFrom)
  const junta = await getSettings(tx), code = (number: number) => accountCode(junta.accountPrefix, number)
  const allPlans = await tx.select().from(plans).orderBy(plans.id), allZones = await tx.select().from(zones), inUse = allPlans.filter((plan) => plan.active)
  const known = new Map((await tx.select({ number: connections.number, name: customers.name }).from(connections).innerJoin(customers, eq(customers.id, connections.customerId)).where(inArray(connections.number, rows.map((row) => row.number)))).map((row) => [row.number, row.name]))
  const meters = new Map((await tx.select({ meter: sql<string>`lower(${connections.meterNumber})`, number: connections.number }).from(connections).where(and(ne(connections.status, "baja"), inArray(sql`lower(${connections.meterNumber})`, rows.map((row) => row.meterNumber.toLowerCase()))))).map((row) => [row.meter, row.number]))
  const identityOf = ({ ruc, identity }: MemberRow["document"]) => (ruc ? `RUC ${ruc}` : identity && `cédula ${identity}`)
  const owners = new Map((await tx.select().from(customers).where(or(inArray(customers.ruc, rows.flatMap(({ document }) => document.ruc ?? [])), and(eq(customers.identityType, 1), inArray(customers.identity, rows.flatMap(({ document }) => document.identity ?? [])))))).map((row) => [identityOf(row), row]))

  const fresh: (MemberRow & { planId: number; metered: boolean })[] = [], newZones = new Map<string, string>()
  let skipped = 0
  for (const member of rows) {
    const wrong = (text: string) => { problems.push({ row: member.row, text }) }, { name, meterNumber } = member, same = known.get(member.number)
    if (same !== undefined && plainText(same) === plainText(name)) { skipped++; continue }
    if (same !== undefined) { wrong(`la cuenta ${code(member.number)} ya es de «${same}»`); continue }
    const plan = allPlans.find((row) => plainText(row.name) === plainText(member.plan)), usedBy = meters.get(meterNumber.toLowerCase()), identity = identityOf(member.document), owner = owners.get(identity)
    if (!plan) wrong(`el plan «${member.plan}» no existe. Los que hay son ${joinWords(inUse.map((row) => row.name))}`)
    else if (!plan.active) wrong(`el plan ${plan.name} ya no se usa`)
    else if (plan.metered && !meterNumber) wrong(`falta el número del medidor, porque el plan ${plan.name} es con medidor`)
    else if (plan.metered && member.reading === null) wrong("falta la última lectura del medidor: desde ahí se cuenta lo que consuma")
    else if (!plan.metered && meterNumber) wrong(`trae el medidor ${meterNumber}, y el plan ${plan.name} es sin medidor`)
    if (usedBy) wrong(`el medidor ${meterNumber} ya está en la cuenta ${code(usedBy)}`)
    if (owner && plainText(owner.name) !== plainText(name)) wrong(`el documento ${identity} ya es de «${owner.name}»`)
    if (member.readOn && member.readOn > today) wrong("la fecha de la lectura es futura")
    // Con una sola zona no hace falta escribirla
    const zone = member.zone || (allZones.length === 1 ? allZones[0].name : "")
    if (!zone) wrong("falta la zona")
    else if (zone.length < 2 || zone.length > 60) wrong("la zona tiene que tener entre 2 y 60 letras")
    else if (!allZones.some((row) => plainText(row.name) === plainText(zone))) newZones.set(plainText(zone), newZones.get(plainText(zone)) ?? zone)
    if (plan) fresh.push({ ...member, zone, planId: plan.id, metered: plan.metered })
  }
  stop(problems)
  if (!fresh.length) return { added: 0, skipped }

  /** Las conexiones de cada persona. Sin documento no se sabe si dos con el mismo nombre son la misma. */
  const people = [...Map.groupBy(fresh, (member) => identityOf(member.document) ?? member.row)].map(([key, own]) => ({ id: owners.get(key as string)?.id ?? null, own }))
  const debts = fresh.filter((row) => row.debt), favors = fresh.filter((row) => row.favor), fees = sum(debts.map((row) => row.erssan)), one = fresh.length === 1
  const having = (status: MemberRow["status"]) => fresh.filter((row) => row.status === status).length
  const doubtful = people.filter(({ id, own }) => id === null && own[0].kind !== "estado" && looksPublic(own[0].name)).map(({ own }) => own[0].name)
  confirmAll([[
    `${one ? "Se va" : "Se van"} a cargar ${counted(fresh.length, "conexión", "conexiones")} de ${counted(people.length, "socio", "socios")}, que se ${one ? "factura" : "facturan"} desde ${periodName(billedFrom)}.`,
    skipped && `${counted(skipped, "cuenta ya estaba y no se toca", "cuentas ya estaban y no se tocan")}.`,
    having("cortada") && `Cortadas: ${formatGs(having("cortada"))}.`, having("suspendida") && `Suspendidas: ${formatGs(having("suspendida"))}.`,
    newZones.size && `${newZones.size === 1 ? "Se crea la zona" : "Se crean las zonas"} ${someWords([...newZones.values()], 8)}.`,
    debts.length && `Deudas anteriores: ${gs(sum(debts.map((row) => row.debt)))} en ${counted(debts.length, "cuenta", "cuentas")}. ${fees ? `De eso, ${gs(fees)} es tasa ERSSAN.` : "La planilla no dice qué parte es tasa ERSSAN."}`,
    favors.length && `Saldos a favor: ${gs(sum(favors.map((row) => row.favor)))} en ${counted(favors.length, "cuenta", "cuentas")}.`,
    doubtful.length && `${doubtful.length === 1 ? "Parece" : "Parecen"} del Estado ${someWords(doubtful, 8)}: si es así, ponelo en la columna Tipo, porque con otro la DNIT rechaza sus facturas.`,
    ignored.length && `${ignored.length === 1 ? "No se usa la columna" : "No se usan las columnas"} ${someWords(ignored, 8)}.`,
  ].filter(Boolean).join("\n")], confirmed)

  if (newZones.size) allZones.push(...await tx.insert(zones).values([...newZones.values()].map((name) => ({ name }))).returning())
  for (const name of newZones.values()) await record(tx, user, "zona.cambio", { name })
  const unknown = people.filter(({ id }) => id === null), filled = (own: MemberRow[], field: "phone" | "email") => own.find((row) => row[field])?.[field] ?? ""
  if (unknown.length) {
    const created = await tx.insert(customers).values(unknown.map(({ own }) => ({ name: own[0].name, kind: own.find((row) => row.kind === "estado")?.kind ?? own[0].kind, ...own[0].document, phone: filled(own, "phone"), email: filled(own, "email") }))).returning({ id: customers.id })
    for (const [at, { id }] of created.toSorted((a, b) => a.id - b.id).entries()) unknown[at].id = id
  }
  const customerOf = new Map(people.flatMap(({ id, own }) => own.map((row) => [row, id!])))
  const created = await tx.insert(connections).values(fresh.map((row) => ({
    number: row.number, customerId: customerOf.get(row)!, zoneId: allZones.find((zone) => plainText(zone.name) === plainText(row.zone))!.id, planId: row.planId, address: row.address || row.zone, reference: row.reference, status: row.status, billedFrom,
    ...(row.metered && { meterNumber: row.meterNumber, lastReading: row.reading!, lastReadOn: row.readOn ?? readOn }),
  }))).returning({ id: connections.id, number: connections.number })
  const idOf = new Map(created.map((row) => [row.number, row.id])), entry = { happenedOn: today, userId: user.id }
  await tx.insert(serviceEvents).values(fresh.flatMap((row) => [
    { ...entry, connectionId: idOf.get(row.number)!, kind: "alta" as const, note: IMPORTED },
    ...(row.status === "activa" ? [] : [{ ...entry, connectionId: idOf.get(row.number)!, kind: row.status === "cortada" ? "corte" as const : "suspension" as const, note: "Ya estaba así al cargar la planilla" }]),
  ]))
  await reachNumber(tx, "conexion", Math.max(...fresh.map((row) => row.number)))
  for (const { number, debt, erssan, dueOn, favor } of [...debts, ...favors]) {
    await insertOpening(tx, await takeAccount(tx, user, idOf.get(number)!, at, junta), debt ? { kind: "deuda", amount: debt, erssan, dueOn: dueOn ?? today } : { kind: "favor", amount: favor })
  }
  await record(tx, user, "socios.importacion", { count: fresh.length })
  return { added: fresh.length, skipped }
})

/** Carga las lecturas del período abierto. Las que ya estaban iguales no se tocan; una distinta corrige la que había. */
export const importReadings = (user: CurrentUser, { text, readOn, confirmed = false }: Import) => getDb().transaction(async (tx) => {
  requirePast(readOn)
  const { rows, problems } = readMeters(text)
  const { period } = await requirePeriod(tx), { accountPrefix } = await getSettings(tx), warnings: string[] = []
  const lower = sql<string>`lower(${connections.meterNumber})`
  const found = await tx.select({ id: connections.id, number: connections.number, meterNumber: connections.meterNumber, meter: lower, current: readings.current }).from(connections).leftJoin(readings, and(eq(readings.connectionId, connections.id), eq(readings.period, period)))
    .where(and(ne(connections.status, "baja"), or(inArray(connections.number, rows.flatMap((row) => row.number ?? [])), inArray(lower, rows.flatMap((row) => row.meterNumber.toLowerCase() || [])))))
  const matched = rows.flatMap(({ row, number, meterNumber, reading }) => {
    const connection = found.find((item) => (number ? item.number === number : item.meter === meterNumber.toLowerCase())), code = connection && accountCode(accountPrefix, connection.number)
    const problem = !connection ? (number ? `la cuenta ${number} no existe` : `el medidor ${meterNumber} no está en ninguna cuenta`)
      : meterNumber && connection.meter !== meterNumber.toLowerCase() ? `${code} tiene el medidor ${connection.meterNumber ?? "sin cargar"}, no ${meterNumber}` : null
    if (problem) problems.push({ row, text: problem })
    return connection && !problem ? [{ row, code, connectionId: connection.id, current: reading, before: connection.current }] : []
  }), changed = matched.filter((row) => row.current !== row.before)
  // Siempre en el mismo orden: dos cargas a la vez se esperan en lugar de trabarse
  for (const { row, code, connectionId, current } of changed.toSorted((a, b) => a.connectionId - b.connectionId)) {
    try {
      await takeReading(tx, user, { connectionId, current, readOn, confirmed })
    } catch (error) {
      if (error instanceof ConfirmError) warnings.push(`Fila ${row}, ${code}: ${error.message}`)
      else if (error instanceof AppError) problems.push({ row, text: `${code}. ${error.message}` })
      else throw error
    }
  }
  stop(problems)
  confirmAll([warnings.length ? ["Revisá estas lecturas antes de cargarlas:", ...warnings.slice(0, 12), ...(warnings.length > 12 ? [`Y ${formatGs(warnings.length - 12)} más.`] : [])].join("\n") : null], confirmed)
  if (changed.length) await record(tx, user, "lecturas.importacion", { period, count: changed.length })
  return { saved: changed.length, same: matched.length - changed.length }
})
