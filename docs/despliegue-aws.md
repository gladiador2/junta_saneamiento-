# Publicar en AWS Amplify

> **Estado (27/12/2026):** este sistema nunca se publicó en AWS. La guía sigue la documentación de Amplify Gen 3, la versión que AWS sacó el 30/11/2026.
>
> - **Probado en una computadora:** compila, funciona como servidor de producción y las migraciones de `migrations/` dejan la base igual que las de siempre. El adaptador oficial (1.1.0) arma el paquete, de 67 MB. Encendido solo, siguiendo las rutas de su manifiesto y con una base local, abrió todas las pantallas principales, sacó el PDF del mes y guardó un arqueo.
> - **Sin probar:** el paquete armado en Linux y corriendo en AWS (acá fue Windows con Node 22; AWS usa Node 24), la base de Amplify (es PostgreSQL 17; acá se usó la 19) y si la DNIT contesta pedidos que llegan desde AWS. El acceso a la base es el mismo del sistema de la estación de servicio, que se probó en el emulador de Amplify y tampoco se publicó.
>
> Por eso todo se hace primero en el ambiente `preview`, y el paso 5 decide si conviene seguir.

## ¿AWS o una computadora en la junta?

| | Computadora en la junta | AWS |
|---|---|---|
| Se corta internet | Se sigue leyendo, facturando y cobrando; la DNIT recibe todo cuando vuelve | No se puede trabajar |
| Cargar lecturas desde la calle | Hay que preparar un acceso seguro | Se entra con el celular |
| Imprimir las facturas del mes | Salen todas en un archivo | Salen en archivos de 100, porque AWS corta a los 60 segundos |
| Se rompe el equipo | Hay que reponerlo y restaurar la copia | No depende de un equipo propio |
| Copias de seguridad | Hay que programarlas ([cómo](../README.md#copias-de-seguridad)) | Las hace AWS |
| Costo | El equipo y la luz | Desde USD 20 por mes ([detalle](#costos)) |

El sistema es el mismo en los dos casos, pero conviene decidirlo antes de empezar. Después solo se puede llevar el padrón: cada conexión con lo que debe, su saldo a favor y su última lectura (Socios → «CSV» y, en el nuevo, «Importar»). Las facturas y los cobros quedan en el anterior.

## Qué hace falta

- Una cuenta de AWS. Para probar alcanza el plan gratuito de Amplify, Basic: 100 horas de base por mes, y la pausa si pasa una semana sin uso. Para trabajar hace falta **Pro** o **Pro Plus**.
- En la computadora: Node.js 22 o posterior, `corepack enable` y la [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html). Tiene que responder `aws amplifygen3 help`.
- La sesión iniciada con `aws login`: abre el navegador, pregunta la región y dura hasta 12 horas.
- De la junta: los datos del timbrado, el certificado `.p12` con su contraseña y el CSC. El CSC de prueba y el de producción son distintos.
- Una región. Amplify no está en São Paulo; la guía usa N. Virginia (`us-east-1`).

Los comandos son para PowerShell, desde la carpeta del proyecto.

## 1. Una carpeta por junta

Cada junta es una aplicación aparte, con su base y su dirección. El nombre está en `amplify.jsonc` y no se puede repetir en la cuenta de AWS. Para sumar otra junta, copiar el proyecto sin las claves ni lo propio de esta computadora:

```powershell
robocopy . ..\junta-nueva /E /XD node_modules .next .amplify .secrets /XF .env.local amplify.local.json
```

En la carpeta nueva, cambiar `name`: hasta 40 letras minúsculas, números, puntos y guiones. Por ejemplo, `agua-san-roque`.

## 2. Publicar una prueba

```powershell
aws amplifygen3 deploy --region us-east-1 --logs
```

- Crea la aplicación y la base, aplica las migraciones, compila en AWS y publica en `preview`. Al terminar muestra la dirección.
- Sube la carpeta sin lo que ignora Git: `.env.local` no viaja.
- La primera vez tiene que ser así: publicar con `git push` no crea la base.

## 3. Las dos claves

| Nombre | Para qué | Cómo inventarla |
|---|---|---|
| `CLAVE_SECRETOS` | Cifra el certificado, su contraseña y el CSC, que se guardan en la base | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `TAREAS_CLAVE` | Es lo que presenta EventBridge para correr las tareas automáticas | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |

```powershell
aws amplifygen3 var set CLAVE_SECRETOS --secret --env preview
aws amplifygen3 var set TAREAS_CLAVE --secret --env preview
aws amplifygen3 deploy --logs
```

Los dos primeros piden el valor sin mostrarlo, y rige desde la publicación siguiente. AWS no lo vuelve a mostrar: guardar las dos en un administrador de contraseñas. Si se pierde `CLAVE_SECRETOS` no se pierde ningún dato, pero hay que volver a cargar el certificado y el CSC.

## 4. Crear la junta

La base empieza vacía. `db:init` pregunta los datos de la junta y da el usuario que la administra, con una contraseña provisoria:

```powershell
corepack pnpm install
$env:DATABASE_URL = aws amplifygen3 db token --env preview --output text --query uri
corepack pnpm db:init
Remove-Item Env:DATABASE_URL
```

El permiso dura hasta una hora. **No usar `db:migrate` ni `db:seed` contra esta base:** las migraciones las aplica Amplify, y los datos de ejemplo son para una base local.

Después, en la dirección que mostró el paso 2, cambiar la contraseña en Mi cuenta y seguir los «Primeros pasos» del Resumen.

## 5. Comprobar que la DNIT contesta

No sabemos si la DNIT atiende pedidos que llegan desde AWS. **Si no los atiende, AWS no sirve para facturar**, y conviene saberlo antes de cargar nada más.

1. En Ajustes → Facturación electrónica, cargar el timbrado, el certificado y el CSC de prueba. Dejar «Ambiente» en Prueba.
2. En Socios → «Nuevo socio», elegir el documento RUC, escribir uno y tocar «Traer el nombre de la DNIT». Si aparece el nombre, contesta. Si no, mirar su [semáforo](https://semaforo-sifen.dnit.gov.py/semaforo/) y probar lo mismo desde una computadora: tiene que pasar igual en los dos lados.
3. Si ese punto de expedición ya emitió comprobantes de prueba, poner el número siguiente en «Numeración»: la DNIT rechaza un número repetido.
4. Marcar «Enviar los comprobantes a la DNIT», emitir una factura y ver que quede **Aprobado** en Comprobantes SIFEN.

## 6. Tareas automáticas

Lo que se emite sale a la DNIT en el momento. Lo que quedó sin respuesta necesita otro intento, y en AWS no hay un programa siempre prendido que lo haga: lo pide EventBridge. La DNIT da 72 horas, así que alcanza con una vez por hora en horario de oficina.

En la consola de EventBridge:

1. **Conexión**, de tipo clave de API: nombre `Authorization` y valor `Bearer ` seguido de la `TAREAS_CLAVE`.
2. **Destino de API** con esa conexión: método `POST` y dirección `https://DIRECCIÓN/api/tareas`.
3. **Regla programada** `cron(0 10-21 ? * MON-SAT *)` hacia ese destino, con **0 reintentos**. La hora va en UTC: son las 7 a 18 de Paraguay, de lunes a sábado.

EventBridge espera la respuesta cinco segundos; si el envío tarda más, lo da por fallado aunque termine bien. Por eso no conviene que reintente.

En `preview` no hace falta: alcanza con el botón «Enviar ahora» de Comprobantes SIFEN.

## 7. Producción

1. En la consola, pasar Amplify al plan **Pro** o **Pro Plus**. Con el gratuito la publicación falla, porque `amplify.jsonc` pide guardar una semana de copias.
2. Encender el cobro por excedentes. **Sin eso, al terminarse las horas incluidas la base se pausa y el sistema deja de funcionar** hasta que alguien corra `aws amplifygen3 backend resume`.
3. Publicar: `aws amplifygen3 deploy --env production --logs`
4. Repetir los pasos 3, 4 y 6 con `--env production` y **otras claves**. Es otra base y otra dirección: lo que se cargó en `preview` no pasa.
5. En Ajustes → Facturación electrónica, cargar el CSC de producción y pasar «Ambiente» a Producción. Si el punto de expedición ya se usó con otro sistema, poner el número siguiente en «Numeración».
6. Para una dirección propia, `aws amplifygen3 domain add agua.ejemplo.com.py --env production`. El certificado HTTPS lo pone AWS.

## Publicar cambios

```powershell
aws amplifygen3 deploy --env production --logs
```

- Una vez por cada carpeta, y antes en `preview`. Hacerlo cuando nadie esté emitiendo.
- Primero se aplican las migraciones: si una falla, sigue andando la versión anterior.
- Las migraciones se crean con `corepack pnpm db:generate`, que agrega también la copia de `migrations/`. **Una ya publicada no se edita nunca:** Amplify la reconoce por su contenido y rechaza la publicación.

## Copias de seguridad

En producción AWS guarda la última semana, y se puede volver a cualquier momento de ella:

```powershell
aws amplifygen3 backend restore-window
aws amplifygen3 backend restore --restore-to-time 2027-01-15T15:00:00Z
```

La hora va en UTC, tres más que en Paraguay. Lo restaurado queda en una base aparte, como una rama `production-…`: la que está en uso no se toca. Practicarlo una vez antes de necesitarlo.

Una semana es poco para una contabilidad. Una vez por mes, guardar además una copia propia fuera de la carpeta del proyecto, donde entre solo la administración: tiene los datos personales de los socios. Con PostgreSQL 17 o posterior en la computadora:

```powershell
New-Item -ItemType Directory -Force C:\respaldos
node -e "require('fs').writeFileSync('C:/respaldos/raices.pem', require('tls').rootCertificates.join('\n'))"
$env:SSL_CERT_FILE = "C:\respaldos\raices.pem"
aws amplifygen3 db dump --env production --pg-dump "C:\Program Files\PostgreSQL\19\bin\pg_dump.exe" --output-file C:\respaldos\junta-2027-01.sql
```

La segunda y la tercera línea le dan a PostgreSQL los certificados con los que comprueba que habla con AWS: en Windows no los encuentra solo.

## Costos

Precios publicados en diciembre de 2026, **por cuenta de AWS y no por junta**: Pro, USD 20 por mes con 300 horas de base y hasta 10 juntas; Pro Plus, USD 45 con 600 horas y hasta 20. Cada hora de más cuesta USD 0,10. La base se duerme a los cinco minutos sin uso, y dormida no gasta.

Con 8 horas de oficina durante 22 días, más las tareas automáticas, cada junta usa como máximo unas 190 horas por mes:

| Juntas en la cuenta | Horas por mes | Pro | Pro Plus |
|---|---|---|---|
| 1 | 190 | USD 20 | USD 45 |
| 3 | 570 | USD 47 | USD 45 |
| 10 | 1.900 | USD 180 | USD 175 |
| 20 | 3.800 | No las admite | USD 365 |

Aparte van el dominio y los registros.

El cupo de pedidos no preocupa. El sistema hace uno por pantalla y uno por cada cosa que se guarda, más unos 20 la primera vez que se abre en un equipo; con la pantalla quieta no hace ninguno. Una junta de 500 socios rondaría los 10.000 por mes, y Pro incluye un millón para toda la cuenta. Si se pasan los tres millones, AWS apaga los sitios hasta el mes siguiente o hasta subir de plan.

## Si algo falla

- **Al empaquetar en Windows aparece «EPERM… symlink»:** falta `nodeLinker: hoisted`, que `amplify.jsonc` agrega al instalar en AWS. Acá solo hace falta para probar el empaquetado en una copia del proyecto.
- **«Cannot find module pg» o «pdfkit» al funcionar:** es lo mismo; revisar que la línea `install` de `amplify.jsonc` siga como estaba.
- **Registro del sistema:** `aws amplifygen3 logs get --env production --follow`
- **Registro de una publicación:** el mismo comando con `--log-type deployment`
- **Compila y falla con «Routing rules contain…»:** es [un error del adaptador 1.1.1](https://github.com/aws-amplifygen3/amplifygen3/issues/229). Por eso `amplify.jsonc` fija la 1.1.0. Una posterior, probarla antes en `preview`.
- **¿Se pueden leer las tablas desde afuera?** Amplify publica por su cuenta una API sobre la base. Las tablas nacen cerradas y el sistema no la usa. Para comprobar que sigan así: `aws amplifygen3 db lint --env production --level error`. En una migración nunca hay que darles permisos (`grant`) a `anon` ni a `authenticated`.
- **Una nota o una factura suelta queda en «Pendiente»:** la documentación no dice si AWS siempre termina el trabajo que sigue después de responder, que es cuando salen. Si queda a medias, sale con la tarea programada o con «Enviar ahora». Las facturas del mes no dependen de eso: la pantalla espera el envío.

## De dónde sale cada dato

Guía de AWS, consultada en diciembre de 2026: [versiones de Next.js](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-supported-features.html), [límites](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.md), [`amplify.jsonc`](https://docs.aws.amazon.com/amplify/latest/userguide/yml-specification-syntax.html), [claves](https://docs.aws.amazon.com/amplify/latest/userguide/environment-secrets.md), [base de datos](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.md), [permisos de las tablas](https://docs.aws.amazon.com/amplify/latest/userguide/backend-rls.md), [migraciones y publicación](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.md), [copias](https://docs.aws.amazon.com/amplify/latest/userguide/backend-backups.md), [dominios](https://docs.aws.amazon.com/amplify/latest/userguide/custom-domains.md), [precios](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.md) y [destinos de EventBridge](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-api-destinations.html).
