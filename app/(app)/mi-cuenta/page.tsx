import { KeyRound, UserRound } from "lucide-react"
import type { Metadata } from "next"
import { changePasswordAction } from "@/app/actions/session"
import { DetailRow, PageHeading, SectionCard } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { requirePage } from "@/lib/auth"
import { allRoles, roleHelp, roleLabels } from "@/lib/domain/labels"

export const metadata: Metadata = { title: "Mi cuenta" }

export default async function AccountPage() {
  const user = await requirePage(allRoles)
  return <>
    <PageHeading eyebrow="Sistema" title="Mi cuenta" description="Tus datos de acceso." />
    <div className="split-grid">
      <SectionCard icon={KeyRound} title="Cambiar contraseña" detail="Al cambiarla se cierran todas tus sesiones y volvés a entrar con la nueva">
        <QuickForm button="Cambiar contraseña" saved="Contraseña cambiada: volvé a entrar" clear onSave={changePasswordAction} fields={[
          { name: "current", label: "Contraseña actual", type: "password", wide: true },
          { name: "next", label: "Contraseña nueva", type: "password", help: "10 caracteres o más" },
          { name: "again", label: "Repetila", type: "password" },
        ]} />
      </SectionCard>
      <SectionCard icon={UserRound} blue title={user.name} detail={roleHelp[user.role]}><DetailRow label="Rol">{roleLabels[user.role]}</DetailRow><p className="card-note">El nombre y los permisos los cambia quien administra, en Ajustes → Usuarios.</p></SectionCard>
    </div>
  </>
}
