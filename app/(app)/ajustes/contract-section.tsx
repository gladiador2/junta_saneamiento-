import { FileSignature, Droplet } from "lucide-react"
import { saveContractAction, saveSettingsAction } from "@/app/actions/settings"
import { ActionButton } from "@/components/action-button"
import Link from "@/components/link"
import { Notice, SectionCard } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { blanksIn, contractFields, waterGuarantee, waterPlace, type ContractField } from "@/lib/domain/contract"
import { joinWords } from "@/lib/domain/words"
import { contractValues, getContract } from "@/lib/services/papers"
import { getSettings } from "@/lib/services/settings"

/** Los que llena cada socio: acá todavía no hay ninguno */
const personal: ContractField[] = ["socio", "documento", "cuenta", "direccion", "zona", "categoria", "plan", "medidor", "fecha"]

export async function ContractSection() {
  const [junta, { text, own }, values] = await Promise.all([getSettings(), getContract(), contractValues(null)])
  const missing = blanksIn(text, { ...values, ...Object.fromEntries(personal.map((name) => [name, "—"])) })
  return <div className="side-grid">
    <SectionCard icon={FileSignature} title="Texto del contrato" detail={own ? "El de la junta" : "El que trae el sistema"} action={<Link href="/documentos/contrato" className="text-link">Verlo impreso</Link>}>
      <QuickForm key={`${own}${text.length}`} button="Guardar texto" saved="Texto guardado" onSave={saveContractAction} fields={[
        { name: "contract", label: "Contrato", type: "textarea", rows: 26, value: text, wide: true, optional: true, help: "Cada renglón es un párrafo. «# » empieza una parte, «## » una cláusula, que se numera sola, y «- » un punto de una lista. Entre ** va en negrita." },
      ]} />
      {own && <div className="card-foot link-actions"><ActionButton variant="text" action={saveContractAction.bind(null, { contract: "" })} ask="Se pierde el texto de la junta y vuelve el que trae el sistema. ¿Seguir?" done="Volvió el texto original">Volver al original</ActionButton></div>}
    </SectionCard>
    <div className="stack">
      <Notice tone="warn" title="Antes de usarlo">El contrato tipo lo aprueba el ERSSAN: si no contesta en 30 días, queda aprobado. Después hay 90 días para darle una copia a cada socio (Reglamento del Usuario, art. 5). Pedile a un abogado que lo revise con el Estatuto de la junta.</Notice>
      {missing.length > 0 && <Notice tone="warn" title="Hoy sale con renglones en blanco">{joinWords(missing)}. Se cargan en las otras partes de Ajustes.</Notice>}
      <SectionCard icon={Droplet} blue title="Agua garantizada" detail="Aunque se corte el servicio, nadie se queda sin agua">
        <QuickForm button="Guardar" saved="Lugar guardado" onSave={saveSettingsAction.bind(null, "agua")} fields={[{ name: "waterPoint", label: "De dónde se retira", value: junta.waterPoint, optional: true, wide: true, placeholder: waterPlace({ ...junta, waterPoint: "" }), help: "Vacío: la oficina de la junta. Se escribe para seguir la frase «…toda la que quiera en»" }]} />
        <p className="card-note">Así lo dicen la factura y el aviso de desconexión: «{waterGuarantee(waterPlace(junta))}»</p>
      </SectionCard>
      <SectionCard title="Datos que se llenan solos" detail="Se escriben entre llaves dentro del texto">
        <ul className="plain-list">{Object.entries(contractFields).map(([name, label]) => <li key={name}><span><code>{`{{${name}}}`}</code><small>{label}</small></span></li>)}</ul>
      </SectionCard>
    </div>
  </div>
}
