# Sistema para juntas de saneamiento: diseño

Aprobado el 26/12/2026. Lo que decidió el dueño del proyecto está marcado como **pedido**; lo demás son decisiones de construcción que se pueden cambiar. Las que se tomaron durante la construcción están en [decisiones](../decisiones.md). Lo que se agregó y lo que cambió el 27/12/2026 está en la [segunda etapa](2026-12-27-segunda-etapa-design.md).

## Para qué

Una junta de saneamiento necesita leer medidores, facturar, cobrar y llevar sus cuentas con un solo programa, sin cobrarle dos veces el IVA ni la tasa ERSSAN al socio que arrastra una deuda, y emitiendo facturas electrónicas que la DNIT acepte.

**Logra su objetivo si** la administración puede, sin tocar código: configurar la junta y sus aranceles, cargar el padrón, tomar las lecturas del mes, emitir todas las facturas, cobrar, cortar y reconectar, y entregarle al contador el libro de ventas, los asientos y la liquidación de ERSSAN.

**Sería un fracaso si**: la deuda anterior vuelve a llevar IVA o tasa; un pago o una factura se duplica; un cambio de arancel altera facturas ya emitidas; o sale algo hacia la DNIT sin que alguien lo haya encendido.

## Lo pedido

1. Todos los aranceles configurables: conexión nueva y cualquier otro servicio.
2. Plan para quien no tiene medidor: importe fijo.
3. Consumo mínimo: lo pagan todos, usen agua o no; cada junta lo usa o no.
4. Plan básico: importe fijo mientras no se pasen los m³ del plan.
5. Excedente: además del plan básico, cada m³ de más.
6. Monto anterior facturado sin repetir IVA ni tasa ERSSAN.
7. Que funcione contablemente y conforme a la ley.
8. Configurar si la junta está exonerada de IVA o no.
9. Un sistema por junta, con su logo y todos sus datos configurables.
10. Facturación electrónica como la de FenixERP.
11. PostgreSQL local ahora; AWS Amplify (Gen 3) después.
12. Respetar la plantilla y su interfaz.

## Fuera de esta versión

Cuotas automáticas (sí hay pagos parciales y se elige el vencimiento de cada factura), segundo vencimiento, cierres de caja por turno, reclamos con su proceso de verificación, alcantarillado calculado por consumo (se puede cargar como servicio fijo), lectura sin conexión a internet, cobro por bocas externas, correo automático y retenciones.

## Cómo se construye

| Opción | A favor | En contra |
|---|---|---|
| **Una instalación por junta** (pedido) | Datos, logo, certificado y numeración separados; se instala igual en una computadora o en Amplify | Cada junta se actualiza por separado |
| Un sistema para muchas juntas | Una sola actualización | Un error mezcla datos de juntas distintas; el certificado de todas en un mismo lugar |

Se eligió la primera. No hay identificador de junta en las tablas: hay una sola fila de ajustes.

Para la facturación electrónica se consideró llamar al servicio de FenixERP o portar el módulo. Se porta el del proyecto `estacion-de-servicio-pos-y-sifen`, que salió de FenixERP y ya se probó contra el ambiente de prueba de la DNIT: un servicio aparte obligaría a instalar dos programas por junta.

**Base técnica**: Next.js 16 y React 19 (los de la plantilla), PostgreSQL con Drizzle, acciones de servidor, acceso propio con usuario y contraseña, vitest. Importes en guaraníes enteros; metros cúbicos enteros. Nombres del código en inglés; pantallas, comentarios y pruebas en español.

## Reglas de negocio

### IVA

- **Exonerada**: las juntas lo están por la Ley 6380/2019, art. 100 num. 5, y siguen obligadas a facturar. Sus líneas van a SIFEN como «Exonerado» (`iAfecIVA` 2), no como exentas.
- **Gravada**: 10 % incluido en el precio (IVA = total ÷ 11). Un ajuste dice si los aranceles cargados ya lo incluyen o si se suma.
- Cada arancel sigue el régimen de la junta, o se fija en exento o gravado: la exoneración no cubre plomería, construcción ni préstamos.
- La respuesta de la DNIT a una consulta vinculante vale para quien consultó (Ley 125/91, art. 244). Por eso los ajustes guardan el número de la consulta propia.
- Cada línea emitida guarda su tratamiento. Cambiar el régimen no toca lo ya emitido.

### Tasa ERSSAN

- Hasta 2 % (Ley 1614/2000, art. 22), en una línea separada (Decreto 18.880/2002, art. 30).
- Base: servicio regulado, consumo presunto y mora, sin IVA. No entran conexión, desconexión, reconexión, medidores ni multas; cada arancel tiene su interruptor.
- Va como exenta de IVA. Hay un ajuste para que siga el régimen de la junta, que solo cambia algo si está gravada.
- Se deposita antes del día 10 sobre lo **cobrado** el mes anterior (Res. ERSSAN 3/2009). Por eso cada cobro guarda qué parte es tasa.

### Servicio del mes

Con medidor, según los m³ del período:

- Con consumo mínimo **«piso»** (el que viene puesto): hasta los m³ del mínimo, incluso cero, se paga solo el mínimo; pasándolos, el plan básico; pasando los del plan, plan básico más excedente.
- Con consumo mínimo **«sumado»**: el mínimo se agrega siempre, tenga o no medidor.
- Sin consumo mínimo: el plan básico se paga siempre, más el excedente.

Sin medidor se paga el importe fijo del plan. El mínimo es general y cada plan puede tener el suyo. En modo «piso» no puede ser mayor que el plan básico: quien gasta menos pagaría más.

Los precios de un plan rigen desde un período. Una factura usa los de su período y los conserva.

### Lecturas

- Consumo = lectura actual − anterior. Al cambiar el medidor, lo que marcó el viejo se suma al período.
- Sin lectura se factura el promedio de los últimos 4 períodos medidos, y avisa si ya van dos seguidos (Reglamento de Calidad, art. 68). Cuando vuelve a haber lectura, el consumo real se reparte entre los períodos estimados y la diferencia va a la factura siguiente si es a cobrar, o a una nota de crédito si es a devolver. Si el medidor estaba averiado, lo estimado queda firme.
- Quien pasa de no tener medidor a tenerlo paga lo menor entre las dos formas durante dos períodos, y la factura informa cuánto habría sido por el medidor (art. 69).
- Un período tiene de 28 a 32 días (art. 70). Con otra cantidad pide confirmar.
- Se marca el consumo que supera en 60 % el promedio de los últimos 6 períodos.

### Monto anterior

- Es un dato de la factura, no una línea: su IVA y su tasa ya se facturaron. En pantalla y en el KuDE va en un recuadro aparte, y en el XML en `dSalAnt`, el campo que SIFEN tiene para eso, fuera de los totales.
- Lo único nuevo es la **mora**: deuda × tasa anual × días ÷ 365, desde el vencimiento o desde la última mora facturada, y también por los días que pasaron hasta que se pagó. Como la mora sin pagar integra la deuda siguiente, se capitaliza una vez por mes (Reglamento de Calidad, art. 78 inc. 2 y 8). Hay días de gracia opcionales, hasta 20.
- La tasa de interés se carga a mano: es la activa promedio a 30 días que publica el Banco Central.

Ejemplo, con plan de 30.000 hasta 15 m³, excedente de 2.500, tasa de 2 %, mora de 18 % anual y 30.600 vencidos hace 30 días, para 19 m³:

| | Gs. |
|---|---|
| Plan básico | 30.000 |
| Excedente, 4 m³ | 10.000 |
| Mora | 453 |
| Tasa ERSSAN, 2 % de 40.453 | 809 |
| Redondeo a favor del socio (SEDECO) | −12 |
| **Total de la factura** | **41.250** |
| Saldo anterior | 30.600 |
| **Total a pagar** | **71.850** |

### Cobros

- Se cubre primero la deuda más vieja. Dentro de una factura parcial: impuestos y tasas, mora, servicios ocasionales y servicio regular (art. 78 inc. 5).
- Lo que sobra queda a favor y se aplica solo a la factura siguiente.
- Anular un cobro devuelve la deuda a como estaba y queda registrado; no se borra nada.

### Cortes

- Se habilita con 3 facturas vencidas y 15 días de aviso (Reglamento de Calidad, art. 81; Ley 1614/2000, art. 54). Los dos números son ajustes.
- Durante el corte se sigue cobrando el cargo fijo. Un ajuste elige cuál: el consumo mínimo, el plan básico o nada.
- Al cortar y al reconectar se propone el arancel que corresponda. Se reconecta cuando no queda nada vencido; la administración puede autorizar otra cosa dejando el motivo.
- La suspensión pedida por el socio exige estar al día y no genera facturas mensuales.

### Factura

- **Mensual**: servicio, mora, servicios fijos de la conexión y aranceles pendientes. Una sola por conexión y período.
- **Aparte**: conexión nueva, multas o lo que se elija. Las multas nunca van en la mensual (art. 77). Se puede cobrar en el momento (contado).
- Vence no antes de 10 días de emitida (art. 75), y de 25 a 35 días después del vencimiento anterior (art. 78 inc. 1). Fuera de eso pide confirmar.
- Desde la lectura hay 10 días para emitirla (art. 75): el aviso de facturas pendientes dice hasta cuándo.
- El KuDE lleva lo que exige el art. 76: medidor, período y días, lecturas, precios, vencimiento, saldo anterior, saldo a favor, dónde pagar, dónde reclamar y la leyenda de ERSSAN.
- Se corrige con nota de crédito o de débito, o se cancela dentro de las 48 horas de aprobada.

### Contabilidad

Cada operación genera su asiento en la misma transacción:

| Operación | Debe | Haber |
|---|---|---|
| Factura | Cuentas por cobrar | Servicio de agua, otros servicios, recargos, tasa ERSSAN a depositar, IVA débito |
| Nota de crédito | Lo mismo al revés | |
| Cobro | Caja o banco | Cuentas por cobrar, saldos a favor |
| Saldo a favor aplicado | Saldos a favor | Cuentas por cobrar |
| Depósito a ERSSAN | Tasa ERSSAN a depositar | Banco |

La tasa es una deuda con ERSSAN, no un ingreso. El plan de cuentas se puede editar y hay asientos manuales para gastos y depósitos. Salen libro diario, libro mayor, sumas y saldos, libro de ventas y antigüedad de saldos, en pantalla y en CSV.

## Datos

- `settings`: una fila con la junta, régimen, reglas, timbrado, logo, color y acceso a SIFEN.
- `users`, `sessions`, `audit_log`.
- `zones`, `categories`, `plans`, `plan_rates` y `minimum_rates` (precios y consumo mínimo, por período), `fees` (aranceles).
- `customers` → `connections` → `readings`, `meter_changes`, `connection_services`, `charges`, `service_events`, `cutoff_notices`.
- `periods`: el mes, con sus fechas de lectura.
- `documents` y `document_lines`: lo fiscal, inalterable. `document_counters`, `document_events`, `voided_ranges`.
- `receivables`: lo que se debe. Sale de una factura, de una nota de débito o de un saldo anterior al sistema.
- `payments` y `allocations`: qué cobro cubrió qué deuda, con su parte de tasa ERSSAN.
- `erssan_deposits`, `accounts`, `journal_entries`, `journal_lines`.

Separar comprobante de deuda permite cargar lo que se debía antes de usar el sistema sin inventar una factura.

## Pantallas

La plantilla define la estructura, los colores y los componentes. Cambian dos cosas: los textos crecen, porque muchos medían entre 6 y 9 píxeles, y la tarjeta de «presión del pozo», que no tiene de dónde salir, muestra el avance de lecturas del mes.

| Menú | Qué se hace |
|---|---|
| Resumen | Recaudación, facturado, morosidad, agua, cobros del mes, actividad y accesos |
| Socios y conexiones | Padrón con filtros, panel lateral, cuenta completa, alta, importación |
| Lecturas y facturación | Cargar lecturas, importar, ver el cálculo, emitir el período, imprimir todas |
| Cobros | Cobrar, recibo, anular |
| Avisos y cortes | Quién corresponde, aviso impreso, corte y reconexión |
| Comprobantes SIFEN | Lista, KuDE, XML, notas, cancelación, reenvío |
| Aranceles | Planes, consumo mínimo, otros aranceles y simulador |
| Contabilidad | ERSSAN, libros y asientos |
| Ajustes | Junta y logo, reglas, SIFEN, zonas y categorías, usuarios, auditoría |

**Roles**: administrador (todo), operador (socios, lecturas, facturación, cobros y cortes), lecturista (solo lecturas) y contador (consulta todo y registra asientos).

## SIFEN y seguridad

- El certificado, su contraseña y el CSC se cargan en Ajustes y se guardan cifrados (AES-256-GCM) con una clave que está solo en el servidor. Así no hace falta configurar otro servicio en AWS.
- El envío viene apagado y en ambiente de prueba. Sin certificado, los comprobantes se numeran y esperan.
- El logo se guarda en la base: en Amplify no hay disco propio que perdure.
- Contraseñas con scrypt, sesiones de 12 horas guardadas como resumen, bloqueo tras 5 intentos y permiso verificado en cada acción.

## Pruebas

Las reglas de dinero (servicio, mora, imputación, tasa, notas) se prueban primero, sin base. Los servicios, contra una base de pruebas. El XML, contra los esquemas oficiales, y el envío, contra una DNIT simulada. **No se envía nada a la DNIT real**, ni siquiera a su ambiente de prueba, sin autorización.

## Sin confirmar

- La tasa ERSSAN de 2026 y su reglamento tarifario no están publicados donde se los pudiera leer: 2 % es el tope legal y queda editable.
- Si la tasa ERSSAN y la mora llevan IVA en una junta gravada: lo tiene que definir un contador.
- `dSalAnt` y las líneas exoneradas cumplen el esquema oficial, pero no se probaron contra la DNIT.

## Fuentes

- Ley 6380/2019: https://www.dnit.gov.py/web/portal-institucional/w/d-ley-n-6380-19
- Consultas vinculantes a juntas (782, 872, 873, 874 y 876): https://www.dnit.gov.py/web/portal-institucional/consultas-vinculantes
- Ley 1614/2000: https://paraguay.justia.com/nacionales/leyes/ley-1614-nov-2-2000/gdoc
- Decreto 18.880/2002: https://paraguay.justia.com/nacionales/decretos/decreto-18880-oct-2-2002/gdoc
- Resolución ERSSAN 3/2009: https://paraguay.justia.com/nacionales/leyes/resolucion-n-3-del-23-de-diciembre-de-2009-por-la-cual-se-establece-la-tasa-retributiva-del-servicio-de-provision-de-agua/gdoc
- Reglamento de Calidad para Permisionarios: https://www.undp.org/sites/g/files/zskgke326/files/migration/py/2-reglamento_de_calidad_para_permisionarios.pdf
- Manual técnico SIFEN v150: https://tdn.totvs.com.br/download/attachments/502840885/MT_E_Kuatia_V150_24_06_2019.pdf?api=v2
