# Publicar en AWS Amplify

El código está en GitHub, el sistema funciona en Amplify y los datos están en Neon, que es PostgreSQL. Una vez armado, publicar un cambio es hacer `git push`.

> **Estado (27/12/2026):** este sistema todavía no se publicó en AWS. La guía sigue la documentación de Amplify Gen 3, Neon y GitHub de esa fecha.
>
> - **Probado en una computadora:** el mismo comando que corre Amplify revisó las claves, compiló, armó el paquete (62 MB) y puso al día la base. Encendido solo, el paquete abrió las pantallas principales, sacó el PDF del mes y siguió respondiendo después de congelarlo y cortarle las conexiones, que es lo que pasa en AWS cuando nadie lo usa. La base era local, creada como las de Neon.
> - **Sin probar:** Neon de verdad, la consola de Amplify, el paquete armado en Linux con Node 24 (acá fue Windows con Node 22) y si la DNIT contesta pedidos que llegan desde AWS. Esto último decide si conviene seguir: es el paso 5.

## ¿AWS o una computadora en la junta?

| | Computadora en la junta | AWS |
|---|---|---|
| Se corta internet | Se sigue leyendo, facturando y cobrando; la DNIT recibe todo cuando vuelve | No se puede trabajar |
| Cargar lecturas desde la calle | Hay que preparar un acceso seguro | Se entra con el celular |
| Imprimir las facturas del mes | Salen todas en un archivo | Salen en archivos de 100, porque AWS corta a los 60 segundos |
| Se rompe el equipo | Hay que reponerlo y restaurar la copia | No depende de un equipo propio |
| Copias de seguridad | Hay que programarlas ([cómo](../README.md#copias-de-seguridad)) | Neon permite volver atrás unas horas o días; las demás [hay que sacarlas](#copias-de-seguridad) |
| Costo | El equipo y la luz | Gratis para probar; para trabajar, unos USD 25 por mes ([detalle](#costos)) |

El sistema y la base son los mismos en los dos casos. Se puede empezar en uno y pasar al otro con una [copia](#copias-de-seguridad), sin perder nada.

## Qué hace falta

- Una cuenta en AWS, una en [Neon](https://console.neon.tech) y la de GitHub donde está el proyecto. Para probar alcanzan los planes gratuitos.
- El proyecto en la computadora, con `corepack pnpm install` hecho.
- De la junta: los datos del timbrado, el certificado `.p12` con su contraseña y el CSC. El CSC de prueba y el de producción son distintos.

Los comandos son para PowerShell, desde la carpeta del proyecto.

## 1. El código en GitHub

Amplify publica lo que está en la rama `main` de GitHub.

Si el repositorio es público, cualquiera puede leer el código. No lleva claves ni datos de la junta, pero conviene hacerlo privado: en GitHub, **Settings** → al final, **Danger Zone** → **Change visibility**.

## 2. La base en Neon

1. En la [consola de Neon](https://console.neon.tech), **New Project**:
   - **Region:** AWS US East (N. Virginia). Después no se puede cambiar, y tiene que ser la misma de Amplify para que cada pantalla no tarde.
   - **Postgres version:** 19, la que se usó en las pruebas. Está dentro de **Services**, al abrir **Postgres database**.
2. **Connect** → con **Connection pooling** prendido, copiar la dirección que empieza con `postgresql://`. Lleva la contraseña adentro: no mandarla por chat ni por correo.
3. Crear la junta desde la computadora. El primer comando pide esa dirección:

```powershell
$env:DATABASE_URL = Read-Host "Dirección de Neon"
corepack pnpm db:init
Remove-Item Env:DATABASE_URL
```

`db:init` arma las tablas, pregunta los datos de la junta y muestra **una sola vez** la contraseña provisoria de quien la administra.

## 3. Las claves

| Nombre | Para qué | De dónde sale |
|---|---|---|
| `DATABASE_URL` | Entrar a la base | La dirección del paso 2 |
| `CLAVE_SECRETOS` | Cifra el certificado, su contraseña y el CSC, que se guardan en la base | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `TAREAS_CLAVE` | La presenta GitHub para correr las tareas automáticas | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |

Guardar las tres en un administrador de contraseñas. Si se pierde `CLAVE_SECRETOS` no se pierde ningún dato, pero hay que volver a cargar el certificado y el CSC.

## 4. La aplicación en Amplify

1. Entrar a la [consola de Amplify](https://us-east-1.console.aws.amazon.com/amplifygen3/home) y ver que arriba a la derecha diga **N. Virginia**.
2. **Deploy from GitHub** → **Install Amplify on your GitHub account** → **Only select repositories**, y elegir este.
3. Elegir el repositorio y completar **Branch** `main`, **App name** `junta-saneamiento` (el mismo que está en `amplify.jsonc`) y **Root directory** `./`. Lo demás queda como está, sin cargar variables. **Create and Deploy**.
4. **Esta primera publicación falla a propósito** con «Falta DATABASE_URL y CLAVE_SECRETOS». Las claves van en el paso siguiente porque ese formulario no aclara a qué ambientes se las da.
5. **Environment variables** → **Add** → **Manual**. Cargar las tres del paso 3, una por una: **Key**, **Value** sin comillas, marcar **Secret** y dejar elegido **solo `production`**. Después, **Save**.
6. En el mensaje que aparece, **Redeploy** y elegir `production`. Si no aparece: **Deployments** → **New deployment** → **Deploy**. Tarda entre 5 y 10 minutos.
7. Abrir la dirección `https://….amplify.app`, entrar con el usuario del paso 2, cambiar la contraseña en Mi cuenta y seguir los «Primeros pasos» del Resumen.

## 5. Comprobar que la DNIT contesta

No sabemos si la DNIT atiende pedidos que llegan desde AWS. **Si no los atiende, AWS no sirve para facturar**, y conviene saberlo antes de cargar nada más.

1. En Ajustes → Facturación electrónica, cargar el timbrado, el certificado y el CSC de prueba. Dejar «Ambiente» en Prueba.
2. En Socios → «Nuevo socio», elegir el documento RUC, escribir uno y tocar «Traer el nombre de la DNIT». Si aparece el nombre, contesta. Si no, mirar su [semáforo](https://semaforo-sifen.dnit.gov.py/semaforo/) y probar lo mismo desde una computadora: tiene que pasar igual en los dos lados.
3. Si ese punto de expedición ya emitió comprobantes de prueba, poner el número siguiente en «Numeración»: la DNIT rechaza un número repetido.
4. Marcar «Enviar los comprobantes a la DNIT», emitir una factura y ver que quede **Aprobado** en Comprobantes SIFEN.

## 6. Tareas automáticas

Lo que se emite sale a la DNIT en el momento. Lo que quedó sin respuesta necesita otro intento, y en AWS no hay un programa siempre prendido que lo haga. Lo pide GitHub una vez por hora, de 7 a 18, de lunes a sábado: alcanza, porque la DNIT da 72 horas.

En el repositorio, **Settings** → **Secrets and variables** → **Actions**:

1. Pestaña **Secrets** → **New repository secret**: nombre `TAREAS_CLAVE` y el mismo valor que en Amplify.
2. Pestaña **Variables** → **New repository variable**: nombre `DIRECCION` y la dirección del sistema, `https://….amplify.app`.
3. Para probarlo, en **Actions** → **Tareas automáticas** → **Run workflow**. Tiene que quedar en verde.

En un repositorio público, GitHub apaga las tareas programadas si pasan 60 días sin cambios.

## 7. Para trabajar de verdad

1. **Pasar Amplify al plan Pro:** **Amplify plan** → **Manage plan** → **Upgrade to Pro**. El gratuito incluye 5 horas de procesador por mes, entre publicar y funcionar, y **al terminarse el sistema se apaga hasta el mes siguiente**. Con Pro son 100 y se puede habilitar el cobro por lo que se pase, que viene apagado. Cuánto va gastado se ve en [Usage](https://console.aws.amazon.com/amplifygen3/plan/usage).
2. **Pasar Neon al plan Launch** y subir a 7 días lo que se puede volver atrás: **Settings** → **Postgres** → **History window**.
3. **Empezar con una base limpia** si en la de prueba se cargaron cosas: otro proyecto en Neon, `db:init`, y en Amplify borrar `DATABASE_URL` y agregarla de nuevo, porque una clave guardada no se puede editar. Después, **Redeploy**.
4. En Ajustes → Facturación electrónica, cargar el CSC de producción y pasar «Ambiente» a Producción. Si el punto de expedición ya se usó con otro sistema, poner el número siguiente en «Numeración».
5. Para una dirección propia, **Domains** → **Add custom domain**. El certificado HTTPS lo pone AWS. Después, cambiar `DIRECCION` en GitHub.

## Publicar cambios

```powershell
git add -A
git commit -m "Qué cambió"
git push
```

Amplify compila, pone al día la base y publica. Se sigue en **Deployments**.

- Hacerlo cuando nadie esté emitiendo, y antes correr `corepack pnpm test` y `corepack pnpm typecheck`.
- La base se cambia recién cuando todo compiló. Si algo falla, esa versión no se publica.
- Las migraciones se crean con `corepack pnpm db:generate`. **Una ya publicada no se edita nunca:** se agrega otra.
- **Volver a la versión anterior:** **Deployments** → la que está activa → **Actions** → **Rollback**. No deshace los cambios de la base.
- **Otras ramas:** Amplify intenta una vista previa de cada una y se detiene por falta de claves, a propósito: así, probar una rama no cambia la base de verdad. Para que funcionen, cargar en `preview` la dirección de **otra** base. Para que ni lo intente, poner `[skip ci]` en el mensaje del commit.
- Cada publicación gasta horas del plan.

## Copias de seguridad

Neon permite volver a cualquier momento de las últimas 6 horas con el plan gratuito, y de hasta 7 días con Launch: **Postgres database** → **Backup & Restore**. Pisa la base en uso, y deja la que estaba guardada como una rama aparte.

Es poco para una contabilidad. Al menos una vez por mes, sacar además una copia propia y guardarla donde entre solo la administración: tiene los datos personales de los socios. Hace falta PostgreSQL 19 en la computadora:

```powershell
$env:Path += ";C:\Program Files\PostgreSQL\19\bin"
New-Item -ItemType Directory -Force C:\respaldos | Out-Null
$direccion = Read-Host "Dirección de Neon, con Connection pooling apagado"
pg_dump -Fc -d $direccion -f "C:\respaldos\junta-$(Get-Date -Format yyyy-MM-dd).dump"
```

Para restaurarla, siempre en un proyecto nuevo de Neon:

```powershell
$direccion = Read-Host "Dirección de la base nueva, con Connection pooling apagado"
pg_restore --no-owner -d $direccion C:\respaldos\junta-2027-01-15.dump
```

Después, cambiar `DATABASE_URL` en Amplify como en el paso 7. Lo que se emitió después de esa copia ya lo tiene la DNIT: antes de volver a facturar, poner el número siguiente en Ajustes → Facturación electrónica → Numeración. Practicarlo una vez antes de necesitarlo.

**Para pasar de una computadora a AWS, o al revés,** es lo mismo: copia de un lado, restaurar en el otro y usar la misma `CLAVE_SECRETOS`.

## Costos

Precios publicados en diciembre de 2026:

| | Para probar | Para trabajar |
|---|---|---|
| Amplify | Basic, gratis | Pro, USD 20 por mes **por cuenta de AWS**, hasta 50 aplicaciones |
| Neon | Free, gratis | Launch, sin mínimo: unos USD 5 por mes **por junta** |
| GitHub | Gratis | Gratis |

- **Neon** cobra USD 0,106 por hora de cómputo y USD 0,35 por GB guardado. La base se duerme a los cinco minutos sin uso, y dormida no gasta. Con 8 horas de oficina durante 22 días, más las tareas automáticas, son unas 48 horas de cómputo por mes. El plan gratuito incluye 100 y 1 GB: alcanza para una junta, pero si se terminan las horas la base se detiene hasta el mes siguiente.
- **Amplify** cobra lo que pase de lo incluido en Pro a USD 0,12 por hora de procesador, solo si se habilita. Cuánto gasta una junta no lo sabemos hasta usarlo: mirarlo el primer mes.
- **Repositorio privado:** el plan gratuito de GitHub incluye unos 2.000 minutos por mes para las tareas; estas usan unos 300.

Aparte va el dominio, si se quiere uno.

## Otra junta

Cada junta es un repositorio, un proyecto de Neon y una aplicación de Amplify. Crear en GitHub un repositorio privado y vacío, y después:

```powershell
git clone https://github.com/USUARIO/ESTE-REPOSITORIO.git ..\junta-nueva
cd ..\junta-nueva
git remote rename origin original
git remote add origin https://github.com/USUARIO/junta-nueva.git
```

Cambiar `name` en `amplify.jsonc` por el de la aplicación nueva, con minúsculas, números y guiones (por ejemplo, `agua-san-roque`), y subirlo:

```powershell
git commit -am "Nombre de la junta"
git push -u origin main
corepack pnpm install
```

Seguir desde el paso 2, con **otras claves**. Para llevarle una versión nueva del sistema:

```powershell
git pull --no-rebase original main
git push
```

## Si algo falla

- **Dónde mirar:** lo que pasó al publicar está en **Deployments** → esa publicación. Lo que pasa mientras funciona, en **Logs** → `production` → **Runtime**.
- **El repositorio no aparece al crear la aplicación:** en GitHub, **Settings** de la cuenta → **Applications** → **Configure**, y sumarlo a los que ve Amplify.
- **«Falta DATABASE_URL…» en `production`:** la clave no se guardó, o quedó en otro ambiente.
- **«DATABASE_URL tiene que ser solo la dirección»:** se copió con comillas o con `psql` adelante.
- **«No se pudo entrar a la base…»:** la contraseña cambió o la dirección se cortó al pegarla. Copiarla de nuevo desde **Connect**.
- **Compila y falla con «Routing rules contain…»:** es [un error del adaptador 1.1.1](https://github.com/aws-amplifygen3/amplifygen3/issues/229). Por eso `scripts/aws.ts` fija la 1.1.0.
- **«Cannot find module pg» o «pdfkit» al funcionar:** revisar que `pnpm-workspace.yaml` siga con `nodeLinker: hoisted`.
- **La primera pantalla después de un rato tarda más:** la base estaba dormida. Es normal.
- **Una nota o una factura suelta queda en «Pendiente»:** la documentación no dice si AWS siempre termina el trabajo que sigue después de responder, que es cuando salen. Si queda a medias, sale con la tarea programada o con «Enviar ahora». Las facturas del mes no dependen de eso: la pantalla espera el envío.

## De dónde sale cada dato

Consultado en diciembre de 2026.

- **Amplify:** [crear la aplicación](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-your-app-app.md), [variables](https://docs.aws.amazon.com/amplify/latest/userguide/setting-env-vars.md), [publicar con cada `push`](https://docs.aws.amazon.com/amplify/latest/userguide/continuous-deployment.md), [vistas previas](https://docs.aws.amazon.com/amplify/latest/userguide/pr-previews.md), [volver atrás](https://docs.aws.amazon.com/amplify/latest/userguide/instant-rollback.md), [dominios](https://docs.aws.amazon.com/amplify/latest/userguide/custom-domains.md), [límites](https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.md) y [precios](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.md).
- **Neon:** [proyectos](https://neon.com/docs/manage/projects), [conexión](https://neon.com/docs/connect/connection-pooling), [volver atrás](https://neon.com/docs/introduction/branch-restore), [copias con pg_dump](https://neon.com/docs/manage/backup-pg-dump) y [planes](https://neon.com/docs/introduction/plans).
- **GitHub:** [visibilidad](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility), [claves](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions) y [tareas programadas](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#schedule).
