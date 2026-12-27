import { Pencil, Plus } from "lucide-react"
import Link from "@/components/link"
import { saveAccountAction, saveEntryAction, saveMoveAction } from "@/app/actions/books"
import { EntryLines } from "@/components/entry-lines"
import { ModalButton } from "@/components/overlays"
import { StatusBadge, TableHeading } from "@/components/page-parts"
import { QuickForm, type Field } from "@/components/quick-form"
import { Card } from "@/components/ui/card"
import { accountKindLabels, type AccountKind } from "@/lib/domain/labels"
import { listAccounts, manualAccounts, type AccountRow } from "@/lib/services/bookkeeping"
import { booksHref } from "./parts"

const kinds = Object.entries(accountKindLabels)
/** A una cuenta que usa el sistema solo se le cambian el código y el nombre */
const accountFields = (account?: AccountRow): Field[] => [
  { name: "code", label: "Código", value: account?.code, placeholder: "5.1.06", help: "Números separados por puntos: ordena la lista" }, { name: "name", label: "Nombre", value: account?.name },
  ...(account?.key ? [{ name: "kind", label: "Tipo", type: "hidden" as const, value: account.kind }, { name: "active", label: "En uso", type: "hidden" as const, value: "si" }]
    : [{ name: "kind", label: "Tipo", options: kinds as [string, string][], value: account?.kind ?? "gasto" }, { name: "active", label: "En uso", options: [["si", "Sí"], ["no", "No: ya no se ofrece"]] as [string, string][], value: account && !account.active ? "no" : "si" }]),
]
export const NewAccountButton = () => <ModalButton variant="primary" label={<><Plus data-icon="inline-start" /> Nueva cuenta</>} title="Nueva cuenta"><QuickForm button="Guardar" saved="Cuenta agregada" onSave={saveAccountAction.bind(null, null)} fields={accountFields()} /></ModalButton>

/** Los asientos que no se hacen solos: gastos, traspasos y ajustes */
export async function EntryButtons({ today }: { today: string }) {
  const accounts = await manualAccounts(), option = (account: AccountRow): [number, string] => [account.id, `${account.code} ${account.name}`]
  const first = (test: (account: AccountRow) => boolean) => [...accounts.filter(test), ...accounts.filter((account) => !test(account))].map(option)
  const date: Field = { name: "date", label: "Fecha", type: "date", value: today, max: today }
  return <>
    <ModalButton label="Registrar un gasto" title="Registrar un gasto o un traspaso"><QuickForm button="Registrar" saved="Quedó asentado" onSave={saveMoveAction} fields={[
      date, { name: "amount", label: "Importe", type: "number", unit: "Gs." },
      { name: "toId", label: "En qué se usó", options: first((account) => account.kind === "gasto"), help: "Un gasto, o la cuenta que lo recibió: el banco, por ejemplo" }, { name: "fromId", label: "De dónde salió", options: first((account) => account.key === "caja" || account.key === "banco"), help: "«Proveedores», si quedó a pagar" },
      { name: "concept", label: "Detalle", wide: true, placeholder: "Factura de la ANDE de noviembre, N.º 001-002-0045678" },
    ]} /></ModalButton>
    <ModalButton variant="primary" wide label={<><Plus data-icon="inline-start" /> Asiento manual</>} title="Asiento manual"><QuickForm button="Guardar el asiento" saved="Asiento guardado" onSave={saveEntryAction} fields={[date, { name: "concept", label: "Concepto" }]}
      intro={<p className="modal-text">Para ajustes del contador y para cargar lo que había en caja, banco y bienes al empezar: eso va contra «Resultados acumulados y saldos iniciales».</p>}><EntryLines accounts={accounts} /></QuickForm></ModalButton>
  </>
}

export async function AccountsSection() {
  const accounts = await listAccounts()
  return <div className="view"><Card className="table-card">
    <TableHeading title="Cuentas" detail="Las que dicen «del sistema» las mueven solas las facturas, los cobros, las notas y los depósitos" />
    <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Código</th><th>Cuenta</th><th className="phone-hidden">Tipo</th><th className="phone-hidden">Uso</th><th><span className="sr-only">Cambiar</span></th></tr></thead><tbody>
      {accounts.map((account) => <tr key={account.id} className={account.active ? undefined : "row-muted"}><td className="mono-cell">{account.code}</td><td className="link-cell wrap-cell"><Link href={booksHref("mayor", { cuenta: account.id })}>{account.name}</Link></td><td className="phone-hidden">{accountKindLabels[account.kind as AccountKind]}</td><td className="phone-hidden"><StatusBadge tone={account.key ? "good" : "neutral"}>{account.key ? "Del sistema" : account.active ? "Asientos manuales" : "Ya no se usa"}</StatusBadge></td>
        <td><div className="row-actions"><ModalButton variant="icon" hint={`Cambiar ${account.name}`} label={<Pencil size={15} />} title={`${account.code} ${account.name}`}><QuickForm button="Guardar" onSave={saveAccountAction.bind(null, account.id)} fields={accountFields(account)} intro={account.key ? <p className="modal-text">La usan los asientos del sistema: se pueden cambiar su código y su nombre.</p> : undefined} /></ModalButton></div></td></tr>)}
    </tbody></table></div>
  </Card></div>
}
