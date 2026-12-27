import { Upload } from "lucide-react"
import { importMembersAction } from "@/app/actions/import"
import { ModalButton } from "@/components/overlays"
import { SheetForm } from "@/components/sheet-form"
import { localDate } from "@/lib/domain/dates"
import { nextPeriods } from "./fields"

const columns: [titles: string, detail: string][] = [
  ["Cuenta, Nombre y Plan", "Siempre. El plan se escribe con el nombre que tiene en Aranceles. Si no numeran las cuentas, poné 1, 2, 3… hacia abajo."],
  ["Medidor y Lectura", "Para los planes con medidor: desde esa lectura se cuenta lo que consuman."],
  ["Zona", "La que no exista se crea."],
  ["Deuda, Tasa ERSSAN y Vencimiento", "Lo que debían hasta hoy. La tasa que ya está adentro de esa deuda no se les vuelve a cobrar."],
  ["A favor", "Lo que pagaron por adelantado."],
  ["Documento y Tipo", "El documento es la cédula o el RUC. El tipo es Persona, Empresa o Estado: escuelas, municipalidades y hospitales van como Estado y con RUC, o la DNIT rechaza sus facturas."],
  ["Teléfono, Correo, Dirección, Referencia, Fecha de lectura y Estado", "Si los tienen. El estado es Activa, Cortada o Suspendida."],
]

/** Para la junta que empieza: su padrón entero, con las deudas que traía. `open`: el período abierto. */
export function ImportMembers({ open, ready }: { open: string | undefined; ready: boolean }) {
  const today = localDate(new Date())
  return <ModalButton label={<><Upload data-icon="inline-start" /> Importar</>} title="Importar el padrón" wide disabled={!ready} hint={ready ? undefined : "Primero cargá un plan en Aranceles"}>
    <SheetForm titles={["Cuenta", "Nombre", "Plan", "Medidor", "Lectura", "Zona", "Deuda"]} action={importMembersAction} button="Revisar la planilla" fields={[
      { name: "billedFrom", label: "Se facturan desde", options: nextPeriods(open), help: "El primer mes que les cobra este sistema" },
      { name: "readOn", label: "Cuándo se leyeron los medidores", type: "date", value: today, max: today, help: "Si la planilla no trae la columna «Fecha de lectura»" },
    ]}>
      <p className="modal-text">Copiá las celdas en Excel y pegalas acá, o elegí el archivo CSV. Primero ves un resumen: nada se carga hasta que lo aceptes, y las cuentas que ya están no se tocan.</p>
      <details className="more-details"><summary>Qué columnas se leen</summary><ul className="plain-list">{columns.map(([titles, detail]) => <li key={titles}><span><strong>{titles}</strong><small>{detail}</small></span></li>)}</ul></details>
      <p className="link-actions"><a href="/socios/csv?modelo=1" download className="text-link">Bajar una planilla vacía con los títulos</a></p>
    </SheetForm>
  </ModalButton>
}
