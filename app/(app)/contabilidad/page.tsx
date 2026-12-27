import { Coins } from "lucide-react"
import type { Metadata } from "next"
import Link from "@/components/link"
import { FilterForm, PeriodFilter } from "@/components/filters"
import { linkButton, PageHeading, SectionTabs } from "@/components/page-parts"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import { localDate, parseRange } from "@/lib/domain/dates"
import { bookkeepers, entryKinds } from "@/lib/domain/labels"
import { periodName, periodsBetween } from "@/lib/domain/periods"
import { choiceParam, dayParam, idParam, pageParam, periodParam, type SearchParams } from "@/lib/search-params"
import { listPeriods } from "@/lib/services/periods"
import { AccountsSection, EntryButtons, NewAccountButton } from "./accounts-section"
import { BalanceSection, JournalSection, LedgerSection } from "./books-section"
import { ErssanSection } from "./erssan-section"
import { booksHref } from "./parts"
import { AgingSection, SalesSection } from "./sales-section"

export const metadata: Metadata = { title: "Contabilidad" }

const sections = { erssan: "Tasa ERSSAN", diario: "Libro diario", mayor: "Libro mayor", balance: "Sumas y saldos", ventas: "Libro de ventas", antiguedad: "Deudas por antigüedad", cuentas: "Plan de cuentas" }
type Section = keyof typeof sections
const descriptions: Record<Section, string> = {
  erssan: "Lo que se cobró de tasa, lo que se depositó y lo que falta.",
  diario: "Todos los asientos. Los de facturas, cobros, notas y depósitos se hacen solos.",
  mayor: "Los movimientos de una cuenta, con el saldo que fue quedando.",
  balance: "Qué se movió en cada cuenta y cómo quedó.",
  ventas: "Las facturas y notas emitidas, con su IVA.",
  antiguedad: "Quiénes deben, y desde hace cuánto.",
  cuentas: "Con qué nombre y código se ordena la contabilidad.",
}

export default async function BooksPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePage(bookkeepers)
  const params = await searchParams, section = choiceParam(params.seccion, Object.keys(sections) as Section[]) ?? "erssan", today = localDate(new Date()), thisMonth = today.slice(0, 7), page = pageParam(params.pagina)
  const range = parseRange(dayParam(params.desde) ?? undefined, dayParam(params.hasta) ?? undefined)
  const oldest = (await listPeriods()).at(-1)?.period ?? thisMonth, first = oldest < thisMonth ? oldest : thisMonth, months = periodsBetween(first, thisMonth), month = months.find((option) => option === periodParam(params.mes)) ?? thisMonth
  return <>
    <PageHeading title="Contabilidad" description={descriptions[section]}>
      {section === "erssan" && <FilterForm keep={{ seccion: "erssan" }}><PeriodFilter name="mes" options={[...months].reverse().map((option) => [option, periodName(option)])} value={month} /></FilterForm>}
      {section === "diario" && <EntryButtons today={today} />}
      {section === "mayor" && <Link href="/cobros/arqueo" className={linkButton()}><Coins data-icon="inline-start" /> Arqueo de caja</Link>}
      {section === "balance" && <PrintButton />}
      {section === "cuentas" && <NewAccountButton />}
    </PageHeading>
    <SectionTabs label="Libros" current={section} items={Object.entries(sections).map(([key, label]) => ({ key, label, href: key === "erssan" ? "/contabilidad" : booksHref(key) }))} />
    {section === "erssan" && <ErssanSection month={month} first={first} today={today} />}
    {section === "diario" && <JournalSection range={range} kind={choiceParam(params.tipo, entryKinds)} page={page} />}
    {section === "mayor" && <LedgerSection range={range} accountId={idParam(params.cuenta)} page={page} />}
    {section === "balance" && <BalanceSection range={range} />}
    {section === "ventas" && <SalesSection range={range} page={page} />}
    {section === "antiguedad" && <AgingSection page={page} />}
    {section === "cuentas" && <AccountsSection />}
  </>
}
