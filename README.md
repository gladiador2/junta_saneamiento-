# Sistema para juntas de saneamiento

Padrón de socios, lecturas, facturación electrónica (SIFEN), cobros y arqueo de caja, avisos y cortes, contrato y papeles de la asamblea, 80 reportes, tasa ERSSAN y contabilidad. Cada junta tiene su propia instalación, con su logo, sus precios y su base de datos.

Está hecho con Next.js 16, PostgreSQL y Drizzle. Funciona en una computadora de la junta, o en AWS Amplify con la base en Neon ([cuál conviene y cómo publicarlo](docs/despliegue-aws.md)).

## Puesta en marcha

Hacen falta Node.js 22 o posterior y PostgreSQL (se probó con la versión 19).

1. Copiar `.env.example` como `.env.local`. Poner la contraseña de PostgreSQL en las dos direcciones y completar `CLAVE_SECRETOS` con lo que da el comando que está ahí mismo.
2. `corepack pnpm install`
3. Crear la junta de una de estas dos formas:
   - `corepack pnpm db:seed`: una junta ficticia con seis meses de facturas, cobros y lecturas, para conocer el sistema.
   - `corepack pnpm db:init`: la junta de verdad. Pregunta sus datos y muestra, una sola vez, la contraseña provisoria de quien la administra.
4. `corepack pnpm dev` y abrir http://localhost:3000

Los dos comandos del paso 3 crean la base y las tablas si faltan, y no tocan una base que ya tiene una junta. **Para pasar del ejemplo a la de verdad**, cambiar el nombre de la base en `DATABASE_URL` y correr `db:init`.

Usuarios del ejemplo: `admin`, `operador`, `lecturista` y `contador`. La contraseña de todos está en `lib/db/seed.ts`.

## Primer día de una junta

El Resumen muestra estos pasos y va marcando los que están hechos:

1. **Datos de la junta** (Ajustes). RUC, ciudad, actividad, timbrado, logo y color. En «IVA, ERSSAN, mora y cortes», las reglas: si está exonerada, la tasa, el interés por mora, y con cuántas facturas vencidas se avisa y se corta. En «Contrato y agua», lo que firma cada socio y dónde se retira agua durante un corte. En «Usuarios», una cuenta para cada persona.
2. **Primer período** (Lecturas y facturación). El mes que se va a leer y facturar. Conviene abrirlo antes de cargar precios y socios, así los dos valen desde ese mes.
3. **Planes y precios** (Aranceles). Planes con y sin medidor, consumo mínimo si la junta lo usa, y los demás servicios: conexión nueva, reconexión, medidor destruido, la multa por falta de pago si la junta la cobra, y los que hagan falta. El simulador muestra cuánto pagaría un socio.
4. **Socios y conexiones**. De a uno, o con «Importar»: se pegan las celdas de Excel o se sube un CSV, que puede traer lo que cada uno ya debe. Entran hasta 1.500 por vez.
5. **Envío a la DNIT** (Ajustes → Facturación electrónica). Certificado, CSC y, si el punto de expedición ya se usó, el número siguiente. Empezar en el ambiente de prueba: ver [SIFEN](#sifen).
6. **Primeras facturas** (Lecturas y facturación → emitir). Antes de emitir se ve el cálculo de cada una.

## Cada mes

1. **Leer** los medidores y cargar las lecturas, una por una o con la planilla.
2. **Emitir** (Lecturas y facturación → emitir). Cada factura sale sola con su clase: normal, último aviso o desconexión.
3. **Imprimir todas juntas**, con «Imprimir las emitidas» ahí mismo o en Comprobantes. Salen ordenadas por zona, cada multa detrás de su factura. Las de quienes tienen el servicio cortado, suspendido o dado de baja quedan afuera; se pueden sumar o elegir una sola clase o zona.
4. **Repartir** con la «Planilla para repartir facturas» (Reportes). La firma de quien recibe es la constancia de entrega.
5. **Cobrar**, y al cerrar el día hacer el **arqueo** (Cobros → Arqueo de caja).
6. **Cortar** a quien no pagó, cuando se cumple el plazo (Avisos y cortes, o el reporte «Lista para salir a cortar»).
7. **Informar y depositar a la ERSSAN** hasta el día 10. El reporte «Informe mensual a la ERSSAN» sale armado, con renglones en blanco para lo que el sistema no sabe: agua producida, productos químicos y personal.

## Trabajar con una computadora de la junta

Un corte de internet no frena nada: solo la DNIT lo necesita, y da 72 horas para recibir cada comprobante.

1. `corepack pnpm build` y después `corepack pnpm start`. Los demás equipos entran a `http://IP-DE-LA-PC:3000`. Si otro programa ya usa ese puerto, `corepack pnpm start -p 3001`.
2. Fijar esa IP en el router y permitir el puerto en el firewall solo para la red local.
3. Hacer que arranque con Windows, que el equipo no se suspenda y que la hora se sincronice sola: con el reloj adelantado, la DNIT rechaza las firmas.
4. Programar las [copias de seguridad](#copias-de-seguridad).

En la red local se entra por http, sin cifrar. Por eso el wifi de la oficina no puede ser el mismo que el de las visitas, y **ese puerto no se abre a internet**. Para leer medidores en la calle sin publicarlo, bajar la hoja desde Lecturas → «Importar CSV», completarla y volver a cargarla.

Para instalar una versión nueva: sacar una copia, detener el sistema, reemplazar los archivos sin tocar `.env.local`, correr `corepack pnpm install`, `corepack pnpm db:migrate` y `corepack pnpm build`, y volver a arrancarlo.

## Copias de seguridad

**El sistema no las hace solo:** hay que programarlas. Con la base en Neon, los comandos son [otros](docs/despliegue-aws.md#copias-de-seguridad).

Para sacar una, en PowerShell:

```powershell
$env:Path += ";C:\Program Files\PostgreSQL\19\bin"
New-Item -ItemType Directory -Force C:\respaldos | Out-Null
pg_dump -U postgres -Fc -f "C:\respaldos\junta-$(Get-Date -Format yyyy-MM-dd).dump" junta_saneamiento
```

- Guardar esas líneas en un archivo `.ps1` y correrlo todos los días con el Programador de tareas. Para que no pida la contraseña, escribirla en `%APPDATA%\postgresql\pgpass.conf`, en una línea: `localhost:5432:*:postgres:CONTRASEÑA`.
- Una copia en el mismo disco se pierde con él. Llevarla a otro disco o a una carpeta que se sincronice con la nube, donde entre solo la administración: tiene los datos personales de los socios.
- Guardar `CLAVE_SECRETOS` en otro lugar. Sin ella la copia sirve igual, pero hay que volver a cargar el certificado, su contraseña y el CSC.

Para restaurar, siempre en una base nueva:

```powershell
createdb -U postgres junta_restaurada
pg_restore -U postgres --no-owner -d junta_restaurada C:\respaldos\junta-2027-01-15.dump
```

Después, cambiar el nombre de la base en `DATABASE_URL` y reiniciar el sistema. Lo que se emitió después de esa copia ya lo tiene la DNIT, que rechaza un número repetido: antes de volver a facturar, poner el número siguiente en Ajustes → Facturación electrónica → Numeración. Practicar todo esto una vez antes de necesitarlo.

## Cómo se calcula una factura

- **Servicio.** Sin medidor, el importe fijo del plan. Con medidor, el plan básico hasta sus m³ y el excedente por cada m³ de más.
- **Consumo mínimo.** Cada junta lo usa o no. *Como piso*, quien gasta hasta sus m³, incluso cero, paga solo el mínimo en lugar del plan. *Sumado*, se agrega siempre, haya o no medidor. Un plan puede tener el suyo.
- **Saldo anterior.** Se muestra, pero no es una línea de la factura: su IVA y su tasa ya se facturaron. En el XML va en `dSalAnt`, fuera de los totales.
- **Mora.** Es lo único nuevo que genera una deuda vieja: deuda × interés anual × días ÷ 365. Va una vez por factura. Si se cambia el interés, el nuevo corre desde ese día.
- **Tasa ERSSAN.** Hasta 2 % del servicio y la mora, sin IVA. No alcanza a la conexión, la reconexión, los medidores ni las multas. Se deposita sobre lo cobrado, no sobre lo facturado, y por eso cada cobro guarda qué parte es tasa.
- **Redondeo.** Lo que hay que pagar baja hasta el múltiplo de 50 guaraníes, a favor del socio (Resolución SEDECO 1670/2022). El IVA y la tasa se calculan antes. En efectivo se cobran solo múltiplos de 50.
- **IVA.** Se elige en Ajustes: exonerada, o gravada con 10 %. Cada arancel sigue a la junta o se fija aparte, porque la exoneración no cubre, por ejemplo, trabajos de plomería.
- **Sin lectura.** Se factura el promedio de los últimos cuatro períodos medidos. Cuando se vuelve a leer, la diferencia va en la factura siguiente o en una nota de crédito. Si el medidor estaba averiado, lo estimado queda firme.
- **Medidor nuevo.** Los dos primeros meses se cobra lo que ya pagaba, si es menos, y la factura informa cuánto habría sido por el medidor.

Los límites del Reglamento de Calidad avisan y piden confirmar, no bloquean. Entre otros: un período de menos de 28 días o de más de 32, un vencimiento a menos de 10 días de la emisión, o a menos de 25 o más de 35 del anterior.

Ejemplo: 19 m³ con un plan de 30.000 hasta 15 m³, excedente de 2.500, tasa de 2 %, mora de 18 % anual y 30.600 vencidos hace 30 días.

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

Las normas en las que se basa cada regla están en el [diseño](docs/superpowers/specs/2026-12-26-sistema-junta-saneamiento-design.md) y en el de la [segunda etapa](docs/superpowers/specs/2026-12-27-segunda-etapa-design.md).

## Avisos, multas y cortes

- **Clases de factura.** Con 2 facturas vencidas, la del mes sale como último aviso; con 3, como desconexión, y así cada mes hasta que el socio se ponga al día o se le corte. Los dos números se cambian en Ajustes.
- **Corte.** La factura de desconexión es el aviso previo del artículo 81 del Reglamento de Calidad: dice cuánto se debe, cuánto cuestan el corte y la reconexión, y desde qué día se puede cortar (15 días, más 5 para repartirla). También se puede hacer un aviso suelto, con talón para firmar.
- **Multa por falta de pago.** Es fija, una sola vez por cada factura del mes que se venció. Sale en una factura aparte, junto con la del mes, porque el artículo 77 no deja mezclarlas. No lleva interés y no cuenta para el corte. **Viene apagada:** antes de activarla, ver [qué confirmar](#qué-confirmar-antes-de-facturar-de-verdad).
- **Medidor destruido.** Al cambiarlo se pregunta por qué. Solo si lo destruyó o lo perdió el socio se le cobra: en una factura aparte, a 30 días y con su liquidación impresa, que puede objetar.
- **Agua durante el corte.** La factura de desconexión, el aviso y el contrato dicen dónde retirar agua sin cargo. El lugar se pone en Ajustes → Contrato y agua.

## Socios del Estado

La DNIT rechaza la factura a una escuela, una municipalidad o un hospital si no va como operación con el Estado. Por eso cada socio tiene un tipo: persona, empresa o Estado. Al del Estado se le pide el RUC, el código de contratación que le dio la DNCP y su fecha. Mientras falte ese código, sus facturas salen con uno genérico y la cuenta lo avisa.

El agua figura en el catálogo de la DNCP como 83101501. Las tres o cuatro cifras que siguen están en el contrato o en la orden de compra, y se cargan en Ajustes → Facturación electrónica.

## Contrato, papeles y asamblea

- **De cada socio**, en su cuenta: solicitud de ingreso, contrato, estado de cuenta, constancia de no adeudar y liquidación del medidor.
- **De la asamblea**, en Documentos: convocatoria, padrón de habilitados, planilla de asistencia, formulario para candidatos y modelo de acta. La rendición de cuentas está en Reportes, y se imprime con el lugar para las firmas.
- El texto del contrato se cambia en Ajustes. Lo que va entre llaves, como `{{socio}}`, se completa solo.
- Vota cada persona una vez, aunque tenga varias conexiones, y solo si está al día. Quien debe tiene voz.

## Roles

| Rol | Qué puede hacer |
|---|---|
| Administrador | Todo, incluso Ajustes, usuarios y auditoría |
| Operador | Socios, lecturas, facturación, cobros, arqueo, cortes, comprobantes, documentos y reportes, menos los de caja, contabilidad y ERSSAN |
| Lecturista | Solo cargar lecturas |
| Contador | Consultar todo, hacer el arqueo y registrar asientos, gastos y depósitos a ERSSAN |

## SIFEN

Factura (tipo 1), nota de crédito (5) y nota de débito (6): XML v150, firma, QR, KuDE en A4 o en rollo de 80 mm, envío, consulta, cancelación, nominación e inutilización. Se portó del sistema de la estación de servicio, que salió de FenixERP y se probó en el ambiente de prueba de la DNIT.

**Este sistema todavía no le envió nada a la DNIT, ni siquiera a su ambiente de prueba.** El XML firmado cumple los esquemas oficiales (`tests/xsd`) y las pruebas usan una DNIT simulada con un certificado descartable. Antes de pasar a producción, emitir en el ambiente de prueba una factura, una nota de cada tipo y una cancelación, y revisar sobre todo lo que el sistema de la estación no usaba: las líneas exoneradas (`iAfecIVA` 2), el saldo anterior (`dSalAnt`), el redondeo (`dRedon`) y una factura al Estado (`gCompPub` y los códigos de la DNCP en cada línea).

- Viene apagado y en ambiente de prueba. Apagado, los comprobantes se numeran y esperan.
- El certificado, su contraseña y el CSC se cargan en Ajustes y se guardan en la base, cifrados con `CLAVE_SECRETOS`.
- El envío sale al emitir: de a uno, o por lote desde diez pendientes. Lo que queda sin respuesta se reintenta solo: en un servidor propio, a los 20 segundos de arrancar y cada cinco minutos (`lib/background.ts`); en AWS, cuando GitHub llama a `POST /api/tareas` una vez por hora (`.github/workflows/tareas.yml`).
- La numeración es propia de cada timbrado. Un comprobante de un timbrado viejo no se firma hasta volver a poner ese timbrado.

## Comandos

| Comando | Para qué |
|---|---|
| `corepack pnpm test` | Las pruebas. **Vacían la base de `TEST_DATABASE_URL`** y otras tres que crean al lado (`…_test_2` a `…_test_4`). No correr dos a la vez |
| `corepack pnpm typecheck` | Revisar los tipos |
| `corepack pnpm build` | Compilar para usarlo en una computadora |
| `corepack pnpm build:aws` | Lo que corre Amplify al publicar: revisa las claves, compila y pone al día la base. No hace falta correrlo a mano |
| `corepack pnpm db:generate` | Crear una migración después de cambiar `lib/db/schema.ts`. **Una ya aplicada no se edita** |
| `corepack pnpm db:migrate` | Aplicar las migraciones que falten a la base de `DATABASE_URL`. En AWS lo hace cada publicación |
| `corepack pnpm db:seed`, `corepack pnpm db:init` | Crear la junta: ver Puesta en marcha |

## Reglas del código

- Importes en guaraníes enteros, consumos en m³ enteros y porcentajes en centésimas (2 % es 200).
- `lib/domain` calcula y no toca la base. `lib/services` tiene las operaciones, cada una en una transacción. `app/actions` revisa el permiso y los datos antes de llamarlas.
- Toda operación sobre una conexión la bloquea primero (`takeAccount` o `lockConnection`), y las de contabilidad, la fila de ajustes (`lockBooks`). Así dos personas no cobran ni facturan lo mismo a la vez.
- Lo que emite o cobra lleva un `requestId`: reenviarlo no lo repite.
- Lo emitido no se edita ni se borra: se corrige con una nota o se anula. Cambiar un precio, el IVA o la tasa no toca lo que ya salió, porque cada línea guarda con qué reglas se calculó.
- Todo lo que mueve plata escribe su asiento en la misma transacción, y todo cambio, su registro de auditoría. Una acción nueva se declara en `lib/domain/audit.ts`; si no, no compila.
- Advertir no es impedir: `ConfirmError` pide confirmar y repite la operación.
- Los enlaces salen de `components/link.tsx` y no de `next/link`, que pide de antemano todo lo que se ve en pantalla: en AWS los pedidos se cuentan.
- Un reporte es un objeto en `lib/reports`, en el archivo de su tema: qué filas trae y qué columnas muestra. El menú, los filtros, la impresión y el CSV salen solos.
- `docs/superpowers` tiene los diseños, los planes y las [decisiones](docs/superpowers/decisiones.md) que se tomaron al construirlo. `docs/plantilla-v0` guarda lo que se dejó de usar de la plantilla: se puede borrar.

## Qué no hace todavía

- Devolver en efectivo un saldo a favor. Se puede anular el cobro, o dejar que se descuente de la factura siguiente.
- Leer medidores sin conexión: lo que se escribe se guarda en el momento.
- Refinanciar en cuotas, un segundo vencimiento, cierres de caja por turno (hay un arqueo simple), correo automático y cobro en bocas externas.
- Cerrar el ejercicio: ese asiento se carga a mano.
- Cancelar una nota de crédito ante la DNIT: se corrige con una de débito.
- Cargar el agua producida, los productos químicos, los análisis y el personal que pide el informe mensual a la ERSSAN (Reglamento de Calidad, art. 85): esos renglones salen en blanco.
- Guardar el contrato firmado. Se anota la fecha, y el papel se archiva aparte.
- Llevar los reclamos por facturación, con su verificación y sus plazos (arts. 71 a 74).
- Controlar los tres meses mínimos y el pago por adelantado del cargo fijo cuando un socio pide la suspensión (art. 80), ni calcular el crédito por una reconexión que tarda más de 24 horas (art. 81): eso lo lleva la junta.

## Qué confirmar antes de facturar de verdad

- **Tasa ERSSAN.** El sistema propone 2 %, el tope de la Ley 1614/2000. Falta confirmar con ERSSAN la que rige en 2026.
- **Exoneración de IVA.** La respuesta de la DNIT a una consulta vale solo para quien la hizo: conviene que cada junta tenga la suya. Su número se guarda en Ajustes.
- **Si la junta está gravada**, un contador tiene que decir si la tasa y la mora llevan IVA.
- **Interés por mora.** Viene en cero. El Reglamento de Calidad remite a la tasa activa promedio que publica el Banco Central: se carga a mano.
- **Aviso de corte.** El artículo 81 del Reglamento pide telegrama colacionado. El sistema imprime el aviso, solo o dentro de la factura, y la prueba de que llegó es la firma en el talón o en la planilla de reparto: cada junta decide si le alcanza.
- **Multa por falta de pago.** La Ley 1614/2000 (art. 84) dice que las multas a los usuarios las aplica la ERSSAN. Antes de activarla hace falta que la apruebe la asamblea, que figure en el contrato y consultarlo con la ERSSAN.
- **Contrato.** Es un texto propio, basado en el Reglamento del Usuario, el Reglamento de Calidad y el estatuto modelo de SENASA. Conviene que lo lea un abogado, comparándolo con el Estatuto de la junta. Después lo aprueba la ERSSAN (si no contesta en 30 días, queda aprobado) y hay 90 días para darle una copia a cada usuario.
- **Agua sin cargo durante un corte.** La Ley 3239/2007 reconoce el agua como derecho humano, pero no se encontró una norma que obligue a entregarla sin límite en la oficina, ni que diga que solo se cobra el transporte y el tratamiento. El contrato lo pone como compromiso de la junta.
- **Facturas al Estado.** Desde el 2/1/2026 quien le vende al Estado tiene que facturar electrónicamente (RG DNIT 41/2025).
- **Datos personales.** La Ley 7593/2025 empieza a regir a fines de noviembre de 2027 y todavía falta su reglamento.
