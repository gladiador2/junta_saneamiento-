import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import Link from "@/components/link"
import { ContractPaper, RequestPaper } from "@/components/member-papers"
import { linkButton, Notice, PageHeading, SectionTabs } from "@/components/page-parts"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import { assemblyLabels, assemblyWarnings, readAssembly } from "@/lib/domain/assembly"
import { localDate } from "@/lib/domain/dates"
import { viewers } from "@/lib/domain/labels"
import { choiceParam, textParam, type ParamValue, type SearchParams } from "@/lib/search-params"
import { listCategories } from "@/lib/services/catalog"
import { contractValues, getContract, rollOf } from "@/lib/services/papers"
import { getSettings } from "@/lib/services/settings"
import { AttendancePaper, CandidatePaper, LettersPaper, MinutesPaper, RollPaper, SummonsPaper, UnpaidPaper, type AssemblyProps } from "./assembly"

const blank = { solicitud: "Solicitud de ingreso", contrato: "Contrato de servicio" }
const assembly = { convocatoria: "Convocatoria", notas: "Notas a los organismos", padron: "Padrón", "no-habilitados": "Sin derecho a voto", asistencia: "Asistencia", candidatura: "Candidatos", acta: "Acta" }
type BlankKey = keyof typeof blank
type AssemblyKey = keyof typeof assembly
const papers = { ...blank, ...assembly }
type PaperKey = BlankKey | AssemblyKey
type Props = { params: Promise<{ papel: string }>; searchParams: SearchParams }

const paperOf = async (params: Props["params"]) => choiceParam((await params).papel, Object.keys(papers) as PaperKey[])
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: papers[(await paperOf(params)) ?? "solicitud"] })

async function BlankPaper({ paper }: { paper: BlankKey }) {
  const junta = await getSettings()
  if (paper === "solicitud") return <RequestPaper junta={junta} account={null} categories={(await listCategories()).map((category) => category.name)} />
  const [{ text }, values] = await Promise.all([getContract(), contractValues(null)])
  return <ContractPaper junta={junta} text={text} values={values} />
}

/** Los datos de la asamblea van en la dirección, y con ellos se arman todos sus papeles */
const keys = ["tipo", "fecha", "hora", "lugar", "orden", "cargos"] as const
const queryOf = (params: Record<string, ParamValue>) => new URLSearchParams(keys.flatMap((key) => (params[key] === undefined ? [] : [[key, textParam(params[key])]])))

async function AssemblyPaper({ paper, params }: { paper: AssemblyKey; params: Record<string, ParamValue> }) {
  const props: AssemblyProps = { junta: await getSettings(), assembly: readAssembly((key) => textParam(params[key])), today: localDate(new Date()) }
  const roll = ["padron", "no-habilitados", "asistencia", "acta"].includes(paper) ? await rollOf(props.today) : [], warnings = paper === "convocatoria" ? assemblyWarnings(props.assembly, props.today) : []
  return <>
    <div className="no-print paper-notes">
      {warnings.length > 0 && <Notice tone="warn" title="Antes de publicarla">{warnings.join(" ")}</Notice>}
      {paper === "convocatoria" && <Notice title="Cómo se publica">Durante cinco días como mínimo, por todos los medios de la comunidad: radio, afiches, escuelas, iglesias, altavoces e invitaciones personales. Son los plazos del estatuto modelo: si el de la junta dice otra cosa, vale el suyo.</Notice>}
      {(paper === "padron" || paper === "asistencia") && <Notice title="Es el padrón de hoy">Volvé a imprimirlo el día de la asamblea: quien pague hasta entonces recupera su voto.</Notice>}
      {paper === "no-habilitados" && <Notice tone="warn" title="Es para la mesa">Dice cuánto debe cada uno: no lo publiques.</Notice>}
    </div>
    {paper === "convocatoria" && <SummonsPaper {...props} />}
    {paper === "notas" && <LettersPaper {...props} />}
    {paper === "padron" && <RollPaper {...props} roll={roll} />}
    {paper === "no-habilitados" && <UnpaidPaper {...props} roll={roll} />}
    {paper === "asistencia" && <AttendancePaper {...props} roll={roll} />}
    {paper === "candidatura" && <CandidatePaper {...props} />}
    {paper === "acta" && <MinutesPaper {...props} roll={roll} />}
  </>
}

export default async function DocumentPage({ params, searchParams }: Props) {
  await requirePage(viewers)
  const paper = await paperOf(params), given = await searchParams, query = queryOf(given), { kind } = readAssembly((key) => textParam(given[key]))
  if (!paper) notFound()
  const forAssembly = paper in assembly
  return <>
    <PageHeading title={papers[paper]} description={forAssembly ? assemblyLabels[kind] : "En blanco, para completar a mano"}>
      <Link href={forAssembly ? `/documentos?seccion=${kind}&${query}` : "/documentos"} className={linkButton()}><ArrowLeft data-icon="inline-start" /> {forAssembly ? "Cambiar los datos" : "Documentos"}</Link><PrintButton />
    </PageHeading>
    <SectionTabs label={forAssembly ? "Papeles de la asamblea" : "Papeles en blanco"} current={paper} items={Object.entries(forAssembly ? assembly : blank).map(([key, label]) => ({ key, label, href: `/documentos/${key}${forAssembly && query.size ? `?${query}` : ""}` }))} />
    {forAssembly ? <AssemblyPaper paper={paper as AssemblyKey} params={given} /> : <BlankPaper paper={paper as BlankKey} />}
  </>
}
