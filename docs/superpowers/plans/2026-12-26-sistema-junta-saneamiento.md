# Sistema para juntas de saneamiento: plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** convertir la plantilla en un sistema real para una junta: padrón, lecturas, facturación electrónica, cobros, cortes y contabilidad.

**Architecture:** reglas puras en `lib/domain`, operaciones con base en `lib/services` (una transacción por operación, con la conexión bloqueada), acciones de servidor finas en `app/actions`, y páginas de servidor que conservan las clases y la estructura de la plantilla. SIFEN se porta de `../estacion-de-servicio-pos-y-sifen`.

**Tech Stack:** Next.js 16.4.6, React 19, Tailwind 4, PostgreSQL + Drizzle (`pg`), zod 4, vitest 5, `facturacionelectronicapy-xmlgen`, `xml-crypto`, `node-forge`, `pdfkit`, `qrcode`, `jszip`, `xmllint-wasm`.

**Spec:** [docs/superpowers/specs/2026-12-26-sistema-junta-saneamiento-design.md](../specs/2026-12-26-sistema-junta-saneamiento-design.md)

## Global Constraints

- Guaraníes y m³ enteros. Porcentajes en centésimas: 2 % = 200, 18 % = 1800.
- Fechas `AAAA-MM-DD` y períodos `AAAA-MM` como texto, en hora de Paraguay (UTC−3 fijo).
- Identificadores en inglés; pantallas, mensajes, comentarios y pruebas en español con voseo.
- `pnpm` 12.3.4 por `corepack pnpm`. Leer `node_modules/next/dist/docs/` antes de usar una API de Next.
- La contraseña de la base va solo en `.env.local`. Bases nuevas: `junta_saneamiento` y `junta_saneamiento_test`, `_test_2`… No tocar otras.
- Nada sale hacia la DNIT: el envío viene apagado y las pruebas usan una DNIT simulada.
- PostgreSQL 17 en Amplify: nada exclusivo de versiones posteriores.
- La carpeta no es un repositorio git y nadie pidió crear uno: los pasos de commit se reemplazan por correr tipos y pruebas.
- Se conservan las clases CSS, la disposición y los colores de la plantilla; ningún texto por debajo de 11 px.

## Review Focus

1. **Dos personas emiten el mismo período a la vez, o un doble clic**: una sola factura por conexión. → Tarea 5.
2. **Lectura menor que la anterior, o con un dígito de más**: la primera se rechaza explicando qué hacer; la segunda pide confirmar. → Tarea 4.
3. **Un socio sin precio vigente o sin lectura en medio del lote**: ese queda afuera con su motivo y los demás se emiten. → Tarea 5.
4. **Planilla guardada desde Excel** (punto y coma, acentos en Windows-1252, números con punto): se lee bien, o dice qué fila está mal sin cargar nada. → Tarea 12.
5. **Nombres con `&`, `<` o ñ, y socios sin cédula ni RUC**: el XML sigue siendo válido. → Tarea 7.

---

### Tarea 1: Base del proyecto

**Files:** `package.json`, `next.config.mjs`, `drizzle.config.ts`, `vitest.config.mts`, `.env.example`, `.env.local`, `.gitattributes`, `lib/db/{index,schema,amplify,page,search}.ts`, `lib/{auth,run-action,errors,password,request-id,validation,search-params,bearer,csv-response}.ts`, `tests/{databases,setup,helpers}.ts`, `tests/database.test.ts`.

**Interfaces (produce):**
- `getDb(): Db`, `type Tx`, `onAmplify()`, `connectionConfig()`.
- `ask(roles, query)`, `run(roles, operation)` → `Result<T>`; `AppError`, `ConfirmError`, `SessionError`, `confirmAll(warnings, confirmed)`.
- `requirePage(roles)`, `requireAction(roles)`, `getUser()` → `CurrentUser = { id, name, role }`.
- Tablas: `settings, users, sessions, auditLog, zones, categories, plans, planRates, fees, customers, connections, connectionServices, meterChanges, readings, periods, charges, serviceEvents, cutoffNotices, documents, documentLines, documentCounters, documentEvents, voidedRanges, receivables, payments, allocations, erssanDeposits, accounts, journalEntries, journalLines, counters`.

- [x] Instalar dependencias con las versiones de la estación; quitar `@vercel/analytics` e `ignoreBuildErrors`.
- [x] Portar la infraestructura cambiando la cookie a `junta_session`, los roles y sin `stationId`.
- [x] Escribir el esquema con estas garantías en la base: `settings.id = 1`; `documents` única por (tipo, timbrado, establecimiento, punto, número) y por (conexión, período) cuando es mensual y no está cancelada ni inutilizada; `readings` única por (conexión, período); `receivables.paid` entre 0 y `total`; `journal_lines` con débito o crédito, no los dos.
- [x] `pnpm db:generate` y `tests/database.test.ts` (conexión, variables de Amplify, migraciones iguales en las dos carpetas).
- [x] Verificar: `pnpm typecheck` y `pnpm test tests/database.test.ts`.

### Tarea 2: Reglas de dinero (`lib/domain`)

**Interfaces (produce):**
- `periods.ts`: `periodName("2026-12") → "Diciembre 2026"`, `shiftPeriod(period, n)`, `periodsBetween(a, b)`.
- `billing.ts`: `serviceLines({ metered, m3, rate, minimum }): ServiceLine[]`, `serviceTotal(...)`, `priceLines(drafts, rules): Line[]` (agrega la línea de la tasa), `summarize(lines): { total, vat, taxed, exonerated, exempt, erssanBase, erssan }`.
- `late.ts`: `lateInterest({ owed, dueOn, from, to, annualRate, graceDays }): number`.
- `receivable.ts`: `paidParts({ total, erssan, vat }, paid): { erssan, vat }`, `coverOldest(debts, amount): { parts, rest }`.
- `estimates.ts`: `spread(total, periods): number[]`, `averageM3(values)`, `isUnusual(m3, average)`.
- `accounting.ts`: `defaultAccounts`, `invoiceEntry(lines)`, `reverse(entry)`, `isBalanced(entry)`.

- [x] Pruebas primero, con los valores del diseño:
  - 19 m³ con plan 30.000/15 m³/2.500 y mora 453 → tasa 809 y total 41.262 (exonerada).
  - Piso de 5 m³ por 18.000: 0 y 5 m³ → 18.000; 6 y 15 m³ → 30.000; 16 m³ → 32.500.
  - Sumado: 0 m³ → 18.000 + 30.000, también sin medidor.
  - Gravada con precios sin IVA: 30.000 → 33.000 con IVA 3.000, y la tasa se calcula sobre 30.000.
  - `lateInterest` de 30.600 a 18 % por 30 días → 453; dentro de la gracia → 0.
  - `paidParts({ total: 41262, erssan: 809, vat: 0 }, 500)` → tasa 500; con 1.000 → tasa 809.
  - `spread(41, 2)` → `[20, 21]`.
  - Todo asiento generado cierra: débitos = créditos.
- [x] Implementar hasta que pasen.

### Tarea 3: Ajustes, accesos, auditoría y catálogo

**Files:** `lib/services/{accounts,audit,settings,vault,catalog}.ts`, `lib/domain/{labels,audit}.ts`.

**Interfaces (produce):** `getSettings(db?)` (sin logo ni secretos), `getLogo()`, `updateBoard`, `updateRules`, `updateFiscal`, `setLogo(user, dataUrl | null)`, `saveSifenAccess`, `sifenConfig()`; `seal(text)`/`unseal(text)` con `CLAVE_SECRETOS`; `listPlans(period)`, `savePlan`, `savePlanRate`, `listFees`, `saveFee`, `saveZone`, `saveCategory`, `rateFor(planId, period)`.

- [x] Pruebas: cifrar y descifrar, y con otra clave falla sin mostrar el contenido; el logo acepta PNG o JPEG hasta 400 KB y rechaza otra cosa; un precio nuevo desde enero no cambia el de diciembre; en modo piso el mínimo no supera al plan; la tasa no pasa de 2 % sin confirmar; vencimiento de menos de 10 días pide confirmar; cada cambio queda en auditoría y se lee en palabras.
- [x] Implementar.

### Tarea 4: Socios, conexiones, medidores y lecturas

**Files:** `lib/services/{customers,meters,readings}.ts`.

**Interfaces (produce):** `createConnection(user, input): Promise<number>`, `updateCustomer`, `updateConnection`, `changePlan`, `changeMeter`, `setConnectionStatus`, `listConnections(filter)`, `getConnection(id)`, `openPeriod`, `currentPeriod()`, `listReadings(period, filter)`, `saveReading(user, { connectionId, current, confirmed })`, `estimateReading(user, { connectionId, reason, confirmed })`, `removeReading`.

- [x] Pruebas: número de cuenta correlativo; documento mal escrito se rechaza; lectura menor a la anterior se rechaza y sugiere «cambio de medidor»; +60 % del promedio pide confirmar; cambio de medidor suma lo que marcó el viejo; estimar usa los últimos 4 reales y avisa al tercero; no se toca una lectura ya facturada; no se abre un período con facturas pendientes sin confirmar.
- [x] Implementar.

### Tarea 5: Emisión

**Files:** `lib/services/{ledger,receivables,documents,billing}.ts`.

**Interfaces (produce):** `issueDocument(tx, input)`, `post(tx, entry)`, `applyFavor(tx, connectionId, at)`, `favorOf`, `previewBills({ period, zoneId? })`, `issueBills(user, { period, connectionIds, dueOn, issuedAt? }): { issued, skipped: { connectionId, reason }[] }`, `issueSeparate(user, input)`.

- [x] Pruebas:
  - El ejemplo del diseño completo: 41.262 de factura, 30.600 de saldo anterior, 71.862 a pagar, y la tasa e IVA de la segunda factura no incluyen los 30.600.
  - Tres meses sin pagar: la suma de tasas facturadas es 2 % del servicio más la mora, nunca sobre saldos.
  - Exonerada: IVA 0 y líneas `exonerado`. Gravada: IVA = suma de total ÷ 11 por línea. Cambiar el régimen no cambia lo emitido.
  - Emitir dos veces en paralelo deja una factura por conexión.
  - Sin precio vigente o sin lectura: esa conexión queda afuera con motivo; el resto sale.
  - Cortada: cobra lo que diga el ajuste. Suspendida: no se factura.
  - Medidor nuevo: dos períodos con lo menor.
  - Estimado y después leído: diferencia a cobrar en la factura, o nota de crédito si es a devolver.
  - Una multa nunca entra en la mensual.
- [x] Implementar; cada emisión deja su asiento y la suma de débitos es igual a la de créditos.

### Tarea 6: Cobros, notas, cortes y ERSSAN

**Files:** `lib/services/{payments,notes,cutoffs,erssan,reports}.ts`.

**Interfaces (produce):** `registerPayment(user, { requestId, connectionId, amount, method, reference, paidAt? }): Promise<number>`, `voidPayment`, `getReceipt(id)`, `createCreditNote(user, { requestId, documentId, reason, lines: { lineId, amount }[] })`, `createDebitNote`, `listCutCandidates()`, `issueNotice`, `cutService`, `reconnect`, `erssanStatement(month)`, `registerDeposit`, `salesBook(range)`, `trialBalance(range)`, `aging()`, `dashboard(period)`.

- [x] Pruebas: cobrar cubre lo más viejo; lo que sobra se aplica a la próxima factura; repetir el mismo pedido no duplica; anular devuelve la deuda y la tasa cobrada; mora hasta el día del pago; nota de crédito sobre factura paga deja saldo a favor y descuenta la tasa cobrada; no se acredita más de lo facturado; corte con menos facturas de las exigidas se rechaza; no se corta antes de vencer el aviso; reconectar con deuda exige motivo; tasa a depositar = parte de tasa de los cobros del mes; en todo momento cuentas por cobrar del balance = suma de deudas.
- [x] Implementar.

### Tarea 7: SIFEN y KuDE

**Files:** `lib/services/{sifen,transmission,tasks}.ts`, `lib/sifen/{client,transport,cities,kude,kude-content}.ts`, `app/api/tareas/route.ts`, `tests/{certificate,dnit,schema,pdf}.ts`, `tests/xsd/`.

**Interfaces (produce):** `buildXml(detail)`, `signDocument(id)`, `syncDocuments({ documentId?, force? })`, `cancelDocument`, `retryRejected`, `voidNumbers`, `lookupRuc`, `buildKude(detail, "a4" | "ticket"): Promise<Buffer>`, `buildKudes(details): Promise<Buffer>`.

- [x] Pruebas: factura mensual exonerada cumple el esquema oficial, con `iAfecIVA` 2, unidad 110 y `dSalAnt` fuera de `dTotGralOpe`; gravada también; nombre `Pérez & Hijos <SRL>` y socio sin documento; nota de crédito y de débito; envío, rechazo, reintento y cancelación contra la DNIT simulada; apagado, no llama a nadie; el KuDE tiene logo, lecturas, saldo anterior, total a pagar y la leyenda de ERSSAN.
- [x] Portar y adaptar.

### Tarea 8: Interfaz base y ajustes

**Files:** `app/globals.css`, `app/layout.tsx`, `app/login/`, `app/logo/route.ts`, `app/(app)/{layout,error}.tsx`, `components/{app-shell,global-search,overlays,page-parts,quick-form,login-form}.tsx`, `app/(app)/ajustes/`, `app/(app)/mi-cuenta/`, `app/actions/{session,settings}.ts`.

- [x] Reescribir los estilos con los tamaños nuevos y el color de la junta en `--primary`.
- [x] Menú, búsqueda (Ctrl+K), avisos, modales y panel lateral sobre datos reales.
- [x] Ajustes completos: junta y logo, reglas, SIFEN, zonas y categorías, usuarios y auditoría.

### Tarea 9: Socios, lecturas y emisión en pantalla

- [x] `/socios` (filtros, panel lateral con `?ver=`, alta, `/socios/[id]`), `/lecturas` (carga al salir de cada casillero, estimar, emitir por tandas con avance real, imprimir todas).

### Tarea 10: Cobros, cortes, comprobantes y aranceles en pantalla

- [x] `/cobros`, `/cobros/[id]`, `/cortes`, `/comprobantes` (vista previa del KuDE con `?ver=`), `/comprobantes/[id]`, `/aranceles` con simulador que usa las mismas funciones de `lib/domain`.

### Tarea 11: Resumen y contabilidad en pantalla

- [x] `/resumen` y `/contabilidad` (ERSSAN, libro diario, sumas y saldos, libro de ventas, antigüedad, plan de cuentas, asiento manual), con CSV.

### Tarea 12: Importación, datos de ejemplo e instalación

**Files:** `lib/domain/sheet.ts`, `lib/services/import.ts`, `lib/db/seed.ts`, `scripts/{init,seed,amplify}.ts`.

**Interfaces (produce):** `parseSheet(text): { header, rows }`, `importConnections(user, { text, confirmed })`, `importReadings(user, { text, confirmed })`, `seedDemo()`.

- [x] Pruebas: Excel con `;`, comillas y miles con punto; una fila mala no carga ninguna y dice cuál; importar dos veces no duplica; el ejemplo deja seis meses coherentes con el balance cerrado.
- [x] Implementar.

### Tarea 13: Publicación y verificación final

**Files:** `amplify.jsonc`, `migrations/`, `docs/despliegue-aws.md`, `README.md`.

- [x] Releer la documentación vigente de Amplify Gen 3 antes de escribir la guía.
- [x] `pnpm typecheck`, todas las pruebas y `pnpm build`.
- [x] Recorrer la aplicación en el navegador: configurar, dar de alta, leer, emitir, cobrar, cortar, reconectar, imprimir y revisar en celular.
- [x] Revisar el código contra el diseño y corregir.
