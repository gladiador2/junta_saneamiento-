import { FileKey2, Hash, KeyRound, Landmark, Send, Stamp } from "lucide-react"
import Link from "@/components/link"
import { removeSifenAccessAction, saveSettingsAction, saveSifenAccessAction, setNextNumberAction, voidDocumentNumberAction, voidNumbersAction } from "@/app/actions/settings"
import { ActionButton } from "@/components/action-button"
import { ModalButton } from "@/components/overlays"
import { DetailRow, Notice, SectionCard, StatusBadge } from "@/components/page-parts"
import { QuickForm } from "@/components/quick-form"
import { CertificateForm } from "@/components/settings-forms"
import { formatDay, localDate } from "@/lib/domain/dates"
import { numberOf } from "@/lib/domain/fiscal"
import { counted, documentTitle, documentTypes, sendModeLabels, type SendMode } from "@/lib/domain/labels"
import { getNumbering } from "@/lib/services/numbering"
import { getSettings, missingData, storedCertificate } from "@/lib/services/settings"

/** Con cuántos días de anticipación se avisa que vence el certificado */
const EXPIRY_NOTICE = 30

export async function SifenSection() {
  const [junta, certificate, numbering] = await Promise.all([getSettings(), storedCertificate(), getNumbering()])
  const missing = missingData(junta), ready = junta.hasCertificate && junta.hasCsc && !missing.length
  const valid = certificate && !("error" in certificate) ? certificate : null, reason = { name: "reason", label: "Motivo", type: "textarea" as const, wide: true, placeholder: "Salto en la numeración" }
  return <div className="stack">
    {junta.sifenSending
      ? <Notice tone={junta.sifenProduction ? "good" : "warn"} title={junta.sifenProduction ? "Enviando a la DNIT en producción" : "Enviando al ambiente de prueba de la DNIT"}>{junta.sifenProduction ? "Los comprobantes tienen validez fiscal." : "Los comprobantes todavía no tienen validez fiscal."}</Notice>
      : <Notice title="El envío a la DNIT está apagado">{ready ? "Ya está todo cargado: podés prenderlo en «Envío»." : `Los comprobantes se guardan y se mandan cuando lo prendas. Falta: ${[!junta.hasCertificate && "certificado", !junta.hasCsc && "CSC", ...missing].filter(Boolean).join(", ")}.`}</Notice>}
    <div className="split-grid">
      <SectionCard icon={Stamp} title="Timbrado" detail="Los datos de la constancia que da Marangatú">
        <QuickForm button="Guardar" saved="Timbrado guardado" onSave={saveSettingsAction.bind(null, "timbrado")} fields={[
          { name: "timbrado", label: "Número de timbrado", value: junta.timbrado, placeholder: "8 cifras" },
          { name: "timbradoStart", label: "Inicio de vigencia", type: "date", value: junta.timbradoStart },
          { name: "establishment", label: "Establecimiento", value: junta.establishment, placeholder: "001" },
          { name: "point", label: "Punto de expedición", value: junta.point, placeholder: "001" },
        ]} />
      </SectionCard>
      <SectionCard icon={Send} blue title="Envío">
        <QuickForm button="Guardar" saved="Envío guardado" onSave={saveSettingsAction.bind(null, "envio")} fields={[
          { name: "sifenProduction", label: "Ambiente", value: junta.sifenProduction ? "produccion" : "prueba", options: [["prueba", "Prueba (sin validez fiscal)"], ["produccion", "Producción"]], wide: true },
          { name: "sendMode", label: "Cómo se envían", value: junta.sendMode, options: Object.entries(sendModeLabels) as [SendMode, string][], wide: true },
          { name: "sifenSending", label: "Enviar los comprobantes a la DNIT", type: "checkbox", value: junta.sifenSending, wide: true, help: "El plazo para enviarlos es de 72 horas desde la emisión" },
        ]} />
      </SectionCard>
      <SectionCard icon={FileKey2} title="Certificado de firma" detail="Se guarda cifrado" action={certificate && <StatusBadge tone={!valid || valid.daysLeft < 0 ? "bad" : valid.daysLeft <= EXPIRY_NOTICE ? "warn" : "good"}>{!valid ? "Con error" : valid.daysLeft < 0 ? "Vencido" : valid.daysLeft <= EXPIRY_NOTICE ? "Por vencer" : "Vigente"}</StatusBadge>}>
        {valid && <div className="card-details"><DetailRow label="A nombre de">{valid.owner}</DetailRow><DetailRow label="Emitido por">{valid.issuer}</DetailRow><DetailRow label="Vence">{`${formatDay(localDate(valid.until))} (${valid.daysLeft < 0 ? "ya venció" : valid.daysLeft === 0 ? "hoy" : `en ${counted(valid.daysLeft, "día", "días")}`})`}</DetailRow></div>}
        {certificate && "error" in certificate && <p className="form-message form-error">{certificate.error}</p>}
        <CertificateForm loaded={junta.hasCertificate} />
      </SectionCard>
      <SectionCard icon={KeyRound} blue title="Código de seguridad (CSC)" detail="Lo entrega la DNIT; con él se arma el QR" action={<StatusBadge tone={junta.hasCsc ? "good" : "neutral"}>{junta.hasCsc ? `Cargado · ${junta.cscId}` : "Sin cargar"}</StatusBadge>}>
        <QuickForm button={junta.hasCsc ? "Reemplazar CSC" : "Guardar CSC"} saved="CSC guardado" clear outline={junta.hasCsc} onSave={saveSifenAccessAction} fields={[{ name: "csc", label: "Código", type: "password", placeholder: "32 caracteres" }, { name: "cscId", label: "Identificador", placeholder: "0001", value: junta.cscId }]} />
        {(junta.hasCertificate || junta.hasCsc) && <div className="card-foot"><ActionButton variant="text" action={removeSifenAccessAction} done="Se quitaron el certificado y el CSC" ask="Se borran el certificado y el CSC guardados, y se apaga el envío a la DNIT. Para volver a enviar hay que cargarlos de nuevo.">Quitar el certificado y el CSC</ActionButton></div>}
      </SectionCard>
      <SectionCard icon={Landmark} title="Facturas al Estado" detail="Escuelas, municipalidades, hospitales">
        <QuickForm button="Guardar" saved="Código guardado" onSave={saveSettingsAction.bind(null, "estado")} fields={[
          { name: "dncpCode", label: "El agua en el catálogo de la DNCP", value: junta.dncpCode, placeholder: "83101501-001", wide: true, help: "83101501 es «Abastecimiento de agua». Las cifras que siguen al guion están en el contrato o la orden de compra de cada entidad; con 000 van sin precisar" },
        ]} />
      </SectionCard>
    </div>
    <SectionCard icon={Hash} title="Numeración" detail={junta.timbrado ? `Timbrado ${numbering.timbrado}, punto ${numbering.establishment}-${numbering.point}` : "Primero cargá el timbrado"} className="table-card"
      action={junta.timbrado && <ModalButton label="Inutilizar números" title="Informar números que no se usaron"><QuickForm button="Informar a la DNIT" saved="Números inutilizados" onSave={voidNumbersAction} intro={<p className="modal-text">Es para saltos en la numeración. No se puede deshacer.</p>} fields={[{ name: "documentType", label: "Comprobante", options: documentTypes.map((type) => [type, documentTitle(type)]), wide: true }, { name: "first", label: "Desde el número", type: "number" }, { name: "last", label: "Hasta el número", type: "number" }, reason]} /></ModalButton>}>
      <div className="table-scroll"><table className="data-table table-phone"><thead><tr><th>Comprobante</th><th className="phone-hidden">Último usado</th><th>El próximo será</th><th><span className="sr-only">Acciones</span></th></tr></thead><tbody>
        {numbering.counters.map(({ documentType, lastNumber }) => <tr key={documentType}><td className="wrap-cell"><strong>{documentTitle(documentType)}</strong></td><td className="mono-cell phone-hidden">{lastNumber ? numberOf({ ...numbering, number: lastNumber }) : "—"}</td><td className="mono-cell">{numberOf({ ...numbering, number: lastNumber + 1 })}</td>
          <td><div className="row-actions">{junta.timbrado && <ModalButton variant="text" label="Cambiar" title={`Numeración de ${documentTitle(documentType).toLowerCase()}`}><QuickForm button="Guardar" saved="Numeración cambiada" onSave={setNextNumberAction.bind(null, documentType)} intro={<p className="modal-text">Usalo si ya emitiste comprobantes con este timbrado en otro sistema: acá seguís desde el número que toque.</p>} fields={[{ name: "next", label: "El próximo número", type: "number", value: lastNumber + 1, wide: true }]} /></ModalButton>}</div></td></tr>)}
      </tbody></table></div>
      {numbering.pending.length > 0 && <><h3 className="table-subtitle">Números gastados que falta informar</h3><div className="table-scroll"><table className="data-table table-phone"><tbody>{numbering.pending.map((row) => <tr key={row.id}><td className="link-cell wrap-cell"><Link href={`/comprobantes/${row.id}`}>{documentTitle(row.documentType)} {numberOf(row)}</Link></td><td className="wrap-cell">{row.status === "rechazado" ? row.sifenMessage || "Rechazado por la DNIT" : "Se anuló antes de enviarlo"}</td>
        <td><div className="row-actions"><ModalButton variant="text" label="Inutilizar" title={`Inutilizar el ${numberOf(row)}`}><QuickForm button="Informar a la DNIT" saved="Número inutilizado" onSave={voidDocumentNumberAction.bind(null, row.id)} intro={<p className="modal-text">{row.status === "rechazado" ? "El comprobante deja de tener efecto y no se puede volver a enviar. Si se puede corregir, hacelo desde el comprobante." : "Le avisa a la DNIT que ese número no se va a usar."}</p>} fields={[reason]} /></ModalButton></div></td></tr>)}</tbody></table></div></>}
      {numbering.voided.length > 0 && <><h3 className="table-subtitle">Números inutilizados</h3><div className="table-scroll"><table className="data-table table-phone"><tbody>{numbering.voided.map((row) => <tr key={row.id}><td className="wrap-cell">{documentTitle(row.documentType)}</td><td className="mono-cell">{numberOf({ ...row, number: row.firstNumber })}{row.lastNumber > row.firstNumber && ` al ${row.lastNumber}`}</td><td className="wrap-cell">{row.reason}</td></tr>)}</tbody></table></div></>}
    </SectionCard>
  </div>
}
