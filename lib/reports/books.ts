import { and, asc, count, eq, gte, inArray, lt, lte, not, notInArray, sql, type SQL } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { accounts, documents, journalEntries, journalLines } from "@/lib/db/schema"
import { parseRange } from "@/lib/domain/dates"
import { bookkeepers, viewers, type AccountKey, type AccountKind } from "@/lib/domain/labels"
import { percentOf } from "@/lib/domain/money"
import { monthDays, periodName, shortPeriod } from "@/lib/domain/periods"
import { reportsOf, yearTo, type Column, type ReportParams, type RowStyle } from "@/lib/domain/report"
import { accountLedger, listAccounts, trialBalance } from "@/lib/services/bookkeeping"
import { listCounts } from "@/lib/services/cash"
import { monthRange } from "@/lib/services/erssan"
import { isValid, sign } from "@/lib/services/reports"
import { add, everyPage, sinceFirst } from "./shared"

const report = reportsOf("caja", bookkeepers)
type Range = ReportParams["range"]
const net = sql<number>`sum(${journalLines.debit} - ${journalLines.credit})`.mapWith(Number)
const dated = ({ fromText, toText }: Range) => and(gte(journalEntries.date, fromText), lte(journalEntries.date, toText))
/** Dónde está el dinero de la junta */
const money: (AccountKey | null)[] = ["caja", "banco"]

/** Lo que se movió en una cuenta, con lo que había antes */
const movesOf = (key: AccountKey) => async ({ range }: ReportParams) => {
  const { opening, rows } = (await accountLedger((await listAccounts()).find((row) => row.key === key)!.id, range))!
  return [{ date: null, concept: "Lo que había antes", debit: 0, credit: 0, balance: opening }, ...rows]
}
type Move = { date: string | null; concept: string; debit: number; credit: number; balance: number }
const moveColumns: Column<Move>[] = [["Fecha", "day", (row) => row.date], ["Concepto", "text", (row) => row.concept], ["Entró", "number", (row) => row.debit || null], ["Salió", "number", (row) => row.credit || null], ["Saldo", "number", (row) => row.balance, (rows) => rows.at(-1)!.balance]]

/** Cada gasto. Los redondeos son uno por factura y de pocos guaraníes: van juntos. */
async function spending(range: Range) {
  const rows = await getDb().select({ on: journalEntries.date, concept: journalEntries.concept, account: accounts.name, key: accounts.key, amount: sql<number>`${journalLines.debit} - ${journalLines.credit}`.mapWith(Number) })
    .from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(and(dated(range), eq(accounts.kind, "gasto"))).orderBy(asc(journalEntries.date), asc(journalEntries.id), asc(journalLines.id))
  const small = rows.filter((row) => row.key === "redondeo")
  return [...rows.filter((row) => row.key !== "redondeo"), ...(small.length ? [{ on: null, concept: "Redondeos de las facturas de esas fechas", account: small[0].account, amount: add(small, (row) => row.amount) }] : [])]
}

const entryMonth = sql<string>`to_char(${journalEntries.date}, 'YYYY-MM')`
/** Lo que se movió cada mes en las cuentas de unas clases */
const monthly = (months: string[], kinds: AccountKind[]) => getDb().select({ at: entryMonth.as("month"), code: accounts.code, name: accounts.name, kind: accounts.kind, amount: net })
  .from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
  .where(and(gte(journalEntries.date, `${months[0]}-01`), lte(journalEntries.date, monthDays(months.at(-1)!).to), inArray(accounts.kind, kinds))).groupBy(entryMonth, accounts.id).orderBy(asc(accounts.code))

type Line = { code?: string; name: string; amount?: number; style?: RowStyle }
const total = (name: string, amount: number): Line => ({ name, amount, style: "total" })
/** Un título, lo que lleva abajo y cuánto suma */
const section = (title: string, lines: Line[], sum: string): Line[] => [{ name: title, style: "title" }, ...lines, total(sum, add(lines, (line) => line.amount ?? 0))]
const lineColumns: Column<Line>[] = [["Código", "code", (row) => row.code], ["Cuenta", "text", (row) => row.name], ["Importe", "number", (row) => row.amount]]
type Balance = Awaited<ReturnType<typeof trialBalance>>["rows"][number]
const linesOf = (rows: Balance[], kind: AccountKind, amountOf: (row: Balance) => number): Line[] => rows.filter((row) => row.kind === kind).map((row) => ({ code: row.code, name: row.name, amount: amountOf(row) })).filter((line) => line.amount)

/**
 * De dónde vino y a dónde fue el dinero de la caja y del banco: lo que entró es positivo. Pasar de una al otro no cuenta, y lo que se anuló se descuenta.
 * Los saldos con que se empezó a usar el sistema se cargan contra el patrimonio y van aparte: ese dinero no entró, ya estaba.
 */
async function cashFlow(range: Range) {
  const db = getDb(), isMoney = sql`coalesce(${accounts.key} in ('caja', 'banco'), false)`, isStart = eq(accounts.key, "patrimonio")
  const touching = (which: SQL) => db.select({ id: journalLines.entryId }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(which)
  const moved = (which: SQL | undefined) => db.select({ key: accounts.key, name: accounts.name, amount: net }).from(journalLines).innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(and(dated(range), which)).groupBy(accounts.id)
  const [found, started] = await Promise.all([moved(and(not(isMoney), inArray(journalEntries.id, touching(isMoney)), notInArray(journalEntries.id, touching(isStart)))), moved(and(isMoney, inArray(journalEntries.id, touching(isStart))))])
  const nameOf = ({ key, name }: { key: AccountKey | null; name: string }) => (key === "cobrar" || key === "favor" ? "Cobros a los socios" : key === "tasa" ? "Tasa depositada en la ERSSAN" : name)
  return { flow: [...Map.groupBy(found, nameOf)].map(([name, rows]) => ({ name, amount: -add(rows, (row) => row.amount) })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)), started }
}

async function accountability({ range }: ReportParams): Promise<Line[]> {
  const [{ rows }, { flow, started }, listed] = await Promise.all([trialBalance(range), cashFlow(range), listAccounts()]), of = (key: AccountKey) => rows.find((row) => row.key === key), places = listed.filter((row) => money.includes(row.key))
  const held = (amountOf: (key: AccountKey) => number) => places.map((row) => ({ name: row.name, amount: amountOf(row.key!) }))
  return [
    ...section("Lo que había al empezar", held((key) => (of(key)?.opening ?? 0) + add(started.filter((row) => row.key === key), (row) => row.amount)), "Total al empezar"),
    ...section("Lo que entró", flow.filter((line) => line.amount > 0), "Total de lo que entró"),
    ...section("Lo que salió", flow.filter((line) => line.amount < 0).map((line) => ({ ...line, amount: -line.amount })), "Total de lo que salió"),
    ...section("Lo que queda", held((key) => of(key)?.closing ?? 0), "Total al terminar"),
    { name: "Además", style: "title" }, { name: "Lo que deben los socios", amount: of("cobrar")?.closing ?? 0 }, { name: "Lo que los socios tienen a favor", amount: 0 - (of("favor")?.closing ?? 0) }, { name: "Tasa ERSSAN facturada y sin depositar", amount: 0 - (of("tasa")?.closing ?? 0) },
  ]
}

async function balanceSheet({ range: { toText } }: ReportParams): Promise<Line[]> {
  const year = toText.slice(0, 4), { rows, result } = await trialBalance(parseRange(`${year}-01-01`, toText)), assets = linesOf(rows, "activo", (row) => row.closing), debts = linesOf(rows, "pasivo", (row) => -row.closing)
  const before = 0 - add(rows.filter((row) => row.kind === "ingreso" || row.kind === "gasto"), (row) => row.opening)
  const own = [...linesOf(rows, "patrimonio", (row) => -row.closing), ...(before ? [{ name: "Resultado de los años anteriores, sin pasar al patrimonio", amount: before }] : []), { name: `Resultado de ${year} hasta ese día`, amount: result.net }]
  return [...section("Activo", assets, "Total del activo"), ...section("Pasivo", debts, "Total del pasivo"), ...section("Patrimonio", own, "Total del patrimonio"), total("Total del pasivo y el patrimonio", add([...debts, ...own], (line) => line.amount ?? 0))]
}

const issuedMonth = sql<string>`to_char(${documents.issuedAt} at time zone 'Etc/GMT+3', 'YYYY-MM')`
const signed = (value: Parameters<typeof sql>[1]) => sql<number>`coalesce(sum(${sign} * ${value}), 0)`.mapWith(Number)

export const books = [
  report({
    key: "rendicion-de-cuentas", title: "Rendición de cuentas", detail: "Lo que había, lo que entró, en qué se gastó y lo que queda: para presentar a los socios", filters: ["rango"], signatures: ["Presidente/a", "Tesorero/a", "Síndico/a"], rows: accountability, footer: false, style: (row) => row.style,
    columns: [["Concepto", "text", (row) => row.name], ["Guaraníes", "number", (row) => row.amount]],
    note: "Lo que entró y salió es el dinero que pasó por la caja y el banco. Lo que se movió entre los dos no cuenta, y lo que se anuló está descontado. En lo que había al empezar están también los saldos con que se empezó a usar el sistema.",
  }),
  report({ key: "movimientos-de-caja", title: "Movimientos de caja", detail: "Todo el efectivo que entró y salió, con el saldo que fue quedando", filters: ["rango"], rows: movesOf("caja"), columns: moveColumns }),
  report({ key: "movimientos-de-banco", title: "Movimientos del banco", detail: "Lo que entró y salió de la cuenta del banco, para comparar con el extracto", filters: ["rango"], rows: movesOf("banco"), columns: moveColumns }),
  report({
    key: "arqueos", title: "Arqueos de caja", detail: "Lo que se contó cada vez, lo que decían los libros y lo que faltó o sobró", filters: ["rango"], roles: viewers,
    rows: async ({ range }: ReportParams) => (await everyPage(listCounts)).filter((row) => row.countedAt >= range.from && row.countedAt < range.to).reverse(), href: (row) => `/cobros/arqueo/${row.id}`,
    columns: [
      ["Fecha", "time", (row) => row.countedAt], ["Contó", "text", (row) => row.user], ["Según los libros", "number", (row) => row.expected, false], ["Contado", "number", (row) => row.counted, false], ["Diferencia", "number", (row) => row.counted - row.expected || null], ["Observación", "text", (row) => row.note],
    ],
  }),
  report({ key: "gastos", title: "Gastos", detail: "Uno por uno, todo lo que se gastó entre dos fechas", filters: ["rango"], rows: ({ range }: ReportParams) => spending(range), columns: [["Fecha", "day", (row) => row.on], ["Concepto", "text", (row) => row.concept], ["Cuenta", "text", (row) => row.account], ["Importe", "number", (row) => row.amount]] }),
  report({
    key: "gastos-por-cuenta", title: "Gastos por cuenta", detail: "En qué se gastó más, y qué parte del total es cada cosa", filters: ["rango"],
    rows: async ({ range }: ReportParams) => { const { rows, result } = await trialBalance(range); return linesOf(rows, "gasto", (row) => row.debit - row.credit).sort((a, b) => b.amount! - a.amount!).map((row) => ({ ...row, whole: result.expense })) },
    columns: [...lineColumns, ["Del total", "percent", (row) => percentOf(row.amount!, row.whole)]],
  }),
  report({
    key: "gastos-mes-por-mes", title: "Gastos mes por mes", detail: "Lo que se gastó en cada cosa durante doce meses", filters: ["doce"], wide: true,
    rows: async ({ month }: ReportParams) => [...Map.groupBy(await monthly(yearTo(month), ["gasto"]), (row) => row.code)].map(([code, rows]) => ({ code, name: rows[0].name, rows })),
    columns: ({ month }) => [
      ["Código", "code", (row) => row.code], ["Cuenta", "text", (row) => row.name], ...yearTo(month).map((at): Column<{ rows: { at: string; amount: number }[] }> => [shortPeriod(at), "number", ({ rows }) => rows.find((row) => row.at === at)?.amount || null]), ["Total", "number", ({ rows }) => add(rows, (row) => row.amount)],
    ],
  }),
  report({
    key: "estado-de-resultados", title: "Estado de resultados", detail: "Los ingresos y los gastos de unas fechas, y si quedó algo a favor", filters: ["rango"], footer: false, style: (row) => row.style, columns: lineColumns,
    rows: async ({ range }: ReportParams) => {
      const { rows, result } = await trialBalance(range)
      return [...section("Ingresos", linesOf(rows, "ingreso", (row) => row.credit - row.debit), "Total de ingresos"), ...section("Gastos", linesOf(rows, "gasto", (row) => row.debit - row.credit), "Total de gastos"), total("Resultado: ingresos menos gastos", result.net)]
    },
    note: "Los ingresos son lo que se facturó, se haya cobrado o no. Lo que entró de verdad está en la rendición de cuentas.",
  }),
  report({
    key: "resultados-por-mes", title: "Resultados mes por mes", detail: "Ingresos, gastos y lo que quedó, durante doce meses", filters: ["doce"],
    rows: async ({ month }: ReportParams) => {
      const months = yearTo(month), found = Map.groupBy(await monthly(months, ["ingreso", "gasto"]), (row) => row.at), of = (at: string, kind: AccountKind) => add((found.get(at) ?? []).filter((row) => row.kind === kind), (row) => row.amount)
      let kept = 0
      return sinceFirst(months, (at) => found.has(at)).map((at) => { const income = 0 - of(at, "ingreso"), expense = of(at, "gasto"); return { at, income, expense, net: income - expense, kept: (kept += income - expense) } })
    },
    columns: [["Mes", "text", (row) => periodName(row.at)], ["Ingresos", "number", (row) => row.income || null], ["Gastos", "number", (row) => row.expense || null], ["Resultado", "number", (row) => row.net || null], ["Acumulado", "number", (row) => row.kept, false]],
  }),
  report({ key: "balance-general", title: "Balance general", detail: "Lo que la junta tiene, lo que debe y su patrimonio, a una fecha", filters: ["dia"], rows: balanceSheet, footer: false, style: (row) => row.style, columns: lineColumns, note: "Las cuentas salen de lo que se cargó en el sistema: los bienes de la junta que no se hayan anotado en la contabilidad no están." }),
  report({
    key: "ventas-e-iva-por-mes", title: "Ventas e IVA por mes", detail: "Los totales del libro de ventas de cada mes, para las declaraciones", filters: ["doce"], wide: true,
    rows: ({ month }: ReportParams) => {
      const months = yearTo(month)
      return getDb().select({ at: issuedMonth.as("month"), documents: count(), taxed: signed(documents.taxed), vat: signed(documents.vat), exonerated: signed(documents.exonerated), exempt: signed(documents.exempt), rounding: signed(documents.rounding), total: signed(documents.total) }).from(documents)
        .where(and(isValid, gte(documents.issuedAt, monthRange(months[0]).from), lt(documents.issuedAt, monthRange(month).to))).groupBy(issuedMonth).orderBy(asc(issuedMonth))
    },
    columns: [
      ["Mes", "text", (row) => periodName(row.at)], ["Comprobantes", "number", (row) => row.documents], ["Gravado, sin IVA", "number", (row) => row.taxed - row.vat || null], ["IVA 10 %", "number", (row) => row.vat || null], ["Exonerado", "number", (row) => row.exonerated || null], ["Exento", "number", (row) => row.exempt || null],
      ["Redondeo", "number", (row) => -row.rounding || null], ["Total", "number", (row) => row.total],
    ],
    note: "Va por la fecha en que se emitió cada comprobante. Las notas de crédito restan y lo cancelado no está.",
  }),
]
