import { sql } from "drizzle-orm"
import { expect } from "vitest"
import { getDb } from "@/lib/db"

const rows = async (query: ReturnType<typeof sql>) => (await getDb().execute(query)).rows
const number = async (query: ReturnType<typeof sql>) => Number(Object.values((await rows(query))[0])[0])

/** Saldo de una cuenta del sistema: positivo si es deudor */
export const balance = (key: string) => number(sql`select coalesce(sum(l.debit - l.credit), 0) from journal_lines l join accounts a on a.id = l.account_id where a.key = ${key}`)

/** Lo que se tiene que cumplir después de cualquier operación: los asientos cierran y el balance dice lo mismo que las cuentas de los socios. */
export async function checkBooks() {
  expect(await rows(sql`select entry_id from journal_lines group by entry_id having sum(debit) <> sum(credit)`), "asientos que no cierran").toEqual([])
  expect(await rows(sql`
    select r.id, r.paid, coalesce(sum(a.amount), 0) as covered, least(r.erssan, r.paid) as fee, coalesce(sum(a.erssan), 0) as covered_fee from receivables r left join allocations a on a.receivable_id = r.id
    group by r.id having r.paid <> coalesce(sum(a.amount), 0) or least(r.erssan, r.paid) <> coalesce(sum(a.erssan), 0)`), "deudas cuyo pago no sale de los cobros").toEqual([])
  expect(await rows(sql`
    select p.id, p.amount, coalesce(sum(a.amount), 0) as used from payments p left join allocations a on a.payment_id = p.id
    group by p.id having coalesce(sum(a.amount), 0) not between 0 and (case when p.voided_at is null then p.amount else 0 end)`), "cobros usados de más").toEqual([])
  expect(await rows(sql`select d.id, d.total, sum(l.total) as lines from documents d join document_lines l on l.document_id = d.id group by d.id having d.total + d.rounding <> sum(l.total) or d.vat <> sum(l.vat)`), "comprobantes que no suman").toEqual([])

  const owed = await number(sql`select coalesce(sum(total - paid), 0) from receivables where voided_at is null`)
  const favor = await number(sql`select (select coalesce(sum(amount), 0) from payments where voided_at is null) - (select coalesce(sum(amount), 0) from allocations)`)
  const fees = await number(sql`select (select coalesce(sum(erssan), 0) from receivables where voided_at is null) - (select coalesce(sum(amount), 0) from erssan_deposits where voided_at is null)`)
  expect(await balance("cobrar"), "cuentas por cobrar").toBe(owed)
  expect(await balance("favor"), "saldos a favor").toBe(favor ? -favor : 0)
  expect(await balance("tasa"), "tasa ERSSAN a depositar").toBe(fees ? -fees : 0)
  // Nadie puede deber y tener a favor a la vez: el saldo se aplica solo
  expect(await rows(sql`
    select c.id from connections c where exists (select 1 from receivables r where r.connection_id = c.id and r.voided_at is null and r.paid < r.total)
    and (select coalesce(sum(p.amount), 0) from payments p where p.connection_id = c.id and p.voided_at is null) > (select coalesce(sum(a.amount), 0) from allocations a join payments p on p.id = a.payment_id where p.connection_id = c.id)`), "saldos a favor sin aplicar").toEqual([])
}
