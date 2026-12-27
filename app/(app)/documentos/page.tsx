import { FileSignature, Landmark, Users } from "lucide-react"
import type { Metadata } from "next"
import Form from "next/form"
import Link from "@/components/link"
import { linkButton, Notice, PageHeading, SectionCard, SectionTabs } from "@/components/page-parts"
import { FieldView } from "@/components/quick-form"
import { Button } from "@/components/ui/button"
import { requirePage } from "@/lib/auth"
import { assemblyLabels, ordinaryAgenda, readAssembly, usualPosts } from "@/lib/domain/assembly"
import { addDays } from "@/lib/domain/dates"
import { bookkeepers, viewers } from "@/lib/domain/labels"
import { hrefWith } from "@/lib/domain/links"
import { choiceParam, textParam, type SearchParams } from "@/lib/search-params"
import { getContract } from "@/lib/services/papers"

export const metadata: Metadata = { title: "Documentos" }

const sections = { socios: "Para asociarse", ordinaria: assemblyLabels.ordinaria, extraordinaria: assemblyLabels.extraordinaria }
type Section = keyof typeof sections

async function MemberSection({ admin }: { admin: boolean }) {
  const { own } = await getContract()
  return <div className="split-grid">
    <SectionCard icon={Users} title="Solicitud de ingreso y de conexión" detail="Una hoja para completar a mano, con lo que hay que presentar">
      <p className="modal-text">Pide lo del artículo 11 del Reglamento de Calidad: los datos de la persona y del inmueble, si es dueño o inquilino, y la conformidad del propietario. Abajo tiene el lugar para la resolución de la Comisión Directiva.</p>
      <div className="card-foot link-actions"><Link href="/documentos/solicitud" className={linkButton()}>Ver e imprimir</Link></div>
    </SectionCard>
    <SectionCard icon={FileSignature} blue title="Contrato de servicio" detail={own ? "El texto de la junta" : "El texto que trae el sistema"}>
      <p className="modal-text">Las normas para ser socio, los derechos y las obligaciones: el agua garantizada, los plazos, el corte, los reclamos, las asambleas, las rendiciones de cuentas y las elecciones.</p>
      <div className="card-foot link-actions"><Link href="/documentos/contrato" className={linkButton()}>Ver e imprimir</Link>{admin && <Link href="/ajustes?seccion=contrato" className="text-link">Cambiar el texto</Link>}</div>
    </SectionCard>
    <div className="wide-field"><Notice title="Para un socio que ya está cargado">Se imprimen desde su cuenta, en «Papeles», con todos sus datos puestos. Ahí están también su estado de cuenta y la constancia de no adeudar.</Notice></div>
  </div>
}

/** Los números del ejercicio, que es el año: hasta septiembre el que pasó, y después el que está por cerrar */
function YearAccounts() {
  const year = Number(addDays(90).slice(0, 4)) - 1, days = { desde: `${year}-01-01`, hasta: `${year}-12-31` }
  const report = (key: string, label: string) => <Link href={hrefWith(`/reportes/${key}`, days)} className="text-link">{label}</Link>
  return <Notice title={`Las cuentas de ${year}`}>Lo que se presenta para aprobar: {report("rendicion-de-cuentas", "la rendición de cuentas")}, con lugar para las firmas; {report("estado-de-resultados", "el estado de resultados")} y {report("balance-general", "el balance")}.</Notice>
}

export default async function DocumentsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(viewers), params = await searchParams, section = choiceParam(params.seccion, Object.keys(sections) as Section[]) ?? "socios"
  const written = readAssembly((key) => textParam(params[key])), started = params.orden !== undefined, ordinary = section === "ordinaria"
  return <>
    <PageHeading title="Documentos" description="Papeles listos para imprimir y firmar, con el membrete de la junta." />
    <SectionTabs label="Clases de documentos" current={section} items={(Object.keys(sections) as Section[]).map((key) => ({ key, label: sections[key], href: key === "socios" ? "/documentos" : `/documentos?seccion=${key}` }))} />
    {section === "socios" ? <MemberSection admin={user.role === "administrador"} />
      : <SectionCard icon={Landmark} title={assemblyLabels[section]} detail={ordinary ? "Todos los años, dentro de los 60 días del cierre del ejercicio" : "La pide la Comisión Directiva, el Síndico o un tercio de los socios con voto"}>
        <Form action="/documentos/convocatoria" prefetch={false} className="quick-form">
          <div className="form-grid">
            <input type="hidden" name="tipo" value={section} />
            <FieldView field={{ name: "fecha", label: "Fecha", type: "date", value: written.on, optional: true, help: "Se convoca con 30 días de anticipación" }} />
            <FieldView field={{ name: "hora", label: "Hora", type: "time", value: written.time, optional: true }} />
            <FieldView field={{ name: "lugar", label: "Lugar", value: written.place, optional: true, wide: true, placeholder: "Escuela San Carlos, Ruta 1 km 20" }} />
            <FieldView field={{ name: "orden", label: "Orden del día", type: "textarea", rows: 6, wide: true, optional: true, value: (started ? written.agenda : ordinary ? ordinaryAgenda : []).join("\n"), help: ordinary ? "Un punto por renglón" : "Un punto por renglón. Solo se puede tratar lo que esté acá" }} />
            <FieldView field={{ name: "cargos", label: "Cargos que se eligen", type: "textarea", rows: 4, wide: true, optional: true, value: (started ? written.posts : ordinary ? usualPosts : []).join("\n"), help: "Uno por renglón. Vacío si no hay elecciones" }} />
          </div>
          <div className="modal-actions"><Button type="submit" className="primary-action">Preparar los papeles</Button></div>
        </Form>
        <p className="card-note">Salen la convocatoria, las notas a los organismos, el padrón, la planilla de asistencia, la ficha de los candidatos y el acta. No se guarda nada: si cambia algo, se vuelven a imprimir.</p>
        {ordinary && bookkeepers.includes(user.role) && <YearAccounts />}
      </SectionCard>}
  </>
}
