import type { Metadata } from "next"
import { PageHeading, SectionTabs } from "@/components/page-parts"
import { requirePage } from "@/lib/auth"
import { adminOnly } from "@/lib/domain/labels"
import { choiceParam, type SearchParams } from "@/lib/search-params"
import { AuditSection } from "./audit-section"
import { BoardSection, RulesSection } from "./board-section"
import { ContractSection } from "./contract-section"
import { ListsSection, UsersSection } from "./people-section"
import { SifenSection } from "./sifen-section"

export const metadata: Metadata = { title: "Ajustes" }

const sections = { junta: "Datos y logo", reglas: "IVA, ERSSAN, mora y cortes", contrato: "Contrato y agua", sifen: "Facturación electrónica", zonas: "Zonas y categorías", usuarios: "Usuarios", auditoria: "Auditoría" }
type Section = keyof typeof sections
const descriptions: Record<Section, string> = {
  junta: "Lo que identifica a la junta en la pantalla, en las facturas y ante la DNIT.",
  reglas: "Las reglas que se aplican al facturar y al cortar. Los importes están en Aranceles.",
  contrato: "Lo que firma cada socio, y de dónde puede retirar agua aunque se le corte el servicio.",
  sifen: "Timbrado, certificado y numeración de los comprobantes.",
  zonas: "Cómo se ordenan las conexiones y los planes.",
  usuarios: "Quiénes entran al sistema y qué puede hacer cada uno.",
  auditoria: "Quién hizo qué, y cuándo. No se puede borrar.",
}

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePage(adminOnly), params = await searchParams
  const section = choiceParam(params.seccion, Object.keys(sections) as Section[]) ?? "junta"
  return <>
    <PageHeading eyebrow="Sistema" title="Ajustes" description={descriptions[section]} />
    <SectionTabs label="Partes de los ajustes" current={section} items={Object.entries(sections).map(([key, label]) => ({ key, label, href: key === "junta" ? "/ajustes" : `/ajustes?seccion=${key}` }))} />
    {section === "junta" && <BoardSection />}
    {section === "reglas" && <RulesSection />}
    {section === "contrato" && <ContractSection />}
    {section === "sifen" && <SifenSection />}
    {section === "zonas" && <ListsSection />}
    {section === "usuarios" && <UsersSection current={user.id} />}
    {section === "auditoria" && <AuditSection params={params} />}
  </>
}
