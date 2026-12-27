import { joinWords } from "./words"

/** Lo que el contrato llena solo: se escribe {{campo}} */
export const contractFields = {
  junta: "Razón social de la junta", ruc_junta: "RUC de la junta", direccion_junta: "Dirección de la junta", ciudad: "Ciudad de la junta",
  socio: "Nombre del socio", documento: "Su RUC o su documento", cuenta: "Número de cuenta", direccion: "Dirección del inmueble", zona: "Zona", categoria: "Categoría", plan: "Plan", medidor: "Número del medidor",
  dias_pago: "Días para pagar una factura", facturas_corte: "Facturas vencidas para cortar", dias_aviso: "Días del aviso de corte", tasa_erssan: "Tasa ERSSAN", mora: "Interés por mora", multa: "Multa por falta de pago",
  costo_corte: "Costo del corte", costo_reconexion: "Costo de la reconexión", medidor_destruido: "Costo del medidor destruido", cargo_corte: "Qué se factura durante el corte",
  retiro_agua: "Dónde retirar agua", lugar_pago: "Dónde pagar", reclamos: "Dónde reclamar", erssan: "Contacto del ERSSAN", fecha: "Fecha del contrato",
}
export type ContractField = keyof typeof contractFields
export type ContractValues = Partial<Record<ContractField, string>>

/** El renglón para completar a mano lo que no se sabe */
export const BLANK = "____________________"

/** De dónde puede retirar agua un socio: lo que diga la junta o, si no dice nada, su oficina */
export const waterPlace = ({ waterPoint, address }: { waterPoint: string; address: string }) => (waterPoint.trim() || ["la oficina de la junta", address.trim()].filter(Boolean).join(", en ")).replace(/[\s.]+$/, "")
/** Lo que la junta se compromete a dar aunque corte el servicio, como se le dice al socio en un aviso */
export const waterGuarantee = (place: string) => `Aunque se corte el servicio, usted no se queda sin agua: la junta cobra el transporte y el tratamiento, y usted puede retirar sin cargo toda la que quiera en ${place}.`

/**
 * El contrato que trae el sistema. Define lo que pide el Reglamento del Usuario de la Ley 1614/2000 (art. 5) y lo que ser socio da en la junta.
 * Cada junta puede cambiarlo en Ajustes: el ERSSAN lo tiene que aprobar.
 */
export const CONTRACT = `Entre **{{junta}}**, RUC {{ruc_junta}}, con domicilio en {{direccion_junta}}, en adelante «la Junta», y **{{socio}}**, {{documento}}, en adelante «el Socio», se celebra este contrato de prestación del servicio de agua potable.
- Cuenta: {{cuenta}}
- Inmueble: {{direccion}}. Zona: {{zona}}
- Categoría: {{categoria}}. Plan: {{plan}}
- Medidor: {{medidor}}

# I. El servicio

## Objeto
La Junta provee agua potable por red al inmueble indicado. El Socio paga el servicio y cumple este contrato.
Es un contrato de adhesión, igual para todos los Socios (Ley 1334/98, de Defensa del Consumidor y del Usuario). Se rige por la Ley 1614/2000, su Decreto Reglamentario 18.880/2002, el Reglamento de Calidad del Servicio y el Reglamento del Usuario del Ente Regulador de Servicios Sanitarios (ERSSAN), y por el Estatuto de la Junta. Si una cláusula se opone a las leyes o a los reglamentos, valen las leyes y los reglamentos.

## Desde cuándo vale
La Junta responde la solicitud de conexión dentro de los cinco días de recibirla completa. Si la acepta, instala la conexión dentro de los diez días siguientes (Reglamento de Calidad, art. 16).
El contrato empieza a valer cuando la Junta comunica que aceptó la solicitud o, si no lo comunica, cuando hace la conexión (Reglamento de Calidad, art. 11). Dura mientras el Socio tenga el servicio.

## Características del servicio
- **Calidad:** el agua es apta para el consumo humano y cumple los límites que fija el ERSSAN. La Junta la controla con muestras periódicas (Reglamento de Calidad, art. 41).
- **Continuidad:** el servicio se presta las veinticuatro horas, todos los días del año (art. 45).
- **Presión:** la Junta mantiene en la conexión la presión mínima que exige el Reglamento de Calidad (art. 44 y Anexo II).
- **Conexión:** una por inmueble, de media pulgada como mínimo, con una llave maestra en una caja con tapa y una llave de paso dentro del inmueble, cerca de la entrada (arts. 18 y 22). La llave de paso y las instalaciones internas están a cargo del Socio.
- **Medidor:** lo provee, lo coloca y lo mantiene la Junta (art. 27).

## Interrupciones
La Junta avisa los cortes programados con cuarenta y ocho horas de anticipación como mínimo. Si tiene que interrumpir el servicio de urgencia, por ejemplo por una rotura o por falta de energía eléctrica, informa la causa, cuánto puede durar y cómo conseguir agua mientras tanto (Reglamento de Calidad, arts. 45 y 46).

## Mantenimiento
La red, la conexión y el medidor los mantiene y los renueva la Junta, a su costo. El Socio paga la reparación solo cuando el daño es por mal uso o lo causó él (Reglamento de Calidad, arts. 24, 25 y 27).

## Agua garantizada
El agua para el consumo de las personas es un derecho humano (Ley 3239/2007, de los Recursos Hídricos, arts. 3 y 18). Lo que la Junta cobra es el transporte y el tratamiento.
Por eso, aunque se le corte el servicio, el Socio no se queda sin agua: puede retirar sin cargo toda la que quiera en {{retiro_agua}}. Vale para todos los Socios, estén o no al día. Retirar agua no borra lo que se debe.

# II. Medidor, factura y pago

## Lectura y consumo
La Junta lee el medidor una vez por mes. El consumo es la diferencia entre esa lectura y la anterior (Reglamento de Calidad, arts. 67 y 70). Donde todavía no hay medidor se paga la cuota fija del plan.
Si no se puede leer por una causa del Socio, se factura el promedio de sus últimos cuatro períodos y se ajusta cuando se vuelva a leer (art. 68).

## Cuidado y control del medidor
El Socio deja el medidor a la vista y al alcance, mantiene limpia su caja, y no toca ni deja que otros toquen el medidor ni sus precintos.
La Junta lo repone sin cargo cuando cumple su vida útil, de siete años, o si se descompone sin culpa del Socio. Si se pierde o se daña porque el Socio no cumplió con lo anterior, el Socio paga lo que cuesta reponerlo. La Junta le presenta la liquidación de los materiales y del trabajo dentro de los quince días de terminado. El Socio la puede objetar. Lo que quede firme se cobra en una sola factura aparte, que vence a los treinta días (Reglamento de Calidad, art. 27).
El Socio puede pedir que se verifique su medidor. La Junta lo hace sin cargo dentro de los diez días. Si mide mal, lo cambia y devuelve lo que se pagó de más, con sus intereses (art. 35).

## Factura
La factura es mensual. La Junta la emite dentro de los diez días de la lectura y la entrega sin cargo en el inmueble, con al menos diez días de anticipación al vencimiento. Se puede pagar durante {{dias_pago}} desde que se emite.
Si llega con menos anticipación, el Socio avisa y la Junta corre el vencimiento los días que se demoró. Que la factura se pierda o no llegue no libera de pagarla: el Socio puede pedir una copia o pagar sin presentarla (Reglamento de Calidad, arts. 75 y 78).
La factura detalla las lecturas, el consumo, los precios, los impuestos y los saldos anteriores. Incluye la tasa del ERSSAN, que hoy es de {{tasa_erssan}} (Ley 1614/2000, art. 22). El total se redondea a favor del Socio, al múltiplo de cincuenta guaraníes (Resolución SEDECO 1670/2022).

## Pago
- **Dónde:** {{lugar_pago}}.
- **Con qué:** efectivo, cheque, transferencia u otro medio que habilite la Junta, sin recargo por usarlo (Reglamento de Calidad, art. 78).
- **A qué se aplica:** primero a lo más viejo que se deba. Lo que sobra queda a favor del Socio.
Nadie queda exonerado del pago, salvo que lo disponga una ley.

## Pago fuera de término
Lo que se paga después del vencimiento lleva un interés por mora (Reglamento de Calidad, art. 78): {{mora}}.
Por cada factura del servicio que vence sin pagar, la Junta puede cobrar una multa, siempre en una factura aparte (art. 77): {{multa}}.

## Otros costos
- Corte del servicio: {{costo_corte}}.
- Reconexión: {{costo_reconexion}}.
- Medidor destruido o perdido por una causa del Socio: {{medidor_destruido}}.
Son los vigentes en la fecha de este contrato. La Junta comunica los cambios antes de aplicarlos.

# III. Corte y reconexión

## Corte por falta de pago
La Junta puede cortar el servicio cuando el Socio tiene {{facturas_corte}} del servicio sin pagar. Antes le entrega un aviso escrito con lo que debe, los recargos y los costos del corte y de la reconexión, y le da {{dias_aviso}} para pagar (Ley 1614/2000, art. 54, y Reglamento de Calidad, art. 81).
Las multas y las demás facturas aparte no cuentan para el corte.
No se corta si el atraso se debe a una causa de la Junta. El Socio lo hace saber dentro de las veinticuatro horas de recibir el aviso.

## Durante el corte
El corte no borra la deuda. Mientras dura, {{cargo_corte}}. El Socio sigue teniendo derecho a retirar agua.

## Reconexión
La Junta devuelve el servicio dentro de las veinticuatro horas de que el Socio lo pida, después de pagar todo lo que debe y los costos del corte y de la reconexión. Si se demora más, le descuenta en la primera factura los días de demora (Reglamento de Calidad, art. 81).

## Corte definitivo
Si el servicio sigue cortado más de seis meses, la Junta puede terminar el contrato y retirar el medidor y la conexión, después de darle al Socio cinco días para regularizar. Para volver a tener el servicio en ese inmueble hay que pagar lo que se deba y pedir una conexión nueva (Reglamento de Calidad, art. 84, y Reglamento del Usuario, art. 6).

## Otras causas de corte
La Junta también puede cortar el servicio si el Socio, avisado, no corrige dentro de las cuarenta y ocho horas alguna de estas situaciones (Reglamento de Calidad, art. 82):
- conexiones, derivaciones o equipos sin autorización;
- medidor o precintos dañados, retirados o cambiados;
- impedir la lectura, la reparación o la inspección;
- instalaciones internas que perjudican al servicio o a otros Socios;
- interferir con la red pública, o reconectarse sin autorización.
Si se da agua a otro predio, el plazo es de veinticuatro horas (Reglamento del Usuario, art. 9). Cuando está en riesgo la seguridad del servicio, la Junta avisa en el mismo momento en que corta.

## Suspensión pedida por el Socio
El Socio que está al día puede pedir que se suspenda el servicio por tres meses o más. La Junta responde dentro de los diez días y lo suspende dentro de los diez siguientes. El Reglamento de Calidad (art. 80) le permite cobrar la desconexión y, por adelantado, el cargo fijo de esos meses.

## Fin del contrato
El Socio puede terminar el contrato cuando quiera, si no tiene deudas. La Junta responde dentro de los cinco días. El trámite no se cobra: solo se paga lo que cuesta cerrar o retirar la conexión, si se hace. Terminar el contrato no borra lo que se debe (Reglamento del Usuario, art. 6).

## Cambio de titular
Si el inmueble cambia de dueño, el nuevo pide el servicio a su nombre dentro de los quince días de que la Junta lo intime. El trámite no se cobra, pero las deudas del inmueble tienen que estar pagadas. El propietario que no es el titular responde por las deudas del servicio si el titular no las paga (Reglamento del Usuario, art. 5).

# IV. Derechos y obligaciones

## Derechos del Socio
- Recibir el servicio con la calidad y las tarifas aprobadas.
- Presentar solicitudes, reclamos y apelaciones sin cargo, con ayuda del personal para completarlos.
- Recibir información clara y completa. Lo que pida se le responde dentro de los quince días.
- Recibir un trato respetuoso y sin discriminación, y anotar sus quejas en el Libro de Quejas de la oficina.
- Recibir asesoramiento sobre sus instalaciones internas dentro de los cinco días de pedirlo.
- Recuperar lo que pagó de más, con sus intereses, en efectivo o descontado de la próxima factura.
- Exigir que se reparen los daños que le cause la Junta.
Son los del Reglamento del Usuario (art. 7) y no quitan los demás que dan las leyes.

## Obligaciones del Socio
- Pagar las facturas a tiempo.
- Usar el servicio sin dañarlo ni poner en riesgo a otros.
- Mantener en buen estado sus instalaciones internas y reparar las pérdidas.
- Dejar que la Junta lea el medidor, inspeccione y repare.
- No dar ni vender agua a otro predio sin autorización.
- No usar bombas de succión conectadas a la red.
- No conectar un pozo u otra fuente a la red, ni usar un sistema propio de agua sin autorización.
- Avisar las pérdidas que vea en la vía pública.
- Mantener al día sus datos y los del inmueble, y avisar por escrito antes de ampliarlo o de cambiar su uso.
Están en el Reglamento del Usuario (arts. 5 y 8 a 10) y en el Reglamento de Calidad (arts. 20 y 21).

## Obligaciones de la Junta
- Garantizar la calidad y la continuidad del servicio.
- Tener una oficina que reciba y registre las solicitudes y los reclamos.
- Atender las emergencias las veinticuatro horas.
- Comunicar los cambios de tarifas y cualquier problema con la calidad del agua, y qué hacer mientras dure.
- Enseñar el uso responsable del agua.
Están en el Reglamento del Usuario (arts. 12 y 13).

## Lo que la Junta no puede hacer
La Junta no puede limitar los derechos que las leyes le dan al Socio, pedir garantías de pago, obligarlo a comprar otros bienes o servicios, exigir requisitos que las normas no piden, ni terminar el servicio sin una causa justa (Reglamento del Usuario, art. 14).

# V. Solicitudes, reclamos y apelación

## Solicitudes
Se presentan en persona, por teléfono, por escrito o por correo electrónico. {{reclamos}}.
La Junta le da al Socio el número de registro, el plazo y el nombre de quien responde (Reglamento del Usuario, art. 16). Los plazos más usuales son (art. 22):
- conexión nueva, cinco días; desconexión, diez días; reconexión, veinticuatro horas;
- falta de agua y pérdidas en la vía pública, cuarenta y ocho horas; calidad del agua, veinticuatro horas;
- problemas con el medidor y certificado de no adeudar, diez días;
- lo que no tiene un plazo propio, treinta días.

## Reclamos
El Socio puede reclamar por lo ocurrido en los últimos doce meses. Por una factura, dentro de los quince días de recibida la factura: la Junta inspecciona el medidor y las instalaciones dentro de los diez días (Reglamento del Usuario, arts. 18 a 20).
Mientras se resuelve, el Socio paga el promedio de sus últimos seis períodos, durante dos períodos como máximo (art. 21). Si tenía razón, la Junta vuelve a facturar y le acredita la diferencia con sus intereses.
La Junta comunica la respuesta por escrito dentro de las cuarenta y ocho horas de resolver. Si no responde a tiempo, el Socio puede dar por rechazado el reclamo y seguir con los pasos siguientes.

## Reconsideración
Si no está de acuerdo con la respuesta, el Socio puede pedirle a la Junta que la revise. Lo pide por escrito dentro de los diez días de notificada. La Junta resuelve dentro de los diez días, que puede ampliar cinco más. Este paso es optativo (Reglamento del Usuario, art. 23).

## Apelación
El Socio puede apelar ante el ERSSAN la respuesta a un reclamo o a una reconsideración. Lo hace por escrito, con sus motivos, dentro de los quince días de notificada. El ERSSAN resuelve dentro de los sesenta días, y lo que decide se cumple dentro de los diez siguientes (Reglamento del Usuario, art. 24). Contacto: {{erssan}}.

# VI. El Socio en la vida de la Junta

La Junta es una entidad civil sin fines de lucro que gobiernan sus Socios. Las cláusulas de esta parte siguen el estatuto modelo de las juntas de saneamiento: si el Estatuto de la Junta dispone otra cosa, rige el Estatuto.

## Quién es Socio
Es Socio quien pidió su ingreso por escrito, aceptó el Estatuto y fue aprobado por la Comisión Directiva. Tiene que ser dueño del inmueble, o tener derecho a usarlo.

## Asambleas
El Socio puede participar en todas las asambleas, con voz y voto. Le corresponde un solo voto, aunque tenga varias conexiones, y no lo puede dar por poder. Las personas jurídicas votan por medio de su representante. Quien tiene pagos atrasados participa con voz, pero sin voto.
Un tercio de los Socios con derecho a voto puede pedir por escrito una asamblea extraordinaria. La Comisión Directiva la convoca dentro de los veinte días.

## Rendiciones de cuentas
El Socio tiene derecho a asistir a las rendiciones de cuentas de la Junta y a pedir explicaciones.
Todos los años, dentro de los sesenta días del cierre del ejercicio, la asamblea ordinaria trata la memoria, el balance, el inventario y el cuadro de resultados de la Comisión Directiva, con el informe del Síndico. Los Socios votan si los aprueban o los rechazan. La Junta la convoca con treinta días de anticipación y publica el orden del día, el lugar, la fecha y la hora.

## Elección de autoridades
Cuando se convoca a elecciones, el Socio puede elegir y ser candidato para la Comisión Directiva, la Sindicatura y el Tribunal Electoral Independiente. El voto es secreto.
Para integrar la Comisión Directiva hace falta:
- vivir en la localidad de la Junta y tener capacidad civil para contratar;
- ser Socio con derecho a voto;
- no tener antecedentes penales, ni una causa judicial por delitos contra el patrimonio;
- no haber integrado una comisión directiva intervenida por el SENASA;
- no tener una sanción grave, ni haber incumplido el Estatuto o los reglamentos.
Los cargos no se pagan. No pueden ocuparlos a la vez parientes hasta el segundo grado. Los miembros titulares del Tribunal Electoral tienen que haber dejado su cargo seis meses antes de la elección para ser candidatos.

## Propuestas y denuncias
El Socio puede proponer mejoras a la Comisión Directiva y a la Asamblea, y presentar quejas o denuncias a la Comisión Directiva y al Síndico.

## Pérdida de la condición de Socio
La Comisión Directiva puede quitar la condición de Socio a quien no cumple el Estatuto o sus compromisos con la Junta, o perjudica sus bienes o sus obras. La decisión tiene que ser fundada y constar en acta. El Socio puede pedir que se reconsidere y apelar ante la Asamblea.

# VII. Disposiciones finales

## Datos personales
La Junta usa los datos del Socio para prestar, facturar y cobrar el servicio, para el padrón de sus asambleas y para cumplir las leyes. No los da ni los usa para otra cosa sin su permiso. El Socio puede pedir que se los muestren, se corrijan o se borren cuando ya no hagan falta, y oponerse a otros usos (Ley 7593/2025, de Protección de Datos Personales).

## Avisos
La Junta entrega las facturas y los avisos en el inmueble, o en otro domicilio que el Socio indique por escrito.

## Cambios en el contrato
Las cláusulas de este contrato solo cambian con la aprobación del ERSSAN, y la Junta comunica los cambios a todos los Socios (Reglamento del Usuario, arts. 5 y 14).

## Tribunales
Si el desacuerdo sigue después de los reclamos y la apelación, deciden los tribunales del domicilio del Socio.

## Ejemplares
La Junta le entregó al Socio una copia de este contrato y respondió sus preguntas antes de firmarlo. Se firman dos ejemplares iguales, uno para cada parte, en {{ciudad}}, el {{fecha}}.`

/** Un pedazo de texto; `strong` va en negrita */
export type Run = { text: string; strong?: true }
export type Block = { kind: "part" | "text"; runs: Run[] } | { kind: "clause"; number: number; runs: Run[] } | { kind: "list"; items: Run[][] }

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g
const nameOf = (written: string) => written.toLowerCase()
/** Los campos que usa un texto, sin repetir */
const usedIn = (template: string) => [...new Set([...template.matchAll(FIELD)].map(([, name]) => nameOf(name)))]

/** Qué datos van a quedar en blanco en el papel */
export const blanksIn = (template: string, values: ContractValues) => (usedIn(template) as ContractField[]).filter((name) => !values[name]).map((name) => contractFields[name])

/** Qué hay que corregir antes de guardar un texto; null si está bien. */
export function contractProblem(template: string) {
  const unknown = usedIn(template).filter((name) => !Object.hasOwn(contractFields, name))
  if (unknown.length) return `El contrato usa ${unknown.length > 1 ? "campos que no existen" : "un campo que no existe"}: ${joinWords(unknown.map((name) => name || "{{}}"))}`
  return /\{\{|\}\}/.test(template.replace(FIELD, "")) ? "Hay un campo con las llaves mal cerradas: se escribe {{socio}}" : null
}

/**
 * El contrato en bloques, con sus campos llenos. Cada renglón es un párrafo; `# ` empieza una parte, `## ` una cláusula y `- ` un punto de una lista.
 * Los campos se llenan al final: lo que digan no cambia la forma del texto.
 */
export function contractBlocks(template: string, values: ContractValues): Block[] {
  const fill = (text: string) => text.replace(FIELD, (_, name: string) => values[nameOf(name) as ContractField] || BLANK)
  // Con los asteriscos de a pares, lo que está entre ellos cae siempre en un lugar impar
  const runsOf = (text: string): Run[] => {
    const parts = text.split("**"), closed = parts.length % 2 ? parts : [text]
    return closed.flatMap((part, at) => (part ? [{ text: fill(part), ...(at % 2 && { strong: true as const }) }] : []))
  }
  const blocks: Block[] = []
  let clauses = 0
  for (const line of template.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const last = blocks.at(-1)
    if (line.startsWith("## ")) blocks.push({ kind: "clause", number: ++clauses, runs: runsOf(line.slice(3)) })
    else if (line.startsWith("# ")) blocks.push({ kind: "part", runs: runsOf(line.slice(2)) })
    else if (!line.startsWith("- ")) blocks.push({ kind: "text", runs: runsOf(line) })
    else if (last?.kind === "list") last.items.push(runsOf(line.slice(2)))
    else blocks.push({ kind: "list", items: [runsOf(line.slice(2))] })
  }
  return blocks
}
