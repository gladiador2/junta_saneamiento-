import { Download } from "lucide-react"
import { DateFilter, FilterForm } from "@/components/filters"
import { linkButton, RangePresets } from "@/components/page-parts"
import { localDate, type parseRange } from "@/lib/domain/dates"
import { hrefWith } from "@/lib/domain/links"

export type Range = ReturnType<typeof parseRange>
export type Query = Record<string, string | number | null | undefined>
export const booksHref = (section: string, query: Query = {}) => hrefWith("/contabilidad", { seccion: section, ...query })

export const CsvLink = ({ section, query }: { section: string; query?: Query }) => <a href={hrefWith("/contabilidad/csv", { seccion: section, ...query })} download className={linkButton()}><Download data-icon="inline-start" /> CSV</a>

/** Entre qué días, y lo que más se pide de un toque */
export function RangeFilter({ section, range, query = {}, children }: { section: string; range: Range; query?: Query; children?: React.ReactNode }) {
  return <FilterForm keep={{ seccion: section }}><div className="filter-controls">{children}<DateFilter name="desde" label="Desde" value={range.fromText} /><DateFilter name="hasta" label="Hasta" value={range.toText} /><CsvLink section={section} query={{ ...query, desde: range.fromText, hasta: range.toText }} /></div></FilterForm>
}
export const RangeLinks = ({ section, query = {} }: { section: string; query?: Query }) => <RangePresets today={localDate(new Date())} link={(range) => booksHref(section, { ...query, ...range })} />
