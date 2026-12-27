# Decisiones tomadas al construir

Lo que ni el pedido ni la ley definían se resolvió sin consultar. Acá está cada decisión, para poder cambiarla. **Costo** dice qué se pierde si no era lo que convenía; donde no aparece, cambiarla no afecta los datos ni las cuentas.

Las reglas que salen de una norma están en el diseño de la [primera etapa](specs/2026-12-26-sistema-junta-saneamiento-design.md) y en el de la [segunda](specs/2026-12-27-segunda-etapa-design.md).

## Las que conviene mirar primero

- **Multa por falta de pago.** Viene en 0 y apagada: la Ley 1614 (art. 84) pone las multas a usuarios en manos de la ERSSAN. **Costo:** no se cobra hasta que la junta ponga el importe y la active. Antes conviene consultarla con la ERSSAN y que la apruebe la asamblea.
- **Contrato.** El texto es una redacción propia a partir del Reglamento del Usuario, el Reglamento de Calidad y el estatuto modelo de SENASA. **Costo:** lo tiene que aprobar la ERSSAN y conviene que lo lea un abogado. Se edita en Ajustes.
- **Agua de la oficina, sin cargo.** No se encontró una ley que obligue a entregarla sin límite, ni una que diga que la junta cobra solo el transporte y el tratamiento. Quedó como compromiso de la junta. **Costo:** si no lo quiere así, se cambia el texto del contrato.
- **Facturas al Estado sin código de contratación.** Salen con uno genérico, porque sin ninguno la DNIT las rechaza, y la cuenta avisa que falta. **Costo:** la entidad puede objetarlas hasta que se cargue el verdadero.
- **Código de catálogo de la DNCP.** Es `83101501-000`; los tres últimos números no se pudieron comprobar. **Costo:** si el contrato dice otro, hay que corregirlo en Ajustes.
- **Reconectar con deuda.** Solo lo vencido lo impide, y un administrador puede autorizarlo con un motivo. **Costo:** el Reglamento pide el pago íntegro; una junta estricta tiene que cobrar también la factura en curso.
- **Aviso de corte.** Lo da la factura de desconexión, que se entrega con la planilla de reparto firmada, o un aviso aparte con su talón. **Costo:** el artículo 81 pide telegrama colacionado; cada junta decide cómo lo entrega.
- **Anular una factura vieja.** El asiento que la anula lleva la fecha de la factura, para que ese mes coincida con el libro de ventas. **Costo:** cambia un mes que ya estaba cerrado.
- **Número de asiento.** Es el interno y puede tener saltos. **Costo:** si el contador necesita numeración corrida, hay que agregarla.
- **Antigüedad de deudas.** Es siempre a hoy. **Costo:** para un cierre de mes hay que bajar el CSV ese día.
- **Mora sola.** Si lo único para cobrar es mora, no se factura: sigue corriendo y va en la próxima. **Costo:** si la junta no cobra nada durante el corte, la mora sale recién al reconectar.
- **Deuda importada sin vencimiento.** Vence el día que se carga, y la mora corre desde ahí. **Costo:** si venció antes, hay que poner la fecha en la planilla.
- **Revisión final.** La hizo quien escribió el código. **Costo:** menos posibilidades de ver un error propio.

## Planes y aranceles

- El consumo mínimo general rige desde un período, como los precios, y no es un ajuste suelto: cambiarlo no altera un mes sin facturar. Cada plan usa el general, uno propio o ninguno.
- Cada arancel dice cuándo se propone (al conectar, al cortar o al reconectar), así que puede haber varios por momento.
- «Con la factura del mes» o «En una factura aparte» ordena dónde se ofrece cada arancel y cuáles se pueden cobrar todos los meses. No impide lo otro.
- Planes, zonas y categorías no se borran: se renombran o dejan de usarse. Un plan nuevo se crea junto con su precio.
- Un cargo con el importe vacío toma el precio del arancel.
- El simulador deja probar otros precios sin guardarlos.
- El cambio de titular es gratis por el Reglamento del Usuario (art. 5): no viene entre los aranceles, y cargarle un precio pide confirmar.

## Socios

- «¿Es contribuyente?» no se guarda aparte: contribuyente es quien tiene RUC.
- Si el nombre parece de una entidad del Estado y se carga con otro tipo, pide confirmar. El RUC de una empresa no se acepta para una persona.
- Al reenviar una factura rechazada se vuelve a mirar el tipo de socio. Una nota lleva siempre los datos de su factura.

## Conexiones y lecturas

- De «baja» no se vuelve: se crea otra conexión y el medidor queda libre. **Costo:** la cuenta vieja no continúa en la nueva.
- No se abre un período con lecturas sin cargar; hay un botón para estimar las que faltan. **Costo:** un paso más al cerrar el mes. Sin eso, esas conexiones quedarían sin factura.
- Un consumo se marca como raro si supera en 60 % el promedio y además en 5 m³. **Costo:** una pérdida chica no avisa.
- Al guardar una lectura se actualiza el medidor, sin esperar la factura. Solo se corrige o se borra la última, y no puede tener fecha futura ni anterior a la que ya está.
- El consumo real se reparte entre los meses estimados al guardar la lectura, y queda anotado qué comprobante llevó la diferencia.
- Antes de cambiar de plan o poner un medidor hay que emitir las facturas atrasadas: saldrían con el plan nuevo.
- Una conexión nueva dice desde qué período se factura, y no puede ser anterior al abierto. Antes del primer período, lo que se carga vale desde el mes anterior. **Costo:** «Se factura desde» puede decir un mes antes.
- Una conexión suspendida o de baja se factura solo si le quedó consumo sin facturar.
- El número y la lectura inicial del medidor se corrigen en «Editar datos» mientras no haya una lectura posterior. Lo ya facturado conserva lo impreso.
- Los días de un período tienen que incluir alguno de su mes.

## Medidor destruido

- Se le cobra al socio solo si lo destruyó o lo perdió. Si se averió, cumplió su vida útil o lo robaron, lo paga la junta (Reglamento de Calidad, art. 27). **Costo:** para cobrarlo en otro caso hay que usar una factura aparte.
- Se puede facturar en el momento, o presentar primero la liquidación y facturarla cuando el socio la acepte. Vence a los 30 días; con menos, avisa.
- Se factura lo que se presentó, aunque después cambie el arancel. Si se anula la factura, la liquidación queda otra vez pendiente. Con un motivo se la puede dejar sin efecto.
- No cuenta para el corte.

## Facturas y notas

- No se anula una factura si otra posterior ya cobró su mora o su diferencia de lectura: primero se anula la posterior. **Costo:** un paso más en un caso raro.
- Al emitir el mes van todas las que están listas, con filtro por zona, o de a una. **Costo:** no se puede elegir un grupo a mano.
- Al anular una factura, la mora que había cobrado vuelve a la deuda.
- Anular, cancelar, nominar y emitir notas lo puede hacer quien atiende. Informar números sin usar, solo un administrador.
- El mes se imprime en un solo archivo o por zona. En AWS va de a 100 facturas, porque corta a los 60 segundos. Al imprimir se firma lo que falte. Una rechazada no sale hasta corregirla.
- No salen las de quien está cortado, suspendido o de baja al momento de imprimir, salvo que se pidan. **Costo:** si lo reconectan antes de imprimir, sale.
- La clase (normal, último aviso o desconexión) se decide al emitir, y solo en conexiones activas. **Costo:** si el socio paga después, el papel que ya tiene sigue diciendo lo mismo.
- Es último aviso con 2 facturas vencidas y desconexión con 3. Los dos números se cambian en Ajustes; con menos de 3 para cortar, avisa que el artículo 81 pide 3.
- Una nota de crédito no se redondea, salvo para no pasar lo que quedó de una factura redondeada.
- La pantalla muestra la factura con las 6 columnas de la plantilla. El PDF, que es el válido, lleva las 9 oficiales.
- El CSV de comprobantes, sin período ni búsqueda, trae lo emitido este mes. Los anulados van en cero.

## Multa por falta de pago

- Va en su propia factura, con el mismo vencimiento que la del mes, porque el artículo 77 no deja ponerla en la del servicio. **Costo:** quien tiene multa recibe dos comprobantes.
- Es una por cada factura mensual vencida, una sola vez, después de los días de gracia. No se multa a quien pagó antes de que saliera la siguiente. **Costo:** para multar todos los meses la misma deuda hay que cargarla a mano.
- Al activarla, lo que ya estaba vencido queda sin multa. Los saldos anteriores y las facturas aparte no llevan.
- No genera mora, se cobra después del servicio del mismo vencimiento y no cuenta para el corte.

## Cobros

- Anular un cobro y cargar saldos anteriores es solo del administrador. **Costo:** quien atiende tiene que pedirlo.
- Cada cobro guarda qué parte es tasa ERSSAN, pero no qué parte es IVA, porque el IVA se declara por lo emitido. **Costo:** ese dato habría que calcularlo.
- Un saldo a favor anterior al sistema no lleva recibo ni figura en la recaudación.
- El asiento que anula un cobro lleva la fecha de hoy: la tasa de aquel mes pudo haberse depositado.
- Cobrar con cheque exige número y banco: la DNIT los pide en la factura al contado.
- En efectivo se cobran solo múltiplos de Gs. 50; con otra forma de pago, cualquier importe. Siempre se propone lo que dice la factura. Si queda menos de Gs. 50, va redondeado en la próxima.
- La lista muestra todas las fechas. El total por forma de pago sale solo con un rango de fechas y sin otro filtro.
- El recibo se manda por WhatsApp solo si el titular sigue siendo quien pagó.

## Arqueo de caja

- Cuenta solo el efectivo: los cheques, las transferencias y las tarjetas van a Banco. **Costo:** un cheque guardado en el cajón no se cuenta.
- Un arqueo no se cambia ni se borra. Un gasto con fecha vieja que se carga hoy entra en el próximo.
- Si entra o sale plata mientras se cuenta, no se guarda una diferencia: dice cuánto se movió y pide contar de nuevo.
- La diferencia va a una sola cuenta de gasto, «Faltantes y sobrantes de caja». **Costo:** el contador puede querer separarlas.
- Si la junta ya tenía efectivo, el primer arqueo da un sobrante. Se evita cargando antes ese saldo con un asiento contra «Resultados acumulados y saldos iniciales».
- Pueden contar el administrador, el operador y el contador. El aviso de mucha plata en la caja viene apagado; el estatuto modelo (art. 64) pone como tope un salario mínimo.

## Cortes

- Para cortar cuentan las facturas del servicio vencidas y los saldos anteriores, uno cada uno. Las notas de débito, las multas y las facturas aparte no cuentan. El aviso guarda la mora a ese día, y dice en otro renglón lo demás que está vencido.
- La factura de desconexión abre el plazo de 15 días más 5 para repartirla, y nunca antes de que venza ella misma. Las siguientes repiten esa fecha, y anularla cierra el aviso. **Costo:** se espera 5 días más que con el aviso entregado en mano.
- Un aviso que se quitó se vuelve a abrir con la factura del mes siguiente. El plazo es de 1 día como mínimo.
- En una junta nueva no se le factura nada a quien tiene el servicio cortado. **Costo:** el artículo 81 permite cobrarle el cargo fijo; se cambia en Ajustes.
- Una deuda de menos de Gs. 50 no cuenta como vencida ni impide suspender el servicio, porque no se puede pagar en efectivo. La cuenta la muestra igual.
- Un aviso lo puede quitar quien atiende, con un motivo. **Costo:** se puede quitar por error; queda en auditoría y se vuelve a avisar.

## Contrato, constancias y asambleas

- Del contrato se guarda solo la fecha en que se firmó en papel, y un titular nuevo firma el suyo. **Costo:** el papel firmado se archiva aparte.
- El lugar donde se retira el agua queda escrito en cada factura de desconexión: cambiarlo no toca las que ya salieron.
- El padrón de la asamblea cuenta un voto por persona, aunque tenga varias conexiones. Una deuda vencida en cualquiera de sus cuentas le quita el voto, no la voz. Siempre es al día de hoy. **Costo:** si el estatuto de la junta dice otra cosa, se corrige a mano en la planilla.
- La constancia de no adeudar se niega con cualquier deuda, aunque no haya vencido, y dice lo que todavía no se facturó.
- Lo que se escribe para los papeles de la asamblea no se guarda. **Costo:** si se cierra la página, hay que volver a poner la fecha y el lugar.
- Los artículos del estatuto modelo se nombran en la pantalla y no en el papel, porque el de cada junta puede ser otro.

## Facturación electrónica

- El envío «automático» va de a uno, o por lote desde diez pendientes. **Costo:** con lotes la respuesta tarda unos minutos.
- Reintentar una factura rechazada toma los datos actuales del socio. El número no cambia.
- Un comprobante de un timbrado viejo no se firma hasta volver a poner ese timbrado.
- Si la DNIT aceptó una cancelación o una nominación y acá no se llegó a guardar, se completa al reintentar.
- El RUC se consulta solo con el certificado cargado.
- El XML se baja solo si está firmado. WhatsApp lleva el enlace de la DNIT solo si se aprobó en producción.

## Contabilidad e informes

- Depositar en ERSSAN más de lo cobrado pide confirmar. El depósito puede salir de caja o de banco.
- ERSSAN cuenta las facturas cobradas: lo pagado por adelantado entra cuando cubre una factura.
- Las cuentas por cobrar, la tasa y los saldos a favor los mueve solo el sistema: no se usan en asientos manuales.
- Un asiento anulado no se tacha. Valen los dos, el original y el que lo revierte.
- El Resumen muestra el último período facturado junto con lo recaudado este mes, porque lo de un mes se cobra al siguiente. Lo compara con los mismos días del mes anterior.
- En «Actividad reciente», lo contable lo ven el administrador y el contador; lo de usuarios y ajustes, solo el administrador.

## Reportes

- La pantalla muestra hasta 3.000 renglones; la planilla los trae a todos, y los totales siempre cuentan a todos.
- Los m³ son el consumo real. **Costo:** si un mes se estimó y después se leyó, puede no ser lo que se facturó.
- Los de un mes cuentan sus facturas mensuales y sus multas. Las notas y las facturas aparte están en «Facturado por concepto». **Costo:** el total no es el del libro de ventas, que va por fecha de emisión.
- La zona es la que la cuenta tiene hoy; el plan es el que dice la factura. **Costo:** si alguien cambia de zona, sus meses viejos se ven en la nueva.
- «Cortadas hace más de seis meses» mira solo conexiones con medidor, y las importadas cuentan desde que se cargaron. La antigüedad de un medidor importado no se sabe hasta que se cambia.
- Los redondeos van juntos en un renglón de «Gastos».
- En la rendición de cuentas, pasar plata de la caja al banco no cuenta. Un asiento manual de caja o banco contra el patrimonio se toma como «Lo que había al empezar». **Costo:** un aporte cargado así se vería como dinero que ya estaba; va contra otra cuenta.
- El balance muestra aparte el resultado de años anteriores que no se pasó al patrimonio.
- El informe mensual a la ERSSAN deja en blanco lo que el sistema no sabe: agua producida, productos químicos y personal. **Costo:** se completa a mano.
- Los de caja y ERSSAN los ven el administrador y el contador; los arqueos, también el operador; la actividad de los usuarios, solo el administrador. Quien lee medidores no ve ninguno.

## Importación

- La columna Cuenta es obligatoria; quien no las numera pone 1, 2, 3. Es lo que evita duplicar al repetir, y las que ya están nunca se modifican. **Costo:** no se pueden corregir muchas de una vez por planilla.
- Entran hasta 1.500 socios o 1.000 lecturas por vez, por el límite de tiempo de Amplify. **Costo:** una junta más grande carga en partes.
- El padrón lo importa solo un administrador. Las lecturas, quien lee medidores.
- Se pregunta desde qué mes se factura y cuándo se leyó.
- Las zonas que faltan se crean después de confirmar. Los planes tienen que existir. Sin dirección se usa el nombre de la zona.
- El mismo documento con otro nombre es un error. Dos personas sin documento y con el mismo nombre son dos socios. Los documentos extranjeros se cargan a mano.
- Una lectura con coma se rechaza: no se sabe si son litros o miles.

## Pantallas

- Las letras son más grandes y los grises más oscuros que en la plantilla, para que se lean. **Costo:** entra un poco menos en cada pantalla.
- Sirve cualquier color de la junta: las letras de los botones son blancas o negras según el contraste, y los textos usan una versión más oscura. **Costo:** con un color muy claro, el texto no es exactamente ese.
- En el celular las listas muestran solo nombre, estado e importe, y cada medidor es una ficha. **Costo:** el resto se ve al abrir. Libro mayor y Sumas y saldos se corren de costado.
- Tocar afuera cierra las ventanas de consulta, no los formularios.
- En la planilla de lecturas solo el nombre abre la cuenta.
- Mientras se emite, la pantalla no se actualiza; lo hace al cerrar el resultado.
- Las facturas se imprimen del PDF. En la página de una factura, Ctrl+P saca solo la factura. Los reportes, el contrato y los demás papeles se imprimen de su página.
- En las notebooks, los textos de las tablas ocupan más renglones en vez de correrse de costado.
- Los colores del gráfico son fijos y no el de la junta, para que se distingan también con daltonismo.
- El ícono es una gota propia, no el logo de v0. Lo que se dejó de usar de la plantilla está en `docs/plantilla-v0`.

## Agregado sobre lo pedido

Libro mayor, tasa ERSSAN mes por mes, «Registrar un gasto», los «Primeros pasos» de una instalación nueva, CSV en Cobros y en Comprobantes, importar conexiones cortadas o suspendidas, bajar el padrón y bajar la hoja para salir a leer. En la segunda etapa: estado de cuenta, constancia de no adeudar, planilla para repartir las facturas y los papeles de la asamblea (convocatoria, notas a los organismos, padrón, asistencia, candidaturas y acta).

## Al actualizar una junta que ya funciona

- Conserva sus ajustes y sus precios. Sigue cobrando el consumo mínimo durante el corte, y «Cambio de titular» mantiene su precio hasta que alguien lo edite.
- Los RUC desde 80 millones quedan como «Empresa o institución». **Costo:** hay que marcar a mano cuáles son entidades del Estado.

## Publicación en AWS

- **Sin la base de Amplify.** La base va en Neon, y se sacó todo lo que usaba la otra: su conector, la carpeta `migrations/` y el comando que la llenaba. **Costo:** para volver a ella hay que recuperarlo del historial de Git.
- **Las claves van solo en `production`.** La vista previa de otra rama se detiene por falta de claves, así no cambia las tablas de la base de verdad. **Costo:** para ver una rama funcionando hay que darle otra base.
- **La base se pone al día cuando ya compiló, justo antes de publicar.** **Costo:** por un momento la versión anterior trabaja con las tablas nuevas. Una migración que borre o renombre algo se reparte en dos publicaciones.
- **Las tareas automáticas las pide GitHub**, una vez por hora, de lunes a sábado de 7 a 18. **Costo:** lo que queda sin respuesta un sábado a la tarde se reintenta el lunes; la DNIT da 72 horas.
- **Conexiones nuevas después de 10 segundos sin uso.** Neon corta las que quedan libres y un servidor congelado no se entera. **Costo:** esa pantalla tarda un poco más.
- **El orden alfabético lo define cada columna** (migración `0010`). Neon ordena por el código de cada letra, y dejaba al final los nombres que empiezan con acento o con ñ.
- **El adaptador de AWS queda fijo en la 1.1.0**, porque la 1.1.1 puede no publicar. **Costo:** hay que subirlo a mano.
- **`db:init` arma las tablas de una base de afuera solo si está vacía.** `db:seed` no trabaja con una base de afuera: sus contraseñas están a la vista en el código.

## Código

- Cada junta es un repositorio, un proyecto de Neon y una aplicación de Amplify.
- El módulo de SIFEN quedó en varios archivos (`lib/sifen`) en lugar de uno.
- Abrir, corregir y deshacer un período está en `closing.ts`; `periods.ts` solo consulta.
- `documentSteps` decide qué botones se ven y el servicio lo vuelve a comprobar.
- Los reportes comparten un motor (`lib/domain/report.ts`) y están por tema en `lib/reports`.
- Qué facturas se imprimen lo decide `toHand` (`lib/domain/print.ts`), igual para la pantalla y para el archivo.
- El esquema oficial de SIFEN trae un nombre con un espacio de más («dEntCont »): las pruebas lo corrigen al cargarlo.
- El aviso «Facturas de…» usa el mismo cálculo que el cierre del período. **Costo:** entre el fin del mes y la emisión, cada pantalla lo repite.
- La búsqueda es una dirección (`/buscar`) y no una acción, porque las acciones van de a una.
- Los enlaces no piden la página de antemano: son menos consultas a la base.
- La hora de la auditoría la pone la aplicación, igual que en los cobros.

## Detalles menores sin resolver

- En el PDF, las letras ỹ, ẽ, ĩ, ũ y g̃ salen sin su tilde: las letras de fábrica de un PDF no las traen.
- La nota que dejó la consulta de un RUC sigue ahí si después se cambia el número.
- En el celular, un número de factura puede cortarse en un guion, y la tabla de «Ver las lecturas» se corre de costado.
