import { History } from "lucide-react"
import Link from "@/components/link"
import { FilterForm, SelectFilter } from "@/components/filters"
import { EmptyTable, Pager, TableHeading } from "@/components/page-parts"
import { Card } from "@/components/ui/card"
import { auditGroups, type AuditGroup } from "@/lib/domain/audit"
import { formatDateTime, parseRange } from "@/lib/domain/dates"
import { choiceParam, dayParam, idParam, pageParam, type SearchParams } from "@/lib/search-params"
import { listAudit, listAuditPeople } from "@/lib/services/audit"

export async function AuditSection({ params }: { params: Awaited<SearchParams> }) {
  const group = choiceParam(params.tema, Object.keys(auditGroups) as AuditGroup[]), userId = idParam(params.usuario), from = dayParam(params.desde), to = dayParam(params.hasta), page = pageParam(params.pagina)
  const [{ rows, hasMore }, people] = await Promise.all([
    listAudit({ page, ...(group && { group }), ...(userId && { userId }), ...(from && { from: parseRange(from, from).from }), ...(to && { to: parseRange(to, to).to }) }),
    listAuditPeople(),
  ])
  const link = (next: number) => `/ajustes?${new URLSearchParams({ seccion: "auditoria", ...(group && { tema: group }), ...(userId && { usuario: String(userId) }), ...(from && { desde: from }), ...(to && { hasta: to }), ...(next > 1 && { pagina: String(next) }) })}`
  return <Card className="table-card">
    <TableHeading title="Lo que se hizo"><FilterForm keep={{ seccion: "auditoria" }} className="filter-form filter-controls">
      <SelectFilter name="tema" label="Tema" all="Todos los temas" options={Object.entries(auditGroups)} value={group} />
      <SelectFilter name="usuario" label="Persona" all="Todas las personas" options={people.map((person) => [person.id, person.name])} value={userId} />
      <label><span className="sr-only">Desde</span><input type="date" name="desde" defaultValue={from ?? ""} title="Desde" /></label><label><span className="sr-only">Hasta</span><input type="date" name="hasta" defaultValue={to ?? ""} title="Hasta" /></label>
    </FilterForm></TableHeading>
    {rows.length ? <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th className="phone-hidden">Cuándo</th><th className="phone-hidden">Quién</th><th>Qué hizo</th><th>Detalle</th></tr></thead><tbody>
      {rows.map((row) => <tr key={row.id}><td className="mono-cell phone-hidden">{formatDateTime(row.at)}</td><td className="phone-hidden">{row.user}</td><td className="link-cell wrap-cell"><strong>{row.label}</strong>{row.subject && <small className="cell-detail">{row.href ? <Link href={row.href}>{row.subject}</Link> : row.subject}</small>}<small className="cell-detail phone-only">{formatDateTime(row.at)} · {row.user}</small></td><td className="wrap-cell">{row.text}{row.reason && <small className="cell-detail">Motivo: {row.reason}</small>}</td></tr>)}
    </tbody></table></div> : <EmptyTable icon={History} title="No hay nada con esos filtros" />}
    <Pager page={page} shown={rows.length} hasMore={hasMore} link={link} noun="movimientos" />
  </Card>
}
