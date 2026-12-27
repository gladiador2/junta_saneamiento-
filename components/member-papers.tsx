import { Blank, Paper, PaperBlocks, PaperChecks, PaperFacts, PaperLines, Signatures, type Letterhead } from "@/components/paper"
import { contractBlocks, type ContractValues } from "@/lib/domain/contract"
import { formatDay } from "@/lib/domain/dates"
import { identification } from "@/lib/domain/identity"
import { customerKindLabels, type CustomerKind } from "@/lib/domain/labels"
import type { Account } from "@/lib/services/customers"

/** Lo que se presenta con la solicitud (Reglamento de Calidad, art. 11) */
const attachments = [
  "Copia de la cédula, o constancia de RUC", "Título, contrato u otro documento que demuestre la propiedad, la posesión o la tenencia del inmueble", "Conformidad del propietario, si quien la pide no es el dueño",
  "Constancia de pago del derecho de conexión", "Contrato de servicio, completado y firmado", "Plano sanitario: solo si la conexión es de más de una pulgada",
]
const kinds = Object.keys(customerKindLabels) as CustomerKind[]

/** La solicitud para ser socio y tener una conexión, en una sola hoja; sin cuenta, en blanco. */
export function RequestPaper({ junta, account, number, categories }: { junta: Letterhead; account: Account | null; number?: string; categories: string[] }) {
  const customer = account?.customer, connection = account?.connection, state = customer?.kind === "estado"
  return <Paper className="paper-one" junta={junta} title="SOLICITUD" number={number} detail={<span>Fecha: <Blank short /></span>}>
    <h1>Solicitud de ingreso y de conexión</h1>
    <p>A la Comisión Directiva de la {junta.legalName}: pido ser socio de la junta y que se conecte el inmueble de abajo al servicio de agua potable. Conozco y acepto su Estatuto, sus reglamentos y el contrato de servicio, y me comprometo a cumplirlos.</p>
    <h2>Quién la pide</h2>
    <PaperFacts items={[
      ["Nombre o razón social", customer?.name, "wide"], ["C.I. o RUC", customer && (customer.ruc || customer.identity) ? identification(customer) : null], ["Teléfono", customer?.phone], ["Correo", customer?.email],
      ...(!customer || state ? [["Si es del Estado: código de contratación y su fecha", customer?.procurement && `${customer.procurement} · ${formatDay(customer.procurementOn!)}`] as [string, React.ReactNode]] : []),
    ]} />
    <PaperChecks inline items={kinds.map((kind) => customerKindLabels[kind])} chosen={customer ? [customerKindLabels[customer.kind]] : []} />
    <PaperChecks inline items={["Es contribuyente (tiene RUC)", "No es contribuyente"]} chosen={customer ? [customer.ruc ? "Es contribuyente (tiene RUC)" : "No es contribuyente"] : []} />
    <h2>El inmueble</h2>
    <PaperFacts items={[["Dirección", connection?.address, "wide"], ["Referencia", connection?.reference], ["Zona o barrio", account?.zone]]} />
    <PaperChecks inline items={categories} chosen={account ? [account.category] : []} />
    <PaperChecks inline items={["Soy el propietario", "Soy poseedor", "Lo alquilo o lo ocupo con permiso del dueño"]} />
    <h2>Qué se presenta</h2>
    <PaperChecks items={attachments} />
    <Signatures names={["Firma y aclaración de quien la pide", "Firma, aclaración y C.I. del propietario, si es otra persona"]} />
    <section className="paper-office">
      <h2>Para la junta</h2>
      <PaperFacts items={[["Recibida el", null], ["Por", null], ["Tratada en la sesión del", null], ["Acta N.º", null]]} />
      <PaperChecks inline items={["Aprobada", "Rechazada, por:"]} />
      <PaperLines count={1} />
      <Signatures names={["Presidente", "Secretario"]} />
      <p className="paper-small">Se responde dentro de los cinco días de recibirla completa, y se conecta dentro de los diez siguientes (Reglamento de Calidad, art. 16).</p>
    </section>
  </Paper>
}

/** El contrato con sus campos llenos, para firmar dos copias */
export const ContractPaper = ({ junta, number, text, values }: { junta: Letterhead; number?: string; text: string; values: ContractValues }) =>
  <Paper junta={junta} title="CONTRATO DE SERVICIO" number={number}>
    <PaperBlocks blocks={contractBlocks(text, values)} />
    <Signatures names={["Por la Junta: Presidente", "Por la Junta: Secretario", "El Socio", "El propietario del inmueble, si no es el Socio"]} />
  </Paper>
