# Segunda etapa: plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** agregar las diez cosas pedidas el 27/12/2026: impresión masiva, clases de factura, multa por falta de pago, tipo de socio para SIFEN, medidor destruido, documentos, agua garantizada, reportes, arqueo y redondeo.

**Architecture:** lo mismo que la primera etapa: reglas puras en `lib/domain`, una transacción por operación en `lib/services`, acciones finas y páginas de servidor. Cada tarea trae su migración (`drizzle/000N` y su copia en `migrations/`), que también acomoda los datos que ya existen.

**Tech Stack:** el de la primera etapa, sin dependencias nuevas.

**Spec:** [2026-12-27-segunda-etapa-design.md](../specs/2026-12-27-segunda-etapa-design.md), sobre el [diseño original](../specs/2026-12-26-sistema-junta-saneamiento-design.md).

## Global Constraints

- Valen todas las de la primera etapa: guaraníes enteros, `AAAA-MM-DD`, español con voseo en pantalla y «usted» en lo que recibe el socio, nada hacia la DNIT, sin git.
- Una multa nunca va en la factura mensual (art. 77).
- `documents.total` es lo que se paga; `total + rounding` es la suma de las líneas; `rounding` va de 0 a 49.
- Todo movimiento de dinero lleva su asiento y su registro de auditoría en la misma transacción.
- `tests/helpers.ts` revisa libros y auditoría después de cada prueba: si una regla nueva los descuadra, falla sola.

## Review Focus

1. **Volver a emitir después de anular**: no se cobra la multa dos veces ni se pierde el aviso de corte. → Tareas 3 y 4.
2. **Devolver toda una factura redondeada, de a partes**: la deuda queda en cero y las notas no pasan la factura. → Tarea 1.
3. **Activar la multa con deudas viejas**: no aparece una multa por cada mes atrasado. → Tarea 3.
4. **Un socio al que se le cortó entre la emisión y la impresión**: su factura no sale en la tanda. → Tarea 5.
5. **Un reporte sin datos, o con un nombre que empieza con «=»**: tabla vacía clara, y un CSV que Excel no ejecuta. → Tarea 9.

---

### Tarea 1: Redondeo de SEDECO

**Files:** `lib/db/schema.ts`, `drizzle/0001`, `lib/domain/{billing,draft,credit,accounting,labels}.ts`, `lib/services/{billing,documents,notes,annulment,receivables,reports,sheets}.ts`, `lib/sifen/{xml,kude-content,kude}.ts`, `components/{kude-paper,bill-lines,fee-lines,bill-simulator}.tsx`, `tests/{books,billing-rules,draft-rules,billing,notes,kude,sifen,ledger-rules}.ts`.

**Interfaces (produce):**
- `CASH_STEP = 50`, `roundingOf(gross, previous = 0, favor = 0): number`.
- `summarize(lines, rounding = 0): Totals`, con `total` ya redondeado y `rounding`.
- `creditRounding(credit, left): number`; `Estimate.left: { total, erssan }`.
- `invoiceEntry(lines, rounding)`, `creditEntry(lines, rounding, released)`; cuenta `redondeo`.

- [x] Pruebas de las reglas: 107.437 → 37; 47.789 → 39; 41.262 con saldo anterior 30.600 → 12; con saldo 93.437 → el total a pagar es múltiplo de 50; con saldo a favor que cubre todo → la factura es múltiplo de 50; 30 Gs. → 0 (no puede quedar en cero).
- [x] Pruebas del servicio: el libro cierra; devolver una factura en dos partes deja la deuda en 0; anular la nota la devuelve; 49 Gs. vencidos no cuentan para el corte.
- [x] Prueba del XML: `dRedon` y `dTotGralOpe` cumplen el esquema y el QR lleva el total redondeado.
- [x] Implementar, migrar y verificar tipos y suite.

### Tarea 2: Tipo de socio y entidades del Estado

**Files:** `lib/db/schema.ts`, `drizzle/0002`, `lib/domain/{identity,labels,imports,procurement}.ts`, `lib/services/{customers,import,sheets,settings,documents}.ts`, `lib/sifen/xml.ts`, `app/(app)/socios/**`, `app/actions/members.ts`, `app/(app)/ajustes/sifen-section.tsx`, `tests/{connections,import,sifen,procurement}.test.ts`.

**Interfaces (produce):**
- `customers.kind: "fisica" | "juridica" | "estado"`, `procurement: string | null`, `procurementOn: string | null`.
- `readProcurement(text): { modality, entity, year, sequence } | null`.
- `BillDetail.procurement?: { code: string; on: string } | null` (presente solo en facturas al Estado; `null`: salió sin los datos).

- [x] Pruebas: Estado sin RUC se rechaza; RUC de persona jurídica con tipo física se rechaza; el XML de una factura y de una nota al Estado cumple el esquema con `iTiOpe` 3, `gCompPub` y códigos por ítem; sin datos usa los de relleno; una factura emitida no cambia si se edita el socio.
- [x] Alta, edición, cambio de titular, importación y planilla preguntan o llevan el tipo.
- [x] La cuenta avisa cuando a una entidad del Estado le falta el código de contratación.

### Tarea 3: Clases de deuda y multa por falta de pago

**Files:** `lib/db/schema.ts`, `drizzle/0003`, `lib/domain/{labels,draft}.ts`, `lib/services/{receivables,billing,annulment,catalog,setup,payments}.ts`, `components/issue-bills.tsx`, `app/(app)/{lecturas,aranceles,socios}/**`, `tests/fines.test.ts`.

**Interfaces (produce):**
- `ReceivableKind = "factura" | "aparte" | "multa" | "debito" | "anterior"`; `FeeMoment` suma `"mora"`.
- `Bill.fine: { lines, totals, receivableIds } | null`; `documents.withPeriod`; `receivables.finedOn`, `finedBy`.

- [x] Pruebas: una multa por factura vencida; dos vencidas, dos multas en una sola factura; al mes siguiente solo la nueva; el total a pagar del cálculo previo es el que sale; con la multa anulada no se repite; al activar el arancel lo viejo queda sin multa; la factura multada no se anula antes; el cobro cubre primero el servicio; sin mora sobre la multa; una multa no cuenta para el corte.

### Tarea 4: Último aviso y desconexión

**Files:** `lib/db/schema.ts`, `drizzle/0004`, `lib/domain/{labels,bill}.ts`, `lib/services/{billing,cutoffs,annulment,settings,document-queries}.ts`, `lib/sifen/{kude-content,kude}.ts`, `components/kude-paper.tsx`, `app/(app)/{comprobantes,lecturas,ajustes}/**`, `tests/stages.test.ts`.

**Interfaces (produce):**
- `documents.stage: "normal" | "ultimo_aviso" | "desconexion"`; `settings.warnInvoices` (2).
- `BillDetail.notice?: { invoices, overdue, late, cutOn: string | null, costs, waterPoint }`.
- `openNotice(tx, held, { documentId?, cutOn })` en `cutoffs.ts`.

- [x] Pruebas: con 1 vencida es normal, con 2 último aviso, con 3 o más desconexión, y el mes siguiente otra vez; al pagar vuelve a normal; una cortada sale normal; la de desconexión abre un aviso y no lo repite; anularla lo cierra; el PDF y el ticket dicen la clase, la deuda y desde cuándo se corta.

### Tarea 5: Impresión masiva

**Files:** `lib/services/document-queries.ts`, `app/(app)/comprobantes/lote/**`, `components/issue-bills.tsx`, `tests/documents.test.ts`.

**Interfaces (produce):** `monthBills(period, { inactive })` → zonas, clases, inactivas excluidas y rechazadas; cada factura seguida de su multa.

- [x] Pruebas: quedan afuera cortadas, suspendidas y de baja; se pueden incluir; se agrupa por zona y por clase; la multa sale detrás de su factura.
- [x] Un botón para todo el período, en un archivo; en AWS, de a 100.

### Tarea 6: Medidor destruido

**Files:** `lib/db/schema.ts`, `drizzle/0005`, `lib/domain/labels.ts`, `lib/services/{meters,setup}.ts`, `app/(app)/socios/**`, `tests/connections.test.ts`.

**Interfaces (produce):** `MeterCause = "averia" | "destruido" | "robo" | "vida_util" | "otro"`; `changeMeter(user, { …, cause, fees, dueOn })`; `FeeMoment` suma `"medidor"`.

- [x] Pruebas: destruido con aranceles emite una factura aparte a 30 días, con su asiento; por otra causa no se cobra; repetir el pedido no la duplica.

### Tarea 7: Documentos y agua garantizada

**Files:** `lib/domain/contract.ts`, `lib/services/{papers,settings}.ts`, `app/(papeles)/**`, `app/(app)/{asamblea,ajustes,socios}/**`, `drizzle/0006`, `tests/{contract,papers}.test.ts`.

**Interfaces (produce):** `CONTRACT` (texto original), `fillText(template, values)`, `rollOf(day)` → una fila por persona con habilitado o motivo; `settings.{contract, waterPoint}`; `connections.contractOn`.

- [x] Pruebas: el contrato menciona cada punto que pide el art. 5; un campo desconocido se avisa al guardar; el padrón cuenta una vez a quien tiene dos conexiones y deja afuera al que debe; no adeudar se niega con deuda.

### Tarea 8: Arqueo de caja

**Files:** `lib/db/schema.ts`, `drizzle/0007`, `lib/domain/{accounting,labels}.ts`, `lib/services/cash.ts`, `app/actions/books.ts`, `app/(app)/contabilidad/**`, `tests/cash.test.ts`.

**Interfaces (produce):** `cashStatus()` → saldo, movimientos desde el último y límite; `countCash(user, { requestId, detail, note })`; cuenta `arqueo`.

- [x] Pruebas: sin diferencia no hay asiento; con faltante y con sobrante la caja queda en lo contado; dos veces el mismo pedido es un solo arqueo.

### Tarea 9: Reportes

**Files:** `lib/domain/report.ts`, `lib/reports/*.ts`, `app/(app)/reportes/**`, `components/{app-shell,report-table}.tsx`, `tests/report-{rules,list,cases}.test.ts`.

**Interfaces (produce):** `reports: Report[]` con `{ key, title, detail, group, roles, filters, run(params) → { columns, rows, totals, note } }`; `/reportes`, `/reportes/[clave]`, `/reportes/[clave]/csv`.

- [x] Pruebas: todos corren sobre una junta vacía y sobre una con movimientos; las claves no se repiten; los totales coinciden con los libros (facturado, cobrado, deuda, tasa); el lector de medidores no ve ninguno.

### Tarea 10: Datos de ejemplo, documentos y revisión

**Files:** `lib/db/seed.ts`, `README.md`, `docs/superpowers/decisiones.md`, el diseño original, `docs/despliegue-aws.md`.

- [x] El ejemplo muestra cada cosa nueva: una entidad del Estado, último aviso, desconexión, multas, un medidor destruido, un arqueo con diferencia.
- [x] Recorrido en el navegador, a 360 px y en papel.
- [x] Revisión de todo lo cambiado, con pruebas para lo que se corrija.
