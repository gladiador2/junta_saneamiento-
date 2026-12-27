import { ArrowRight, CircleCheck, CircleHelp, Gauge, ShieldCheck, TriangleAlert, Upload, WandSparkles } from "lucide-react"
import Link from "@/components/link"
import { importReadingsAction } from "@/app/actions/import"
import { estimateMissingAction, estimateReadingAction } from "@/app/actions/readings"
import { ActionButton } from "@/components/action-button"
import { FilterForm, SearchBox, SelectFilter } from "@/components/filters"
import { ModalButton } from "@/components/overlays"
import { EmptyTable, linkButton, Pager, PersonCell } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { ReadingInput } from "@/components/reading-input"
import { SheetForm } from "@/components/sheet-form"
import { Card } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { localDate } from "@/lib/domain/dates"
import { accountCode, counted, readingsLeft } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { formatGs, formatM3, formatPercent } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { previewBills } from "@/lib/services/billing"
import { listZones } from "@/lib/services/catalog"
import type { Period } from "@/lib/services/periods"
import { listReadings, type readingProgress, type ReadingRow, type ReadingState } from "@/lib/services/readings"
import type { Settings } from "@/lib/services/settings"
import { readingStates } from "./filters"

const stateLabels: Record<ReadingState, string> = { pendientes: "Las que faltan", leidas: "Las cargadas", revisar: "Para revisar" }

function EstimateButton({ row, name }: { row: ReadingRow; name: string }) {
  return <ModalButton variant="icon" hint={`No se pudo leer el medidor de ${name}`} label={<CircleHelp size={16} />} title="No se pudo leer el medidor"><QuickForm button="Estimar" saved="Consumo estimado" onSave={estimateReadingAction.bind(null, row.connectionId)} intro={<p className="modal-text">{name} · {row.meterNumber}. Se factura un consumo estimado. Si no se pudo entrar o ver, la diferencia se ajusta sola en la próxima lectura; si el medidor no funciona, queda así.</p>} fields={[
    { name: "reason", label: "Qué pasó", options: [["sin acceso", "No se pudo entrar o ver el medidor"], ["medidor averiado", "El medidor no funciona"]], value: row.estimateReason ?? "sin acceso", wide: true },
    { name: "m3", label: "Consumo estimado", type: "number", unit: "m³", optional: row.average !== null, value: row.estimateReason ? row.m3 : null, help: row.average === null ? "No tiene lecturas anteriores para promediar" : "Vacío: el promedio de sus últimas cuatro lecturas" },
    { name: "meterNow", label: "Lo que marca el medidor nuevo", type: "number", unit: "m³", optional: true, help: "Solo si ya se cambió: el mes que viene se cuenta desde ahí", when: ["reason", "medidor averiado"] },
  ]} /></ModalButton>
}

/** Lo que se anotó en papel o en el celular durante el recorrido */
function ImportReadings({ zone }: { zone?: { id: number; name: string } }) {
  const today = localDate(new Date())
  return <ModalButton label={<><Upload data-icon="inline-start" /> Importar CSV</>} title="Importar lecturas" wide>
    <SheetForm titles={["Cuenta", "Medidor", "Lectura actual"]} action={importReadingsAction} button="Cargar lecturas" fields={[{ name: "readOn", label: "Cuándo se leyeron", type: "date", value: today, max: today }]}>
      <p className="modal-text">Bajá la hoja, completá la columna «Lectura actual» y pegá las celdas acá, o elegí el archivo CSV. A quien no tenga nada escrito se lo deja sin leer. Si algo está mal, no se carga nada y se dice en qué fila.</p>
      <p className="link-actions"><a href={hrefWith("/lecturas/csv", { ver: "pendientes", zona: zone?.id })} download className="text-link">Bajar la hoja con las que faltan{zone && ` de ${zone.name}`}</a></p>
    </SheetForm>
  </ModalButton>
}

type SectionProps = {
  junta: Settings
  period: Period
  progress: Awaited<ReturnType<typeof readingProgress>>
  filter: { text: string; zoneId: number | null; state: ReadingState | null; page: number }
  /** Quién ve los importes, además de las lecturas */
  amounts: boolean
  canEdit: boolean
}

export async function ReadingsSection({ junta, period: { period }, progress, filter, amounts, canEdit }: SectionProps) {
  const { rows, hasMore } = await listReadings(period, filter), [zones, preview] = await Promise.all([listZones(), amounts && rows.length ? previewBills({ period, connectionIds: rows.map((row) => row.connectionId) }) : null])
  const pending = progress.total - progress.read, advance = progress.total ? Math.round((progress.read / progress.total) * 100) : 0, taxed = junta.vatRegime === "gravada", month = periodName(period)
  const complete = filter.state === "pendientes" && !filter.text && !filter.zoneId
  const link = (page: number) => hrefWith("/lecturas", { buscar: filter.text, zona: filter.zoneId, ver: filter.state, pagina: page })
  // Lo ya facturado muestra lo que se cobró; lo demás, lo que se cobraría
  const billOf = (row: ReadingRow) => {
    if (row.billed) return { ...row.billed, others: row.billed.total + row.billed.rounding - row.billed.water - row.billed.erssan }
    const found = preview?.rows.find((item) => item.connectionId === row.connectionId)
    return found && !found.skip ? { water: found.water, others: found.others + found.late, vat: found.vat, erssan: found.erssan, total: found.total } : null
  }
  const bills = new Map(rows.map((row) => [row.connectionId, billOf(row)])), estimatedTotal = [...bills.values()].reduce((sum, bill) => sum + (bill?.total ?? 0), 0)
  return <>
    <div className="billing-summary">
      <div className="billing-month"><span className="billing-icon"><Gauge size={19} /></span><div><strong>Lecturas de {month.split(" ")[0].toLowerCase()}</strong><span>{progress.total ? `${progress.read} de ${progress.total} medidores cargados` : readingsLeft(progress)}{progress.estimated > 0 && `, ${counted(progress.estimated, "estimado", "estimados")}`}</span></div></div>
      {progress.total > 0 && <div className="billing-progress"><div><span>Avance de carga</span><strong>{advance} %</strong></div><Progress value={advance} aria-label="Avance de carga" /></div>}
      <div className="billing-period"><span>Período</span><strong>{month}</strong></div>
    </div>
    <Card className="table-card billing-table-card">
      <div className="table-toolbar billing-toolbar"><div><h2>Lecturas de medidores</h2><p>{canEdit ? "Se guarda al salir de cada casillero. Con Enter pasás al siguiente." : "El consumo y lo que se va a cobrar con cada lectura."}</p></div>
        <div className="billing-tools"><span className="inline-legend"><i /> Consumo inusual</span>
          {canEdit && pending > 0 && <ActionButton action={estimateMissingAction} ask={`Se estima el consumo de las que faltan (${pending}) con el promedio de sus últimas cuatro lecturas. Si después se puede leer alguna, cargala y listo.`}><WandSparkles data-icon="inline-start" /> Estimar las que faltan</ActionButton>}
          {canEdit && <ImportReadings zone={zones.find((zone) => zone.id === filter.zoneId)} />}</div></div>
      <div className="table-toolbar table-filters"><FilterForm><SearchBox placeholder="Socio, cuenta, medidor o dirección" value={filter.text} /><div className="filter-controls"><SelectFilter name="zona" label="Zona" all="Todas las zonas" options={zones.map((zone) => [zone.id, zone.name])} value={filter.zoneId} /><SelectFilter name="ver" label="Cuáles" all="Todas" options={readingStates.map((state) => [state, stateLabels[state]])} value={filter.state} /></div></FilterForm></div>
      {!rows.length ? complete ? <EmptyTable icon={CircleCheck} title="No falta ninguna lectura">Ya se pueden revisar los importes y emitir.</EmptyTable> : <EmptyTable icon={Gauge} title="No hay lecturas para mostrar">{filter.text || filter.zoneId || filter.state ? "Probá con otro filtro." : "Ninguna conexión con medidor se factura en este período."}</EmptyTable>
        : <div className="table-scroll"><table className={`data-table billing-table reading-table ${amounts ? "" : "only-readings"}`}><thead><tr><th>Socio / medidor</th><th className="reading-place">Dirección</th><th className="number-head">Lectura anterior</th><th>Lectura actual</th><th>Consumo</th>{amounts && <><th className="number-head">Agua</th><th className="number-head">Otros</th>{taxed && <th className="number-head">IVA incluido</th>}<th className="number-head">ERSSAN {formatPercent(junta.erssanRate)}</th><th className="number-head">Total</th></>}<th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
          {rows.map((row) => {
            const bill = bills.get(row.connectionId), code = accountCode(junta.accountPrefix, row.number)
            return <tr key={row.connectionId}>
              <td className="reading-who"><PersonCell name={row.customer} detail={`${code} · ${row.meterNumber ?? "sin número"}`} href={amounts ? `/socios/${row.connectionId}` : undefined} blue={row.status === "cortada"} /></td>
              <td className="reading-place"><strong>{row.address}</strong><small className="cell-detail">{[row.zone, row.reference].filter(Boolean).join(" · ")}</small></td>
              <td className="mono-cell number-cell reading-before" data-label="Anterior">{formatM3(row.previous)}{row.carried > 0 && <small className="cell-detail">+ {formatM3(row.carried)} del anterior</small>}</td>
              <td className="reading-now" data-label="Actual">{canEdit && !row.documentId ? <ReadingInput connectionId={row.connectionId} name={row.customer} value={row.current} estimated={row.estimateReason !== null} /> : <span className="mono-cell">{row.current === null ? "—" : formatM3(row.current)}</span>}</td>
              <td className="reading-use" data-label="Consumo">{row.m3 === null ? <span className="muted-money">—</span> : <span className={`consumption-value ${row.unusual ? "unusual-consumption" : ""}`} title={row.average === null ? undefined : `Su promedio es de ${formatM3(row.average)}`}>{formatM3(row.m3)}{row.unusual && <TriangleAlert size={13} aria-label="Consumo inusual" />}</span>}{row.estimateReason && <small className="cell-detail">Estimado</small>}</td>
              {amounts && <><td className="money-cell">{bill ? formatGs(bill.water) : "—"}</td><td className="money-cell muted-money">{bill?.others ? formatGs(bill.others) : "—"}</td>{taxed && <td className="money-cell muted-money">{bill ? formatGs(bill.vat) : "—"}</td>}<td className="money-cell muted-money">{bill ? formatGs(bill.erssan) : "—"}</td><td className="money-cell total-money">{bill ? formatGs(bill.total) : "—"}</td></>}
              <td className="reading-actions"><div className="row-actions">{row.documentId ? amounts ? <Link href={`/comprobantes/${row.documentId}`} className="text-link">Factura</Link> : <span>Facturada</span> : canEdit && <EstimateButton row={row} name={row.customer} />}</div></td>
            </tr>
          })}
        </tbody></table></div>}
      <div className="billing-table-footer"><span><TriangleAlert size={14} /> Se marca el consumo que pasa del 160 % del promedio.</span>{amounts && rows.length > 0 && <span>{counted(rows.length, "medidor", "medidores")} · Gs. {formatGs(estimatedTotal)} con lo cargado</span>}</div>
      {(hasMore || filter.page > 1) && <Pager page={filter.page} shown={rows.length} hasMore={hasMore} link={link} noun="lecturas" />}
    </Card>
    {amounts && <div className="billing-bottom"><div><span className="billing-lock"><ShieldCheck size={16} /></span><span><strong>Validación antes de emitir</strong><small>{pending ? `${pending === 1 ? "Falta 1 lectura" : `Faltan ${pending} lecturas`}: esas facturas esperan, las demás ya se pueden emitir.` : `${progress.total ? "Todas las lecturas están cargadas" : readingsLeft(progress)}. Revisá los importes antes de emitir.`}</small></span></div><Link href="/lecturas?paso=emitir" className={linkButton("primary")}>Revisar y emitir <ArrowRight data-icon="inline-end" /></Link></div>}
  </>
}
