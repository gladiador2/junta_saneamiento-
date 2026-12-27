import { Banknote, Building2, CalendarClock, Image as ImageIcon, Landmark, MessageSquareText, Percent, Scissors } from "lucide-react"
import { saveSettingsAction } from "@/app/actions/settings"
import { logoUrl } from "@/components/brand"
import { Notice, SectionCard } from "@/components/page-parts"
import { QuickForm, type Field } from "@/components/quick-form"
import { LogoForm } from "@/components/settings-forms"
import { cutChargeLabels, type CutCharge } from "@/lib/domain/labels"
import { DELIVERY_DAYS } from "@/lib/services/notices"
import { getSettings, missingData } from "@/lib/services/settings"
import { cityOf } from "@/lib/sifen/cities"

/** Los porcentajes se escriben con coma y sin el signo */
const percentText = (hundredths: number) => String(hundredths / 100).replace(".", ",")

export async function BoardSection() {
  const junta = await getSettings(), missing = missingData(junta), city = junta.cityCode ? await cityOf(junta.cityCode) : null
  const fields: Field[] = [
    { name: "name", label: "Nombre corto", value: junta.name, help: "El que se ve en el menú y arriba de cada factura" },
    { name: "legalName", label: "Razón social", value: junta.legalName, help: "Igual que en el RUC" },
    { name: "ruc", label: "RUC", value: `${junta.ruc}-${junta.dv}`, placeholder: "80012345-6" },
    { name: "taxpayerType", label: "Tipo de contribuyente", value: junta.taxpayerType, options: [[2, "Persona jurídica"], [1, "Persona física"]] },
    { name: "address", label: "Dirección", value: junta.address, wide: true },
    { name: "cityCode", label: "Ciudad", type: "search", url: "/buscar/ciudades", option: city && { value: city.cityCode, label: city.cityName, detail: `${city.district} · ${city.department}` }, wide: true, placeholder: "Escribí el nombre: Coronel Oviedo…", help: "Como figura en el catálogo de la DNIT. Podés agregar el departamento." },
    { name: "phone", label: "Teléfono", type: "tel", value: junta.phone, optional: true },
    { name: "email", label: "Correo", type: "email", value: junta.email, optional: true },
    { name: "houseNumber", label: "Número de casa", type: "number", value: junta.houseNumber, help: "Cero si no tiene" },
    { name: "accountPrefix", label: "Letras del número de conexión", value: junta.accountPrefix, optional: true, help: "Con «SC», la conexión 12 es SC-0012" },
    { name: "activityCode", label: "Código de actividad económica", value: junta.activityCode, optional: true, placeholder: "36000", help: "Está en la constancia de RUC" },
    { name: "activityName", label: "Actividad económica", value: junta.activityName, optional: true, placeholder: "Captación, tratamiento y distribución de agua" },
    { name: "color", label: "Color", type: "color", value: junta.color, help: "El de los botones, el menú y las facturas" },
  ]
  return <div className="side-grid">
    <SectionCard icon={Building2} title="Datos de la junta" detail="Salen en los comprobantes tal como se escriben acá"><QuickForm fields={fields} button="Guardar datos" onSave={saveSettingsAction.bind(null, "junta")} saved="Datos guardados" /></SectionCard>
    <div className="stack">
      {missing.length > 0 && <Notice tone="warn" title="Falta para facturar electrónicamente">{missing.join(", ")}.</Notice>}
      <SectionCard icon={ImageIcon} title="Logo" detail="PNG o JPG; se achica solo"><LogoForm logo={logoUrl(junta)} /></SectionCard>
    </div>
  </div>
}

export async function RulesSection() {
  const junta = await getSettings()
  return <div className="split-grid">
    <SectionCard icon={Percent} title="IVA" detail="Vale para lo que se facture desde ahora">
      <QuickForm button="Guardar" saved="IVA guardado" onSave={saveSettingsAction.bind(null, "iva")} fields={[
        { name: "vatRegime", label: "El servicio de agua está", value: junta.vatRegime, options: [["exonerada", "Exonerado de IVA"], ["gravada", "Gravado con 10 % de IVA"]], wide: true, help: "Las juntas facturan exonerado por la Ley 6380/2019 (art. 100) y lo que contestó la DNIT a cada consulta. Confirmalo con tu contador." },
        { name: "pricesIncludeVat", label: "Los precios de Aranceles", value: junta.pricesIncludeVat ? "si" : "no", options: [["si", "Ya incluyen el IVA"], ["no", "Son sin IVA: se suma al facturar"]], wide: true, when: ["vatRegime", "gravada"] },
        { name: "vatRuling", label: "N.º de la consulta propia a la DNIT", value: junta.vatRuling, optional: true, wide: true, help: "La respuesta de la DNIT vale solo para quien consultó. Queda acá para tenerla a mano." },
      ]} />
    </SectionCard>
    <SectionCard icon={Landmark} blue title="Tasa ERSSAN" detail="Se calcula sobre el servicio del mes, nunca sobre el saldo anterior">
      <QuickForm button="Guardar" saved="Tasa guardada" onSave={saveSettingsAction.bind(null, "erssan")} fields={[
        { name: "erssanRate", label: "Tasa retributiva", type: "percent", unit: "%", value: percentText(junta.erssanRate), help: "Hasta 2 % (Ley 1614/2000)" },
        { name: "erssanTax", label: "IVA sobre la tasa", value: junta.erssanTax, options: [["exento", "No lleva IVA"], ["regimen", "El mismo de la junta"]] },
        { name: "erssanContact", label: "Contacto de la ERSSAN para reclamos", type: "textarea", value: junta.erssanContact, optional: true, wide: true, help: "Se imprime en la factura" },
      ]} />
    </SectionCard>
    <SectionCard icon={CalendarClock} title="Vencimiento y mora">
      <QuickForm button="Guardar" saved="Vencimiento guardado" onSave={saveSettingsAction.bind(null, "mora")} fields={[
        { name: "dueDays", label: "Plazo para pagar", type: "number", unit: "días", value: junta.dueDays, help: "Desde la emisión; como mínimo 10" },
        { name: "lateGraceDays", label: "Días de gracia", type: "number", unit: "días", value: junta.lateGraceDays, help: "Después del vencimiento, sin interés" },
        { name: "lateRate", label: "Interés anual por mora", type: "percent", unit: "%", value: percentText(junta.lateRate), wide: true, help: "Con 0 no se cobra. Va en la factura siguiente, por los días de atraso. Si la cambiás, la nueva corre desde hoy." },
      ]} />
    </SectionCard>
    <SectionCard icon={Scissors} blue title="Avisos y cortes" detail="Reglamento de Calidad del Servicio, art. 81">
      <QuickForm button="Guardar" saved="Reglas de corte guardadas" onSave={saveSettingsAction.bind(null, "cortes")} fields={[
        { name: "warnInvoices", label: "Vencidas para el último aviso", type: "number", unit: "facturas", value: junta.warnInvoices, help: "La del mes sale con ese aviso" },
        { name: "cutInvoices", label: "Vencidas para cortar", type: "number", unit: "facturas", value: junta.cutInvoices, help: "La del mes sale como aviso de desconexión, hasta que pague o se le corte" },
        { name: "cutNoticeDays", label: "Plazo antes de cortar", type: "number", unit: "días", value: junta.cutNoticeDays, wide: true, help: `Desde que recibe el aviso. Si le llega con la factura, se suman ${DELIVERY_DAYS} días para repartirla` },
        { name: "cutCharge", label: "Qué se cobra por mes mientras está cortada", value: junta.cutCharge, options: Object.entries(cutChargeLabels) as [CutCharge, string][], wide: true, help: "El art. 81 deja seguir cobrando el cargo fijo durante el corte. Con «Nada» no se le emiten más facturas hasta que se reconecte." },
      ]} />
    </SectionCard>
    <SectionCard icon={Banknote} title="Caja">
      <QuickForm button="Guardar" saved="Tope de la caja guardado" onSave={saveSettingsAction.bind(null, "caja")} fields={[
        { name: "cashLimit", label: "Avisar si hay en efectivo más de", type: "number", unit: "Gs.", value: junta.cashLimit, wide: true, help: "Con 0 no avisa. El estatuto modelo de SENASA (art. 64) deja tener en la caja hasta un salario mínimo: lo demás va al banco o a una cooperativa." },
      ]} />
    </SectionCard>
    <SectionCard icon={MessageSquareText} blue title="Textos de la factura" detail="Lo que se imprime debajo de los importes">
      <QuickForm button="Guardar" saved="Textos guardados" onSave={saveSettingsAction.bind(null, "factura")} fields={[
        { name: "paymentPlaces", label: "Dónde pagar", type: "textarea", value: junta.paymentPlaces, optional: true, wide: true, rows: 2, placeholder: "Oficina de la junta, de lunes a viernes de 7:00 a 13:00" },
        { name: "claims", label: "Reclamos", type: "textarea", value: junta.claims, optional: true, wide: true, rows: 2 },
        { name: "invoiceMessage", label: "Mensaje para los socios", type: "textarea", value: junta.invoiceMessage, optional: true, wide: true, rows: 2, placeholder: "Asamblea ordinaria el sábado 20 a las 8:00" },
      ]} />
    </SectionCard>
  </div>
}
