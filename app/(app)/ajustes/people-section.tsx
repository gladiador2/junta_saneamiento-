import { MapPin, Pencil, Plus, Tags, Users } from "lucide-react"
import { createUserAction, resetPasswordAction, saveCategoryAction, saveZoneAction, updateUserAction } from "@/app/actions/settings"
import { ModalButton } from "@/components/overlays"
import { PersonCell, SectionCard, StatusBadge } from "@/components/page-parts"
import { QuickForm, type Field, type SaveAction } from "@/components/quick-form"
import { counted, roleHelp, roleLabels, type Role } from "@/lib/domain/labels"
import { listUsers } from "@/lib/services/accounts"
import { listCategories, listZones } from "@/lib/services/catalog"

type Named = { id: number; name: string; used: string }
function NameList({ icon, title, detail, one, rows, onSave }: { icon: typeof MapPin; title: string; detail: string; one: string; rows: Named[]; onSave: (id: number | null) => SaveAction }) {
  const field = (value?: string): Field => ({ name: "name", label: "Nombre", value, wide: true })
  return <SectionCard icon={icon} title={title} detail={detail} className="table-card" action={<ModalButton label={<><Plus data-icon="inline-start" /> Agregar</>} title={`Nueva ${one}`}><QuickForm button="Guardar" saved={`Se agregó la ${one}`} onSave={onSave(null)} fields={[field()]} /></ModalButton>}>
    <div className="table-scroll"><table className="data-table table-fit"><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.name}</strong></td><td>{row.used}</td><td><div className="row-actions"><ModalButton variant="icon" hint={`Cambiar el nombre de ${row.name}`} label={<Pencil size={15} />} title={`Cambiar el nombre de la ${one}`}><QuickForm button="Guardar" onSave={onSave(row.id)} fields={[field(row.name)]} /></ModalButton></div></td></tr>)}</tbody></table></div>
  </SectionCard>
}

export async function ListsSection() {
  const [zones, categories] = await Promise.all([listZones(), listCategories()])
  return <div className="split-grid">
    <NameList icon={MapPin} title="Zonas" detail="Para el recorrido del lecturista y para filtrar" one="zona" onSave={(id) => saveZoneAction.bind(null, id)} rows={zones.map((zone) => ({ ...zone, used: counted(zone.connections, "conexión", "conexiones") }))} />
    <NameList icon={Tags} title="Categorías" detail="Agrupan los planes: residencial, comercial, social…" one="categoría" onSave={(id) => saveCategoryAction.bind(null, id)} rows={categories.map((category) => ({ ...category, used: counted(category.plans, "plan", "planes") }))} />
  </div>
}

const roles = Object.keys(roleLabels) as Role[]
const roleOptions = roles.map((role): [string, string] => [role, `${roleLabels[role]} — ${roleHelp[role]}`])
const passwordField: Field = { name: "password", label: "Contraseña", type: "password", wide: true, help: "10 caracteres o más. La persona la cambia después en «Mi cuenta»." }

export async function UsersSection({ current }: { current: number }) {
  const users = await listUsers()
  return <SectionCard icon={Users} title="Usuarios" detail="Uno por persona: así la auditoría dice quién hizo cada cosa" className="table-card" action={<ModalButton variant="primary" label={<><Plus data-icon="inline-start" /> Nuevo usuario</>} title="Nuevo usuario">
    <QuickForm button="Crear usuario" saved="Usuario creado" onSave={createUserAction} fields={[{ name: "name", label: "Nombre y apellido" }, { name: "username", label: "Usuario", placeholder: "maria.rojas", help: "Letras, números, punto y guion" }, { name: "role", label: "Qué puede hacer", options: roleOptions, value: "operador", wide: true }, passwordField]} />
  </ModalButton>}>
    <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Persona</th><th>Puede</th><th className="phone-hidden">Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
      {users.map((user) => <tr key={user.id} className={user.active ? undefined : "row-muted"}><td><PersonCell name={user.name} detail={user.username} blue={user.role === "contador"} /></td><td><strong>{roleLabels[user.role]}</strong><small className="cell-detail phone-hidden">{roleHelp[user.role]}</small>{!user.active && <small className="cell-detail phone-only">Sin acceso</small>}</td><td className="phone-hidden"><StatusBadge tone={user.active ? "good" : "neutral"}>{user.active ? "Activo" : "Sin acceso"}</StatusBadge></td>
        <td><div className="row-actions">
          <ModalButton variant="text" label="Contraseña" title={`Contraseña nueva para ${user.name}`}><QuickForm button="Cambiar contraseña" saved="Contraseña cambiada" onSave={resetPasswordAction.bind(null, user.id)} intro={<p className="modal-text">Se cierran sus sesiones abiertas y se desbloquea el usuario.</p>} fields={[passwordField]} /></ModalButton>
          {user.id !== current && <ModalButton variant="text" label="Permisos" title={`Permisos de ${user.name}`}><QuickForm button="Guardar" onSave={updateUserAction.bind(null, user.id)} fields={[{ name: "role", label: "Qué puede hacer", options: roleOptions, value: user.role, wide: true }, { name: "active", label: "Puede entrar al sistema", type: "checkbox", value: user.active, wide: true, help: "Quien deja la junta se desactiva, no se borra: su nombre sigue en lo que hizo" }]} /></ModalButton>}
        </div></td></tr>)}
    </tbody></table></div>
  </SectionCard>
}
