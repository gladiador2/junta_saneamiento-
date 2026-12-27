import { and, asc, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { allocations, documentLines, documents, erssanDeposits, readings, receivables, users } from "@/lib/db/schema"
import { dayInWords } from "@/lib/domain/dates"
import { bookkeepers, counted, memberStatuses, type AccountKey } from "@/lib/domain/labels"
import { monthDays, periodName, shiftPeriod } from "@/lib/domain/periods"
import { reportsOf, yearTo, type ReportParams, type RowStyle } from "@/lib/domain/report"
import { trialBalance } from "@/lib/services/bookkeeping"
import { erssanMonths, monthRange } from "@/lib/services/erssan"
import { isValid, sign } from "@/lib/services/reports"
import { accountsIn, add, lastUntil, sinceFirst, statusStory } from "./shared"

const report = reportsOf("erssan", bookkeepers)
const number = (value: ReturnType<typeof sql>) => sql<number>`coalesce(${value}, 0)`.mapWith(Number)

/** Los ítems 1 a 8 del anexo XVI: cómo estaba cada conexión al terminar un mes, y su lectura */
async function connectionsAt(month: string) {
  const [story, all, read] = await Promise.all([statusStory(), accountsIn(null), getDb().select().from(readings).where(eq(readings.period, month))]), then = lastUntil(story, monthDays(month).to), mine = new Map(read.map((row) => [row.connectionId, row]))
  const members = all.map((row) => ({ ...row, status: then.get(row.id)?.status, reading: mine.get(row.id) })).filter((row) => row.status && memberStatuses.includes(row.status)), served = members.filter((row) => row.status === "activa")
  const metered = served.filter((row) => row.reading || (row.metered && (row.meteredSince ?? "") <= month))
  const stuck = metered.filter(({ reading }) => reading && (reading.estimateReason ? reading.estimateReason === "medidor averiado" : reading.current === reading.previous && !reading.carried)), buried = metered.filter(({ reading }) => reading?.estimateReason === "sin acceso")
  return {
    counts: [metered.length - stuck.length - buried.length, served.length - metered.length, stuck.length, buried.length, members.length - served.length, members.length, add(read, (row) => row.m3), add(read.filter((row) => !row.estimateReason), (row) => row.m3)],
    unread: metered.filter((row) => !row.reading).length,
  }
}

/** Lo que se cobró de agua en un mes, sin la tasa ni el IVA. Un pago parcial cubre en proporción lo que lleva la factura; lo que se debía de antes del sistema era de agua. */
async function waterCollected(month: string) {
  const db = getDb(), { from, to } = monthRange(month)
  const water = db.select({ documentId: documentLines.documentId, amount: sql<number>`sum(${documentLines.total} - ${documentLines.vat})`.as("water") }).from(documentLines).where(sql`${documentLines.kind} in ('minimo', 'plan', 'excedente', 'ajuste')`).groupBy(documentLines.documentId).as("water_lines")
  const share = sql`case when ${documents.id} is null then 1 else coalesce(${water.amount}, 0)::numeric / nullif(${documents.total} - ${documents.erssan}, 0) end`
  const [{ amount }] = await db.select({ amount: number(sql`round(sum((${allocations.amount} - ${allocations.erssan}) * ${share}))`) }).from(allocations).innerJoin(receivables, eq(receivables.id, allocations.receivableId))
    .leftJoin(documents, eq(documents.id, receivables.documentId)).leftJoin(water, eq(water.documentId, documents.id)).where(and(gte(allocations.at, from), lt(allocations.at, to)))
  return amount
}

/** Cuánto de lo que deben los socios al terminar un mes es tasa ERSSAN o IVA. `feeOwed`: lo que dicen los libros que hay que depositar. */
async function taxesOwed(month: string, feeOwed: number) {
  const db = getDb(), end = monthRange(month).to, paid = lt(allocations.at, end)
  const [[deposits], [fee], [billed], [collected]] = await Promise.all([
    db.select({ amount: number(sql`sum(${erssanDeposits.amount})`) }).from(erssanDeposits).where(and(lte(erssanDeposits.depositedOn, monthDays(month).to), or(isNull(erssanDeposits.voidedAt), gte(erssanDeposits.voidedAt, end)))),
    db.select({ amount: number(sql`sum(${allocations.erssan})`) }).from(allocations).where(paid),
    db.select({ amount: number(sql`sum(${sign} * ${documents.vat})`) }).from(documents).where(and(isValid, lt(documents.issuedAt, end))),
    db.select({ amount: number(sql`round(sum(${allocations.amount} * ${documents.vat}::numeric / nullif(${documents.total}, 0)))`) }).from(allocations).innerJoin(receivables, eq(receivables.id, allocations.receivableId)).innerJoin(documents, eq(documents.id, receivables.documentId)).where(paid),
  ])
  return feeOwed + deposits.amount - fee.amount + billed.amount - collected.amount
}

type Item = { item?: number; name: string; unit?: string; value?: number; style?: RowStyle; unread?: number }
const items = (title: string, listed: [name: string, unit: string, value?: number][]): Item[] => [{ name: title, style: "title" }, ...listed.map(([name, unit, value], index) => ({ item: index + 1, name, unit, value }))]

async function monthlyReport({ month }: ReportParams): Promise<Item[]> {
  const [{ counts, unread }, { rows, result }, collected] = await Promise.all([connectionsAt(month), trialBalance(monthRange(month)), waterCollected(month)]), closing = (key: AccountKey) => rows.find((row) => row.key === key)?.closing ?? 0
  const sold = rows.find((row) => row.key === "servicio"), water = sold ? sold.credit - sold.debit : 0, owed = closing("cobrar") - await taxesOwed(month, 0 - closing("tasa"))
  const spent = rows.filter((row) => row.kind === "gasto" && row.debit !== row.credit).map((row): Item => ({ name: row.name, unit: "Gs.", value: row.debit - row.credit }))
  return [
    ...items(`Anexo XVI: información comercial y técnica operativa, ${periodName(month).toLowerCase()}`, [
      ["Conexiones con micromedición", "N.º", counts[0]], ["Conexiones directas, sin micromedición", "N.º", counts[1]], ["Conexiones con el medidor trancado", "N.º", counts[2]], ["Conexiones con el medidor enterrado", "N.º", counts[3]], ["Conexiones cortadas", "N.º", counts[4]], ["Total de conexiones", "N.º", counts[5]],
      ["Volumen total facturado", "m³", counts[6]], ["Volumen total micromedido", "m³", counts[7]], ["Conexiones habilitadas de alcantarillado sanitario", "N.º"], ["Conexiones facturadas de alcantarillado sanitario", "N.º"],
      ["Volumen total captado en planta", "m³"], ["Volumen total captado en otras fuentes (pozos)", "m³"], ["Volumen total comprado de otras empresas", "m³"], ["Volumen para lavado de filtros", "m³"], ["Volumen total bombeado a la ciudad", "m³"], ["Volumen de consumo de la ciudad", "m³"], ["Volumen de venta en camiones cisterna", "m³"],
      ["Sulfato de aluminio", "kg"], ["Cal hidratada", "kg"], ["Cloro", "kg"], ["Hipoclorito de sodio (aclarar la concentración)", "kg"], ["Hipoclorito de calcio (aclarar la concentración)", "kg"], ["Polímeros", "kg"],
      ["Fuerza motriz para la producción", "Gs."], ["Fuerza motriz para la producción", "kW"], ["Servicios personales de operación y mantenimiento", "Gs."],
    ]).map((row, index) => (index ? row : { ...row, unread })),
    ...items(`Anexo XVII: información administrativa y financiera, ${periodName(month).toLowerCase()}`, [
      ["Número total de empleados", "N.º"], ["Servicios personales del área administrativa y comercial", "Gs."], ["Costos totales de comercialización", "Gs."], ["Total de gastos de operaciones", "Gs.", result.expense],
      ["Remuneraciones ordinarias", "Gs."], ["Remuneraciones extraordinarias", "Gs."], ["Cargas sociales", "Gs."], ["Combustibles y lubricantes", "Gs."], ["Gastos de conservación y reparación", "Gs."], ["Depreciación", "Gs."], ["Productos químicos", "Gs."], ["Energía eléctrica", "Gs."], ["Gastos generales", "Gs."],
      ["Total de ingresos de operaciones", "Gs.", result.income], ["Ventas de agua potable", "Gs.", water], ["Ventas del servicio de alcantarillado sanitario", "Gs."], ["Otros ingresos de explotación", "Gs.", result.income - water],
      ["Valor de cuentas facturadas", "Gs.", water], ["Valor de cuentas cobradas", "Gs.", collected], ["Valor de cuentas por cobrar (acumuladas)", "Gs.", owed], ["Inversión presupuestada", "Gs."], ["Inversión realizada", "Gs."],
    ]),
    ...(spent.length ? [{ name: "Los gastos del ítem 4 según los libros, para repartir entre los ítems 5 a 13", style: "title" as const }, ...spent] : []),
  ]
}

export const erssan = [
  report({
    key: "tasa-erssan", title: "Tasa ERSSAN mes por mes", detail: "Cuánto se cobró de tasa, cuánto se depositó y cuánto falta depositar de cada mes", filters: ["doce"],
    rows: async ({ month }: ReportParams) => sinceFirst(await erssanMonths(yearTo(month)[0], month), (row) => row.collected || row.deposited),
    columns: [["Mes", "text", (row) => periodName(row.month)], ["Cobrado a los socios", "number", (row) => row.collected || null], ["Tasa cobrada", "number", (row) => row.fee || null], ["Depositado", "number", (row) => row.deposited || null], ["Falta depositar", "number", (row) => row.left || null]],
    note: "La tasa de lo que se cobró en un mes se deposita antes del 10 del mes siguiente (Resolución ERSSAN 3/2009).",
  }),
  report({
    key: "depositos-erssan", title: "Depósitos a la ERSSAN", detail: "Las boletas de los depósitos de la tasa, por la fecha en que se hicieron", filters: ["rango"],
    rows: ({ range: { fromText, toText } }: ReportParams) => getDb().select({ month: erssanDeposits.month, on: erssanDeposits.depositedOn, reference: erssanDeposits.reference, user: users.name, amount: erssanDeposits.amount }).from(erssanDeposits).leftJoin(users, eq(users.id, erssanDeposits.userId))
      .where(and(isNull(erssanDeposits.voidedAt), gte(erssanDeposits.depositedOn, fromText), lte(erssanDeposits.depositedOn, toText))).orderBy(asc(erssanDeposits.depositedOn), asc(erssanDeposits.id)),
    columns: [["Por lo cobrado en", "text", (row) => periodName(row.month)], ["Depositado el", "day", (row) => row.on], ["Boleta", "code", (row) => row.reference], ["Usuario", "text", (row) => row.user], ["Importe", "number", (row) => row.amount]],
  }),
  report({
    key: "informe-mensual-erssan", title: "Informe mensual a la ERSSAN", detail: "Los anexos XVI y XVII del Reglamento de Calidad, con lo que el sistema sabe ya completado", filters: ["mes"], start: "previous", rows: monthlyReport, footer: false, style: (row) => row.style,
    columns: [["Ítem", "code", (row) => row.item], ["Designación", "text", (row) => row.name], ["Unidad", "text", (row) => row.unit], ["Cantidad", "number", (row) => row.value]],
    note: ([first], { month }) => [
      `Se presenta a la ERSSAN hasta el ${dayInWords(`${shiftPeriod(month, 1)}-10`)} (Reglamento de Calidad, art. 85). Lo que está en blanco el sistema no lo sabe: se completa a mano.`,
      first.unread ? `${first.unread === 1 ? "Falta" : "Faltan"} ${counted(first.unread, "lectura", "lecturas")} de ese mes: esas conexiones están contadas con micromedición.` : "",
    ].filter(Boolean).join(" "),
  }),
]
