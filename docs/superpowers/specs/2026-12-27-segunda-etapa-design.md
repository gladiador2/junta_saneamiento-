# Segunda etapa: diseño

Completa el [diseño del 26/12/2026](2026-12-26-sistema-junta-saneamiento-design.md), que sigue valiendo en todo lo que acá no se cambia. Lo **pedido** es del dueño del proyecto (27/12/2026); lo demás son decisiones de construcción, anotadas también en [decisiones](../decisiones.md).

## Lo pedido

1. Imprimir de una vez todas las facturas de un período, menos las de socios inactivos (se mudaron o se les desactivó por falta de pago).
2. Tres clases de factura: normal, último aviso y desconexión. La de desconexión se repite hasta que el socio se ponga al día o se corte.
3. Una multa fija por cada falta de pago.
4. Al cargar un socio: si es una entidad del Estado, como exige SIFEN, y si es o no contribuyente.
5. Un arancel al socio cuando su medidor fue destruido.
6. Documentación: contrato con las normas para ser socio, con el derecho a asistir a las rendiciones de cuentas y a ser candidato.
7. El agua garantizada aunque se corte: lo que se cobra es el transporte y el tratamiento, y el socio puede retirar agua de las oficinas de la junta.
8. Una gran cantidad de reportes.
9. Un arqueo de caja simple.
10. El redondeo de SEDECO en la factura, suponiendo siempre que se paga en efectivo.

## Reglas

### Redondeo

- Lo que se paga es siempre múltiplo de 50 guaraníes, hacia abajo: a favor del socio (Resolución SEDECO 1670/2022). No hay un ajuste para apagarlo.
- Se redondea **lo que hay que pagar** (esta factura + saldo anterior − saldo a favor). En el caso normal es lo mismo que redondear la factura. Si se redondeara solo la factura, un saldo viejo de 93.437 dejaría un total imposible de pagar en efectivo.
- `documents.total` pasa a ser lo que se paga. `documents.rounding`, de 0 a 49, es la diferencia con la suma de las líneas. En el XML son `dTotGralOpe` y `dRedon`; en la factura, el renglón «Redondeo (SEDECO)».
- El IVA y la tasa ERSSAN se calculan antes del redondeo.
- Una nota de crédito devuelve exactamente lo que dice. Solo se redondea si pasaría lo que queda de la factura: la DNIT rechaza notas que sumen más que ella (validación 2417).
- El redondeo es un gasto de la junta: cuenta «Redondeos a favor del socio».
- Menos de 50 guaraníes no cuentan como deuda vencida: no suman para el corte ni para la multa.

### Socio

- **Tipo**: persona física, persona jurídica o entidad del Estado. **Contribuyente** es quien tiene RUC; no se guarda aparte.
- A una entidad del Estado se le pide el RUC, y su factura va como operación B2G (`iTiOpe` 3) con los datos de la contratación (código DNCP y fecha) y el código de catálogo del servicio. Sin esos datos la DNIT la rechaza (1400, 1800 y 1801).
- El código de contratación se escribe como `CD-12001-26-1234567`: modalidad, entidad, año y secuencia. Mientras falte, se manda uno de relleno que cumple el formato, y la cuenta avisa que falta.
- La factura guarda los datos con los que salió. Cambiar el socio no toca lo emitido.

### Clases de factura

- Se decide al emitir, por las facturas mensuales y saldos anteriores vencidos que tiene una conexión **activa**: desde 2, último aviso; desde 3, desconexión. Los dos números son ajustes, y con menos de 3 para cortar se avisa que el Reglamento de Calidad (art. 81) pide 3.
- La de desconexión es el aviso previo que pide ese artículo: dice cuánto debe con su mora, cuánto cuestan el corte y la reconexión, y que hay 15 días para pagar. Al emitirla se abre el aviso de corte, si no había uno: los 15 días se cuentan desde 5 después de emitirla, que son los que lleva repartirla, y nunca terminan antes de que venza ella misma. Anularla cierra el aviso que abrió.
- Las facturas aparte, las multas y las notas de débito no cuentan para el corte: la ley habla de facturas del servicio.

### Multa por falta de pago

- Un arancel con el momento «Por cada factura vencida sin pagar». Viene cargado, sin importe y apagado.
- Se cobra al emitir el mes: una por cada factura mensual vencida que todavía no la tuvo. Cada factura la genera una sola vez.
- Va en **una factura aparte**, con el mismo vencimiento: el artículo 77 no deja poner multas en la factura del servicio. Se emite junto con la del mes, entra en su total a pagar y se imprime a continuación.
- No es retroactiva: al activarla, lo que ya estaba vencido queda sin multa. Una multa anulada no se vuelve a cobrar. No genera mora.
- Una factura con una multa en pie no se anula hasta anular la multa.
- **Duda legal**: la Ley 1614/2000 (art. 84) pone las multas a usuarios en manos de ERSSAN. El arancel lo tiene que aprobar la asamblea, y conviene consultarlo con ERSSAN. La pantalla lo dice.

### Medidor destruido

- «Cambiar medidor» pregunta qué pasó con el viejo. Si lo destruyó el socio, propone los aranceles de «Medidor destruido por el socio» y emite una factura aparte que vence a los 30 días.
- Se imprime la liquidación de materiales y trabajo, con el derecho a objetarla (Reglamento de Calidad, art. 27 inc. 5): se puede facturar en el momento, o presentarla primero y facturar cuando el socio la acepte.

### Agua garantizada

- La Ley 3239/2007 (arts. 3 y 18) hace del agua para consumo un derecho humano. **No se encontró una norma** que obligue a entregar agua sin límite en la oficina ni que diga que solo se cobra transporte y tratamiento: el sistema lo pone como compromiso de la junta.
- Un ajuste dice dónde y cuándo se retira. Sale en el contrato, en el aviso de corte y en la factura de desconexión.

### Documentos

- **Del socio**: solicitud de ingreso y conexión, contrato, constancia de no adeudar, estado de cuenta y liquidación de daños.
- **De la asamblea**: convocatoria, padrón habilitado, planilla de asistencia, formulario de candidatura, modelo de acta y rendición de cuentas.
- El contrato trae un texto propio que cubre el Reglamento del Usuario (art. 5): características del servicio, derechos y deberes, medición, facturación y pago, reclamos, reconsideración y apelación ante ERSSAN. Se puede editar en Ajustes y volver al original. ERSSAN tiene que aprobarlo (30 días; el silencio aprueba).
- Un voto por persona, aunque tenga varias conexiones, y solo si está al día.
- El cambio de titular no se cobra (Reglamento del Usuario, art. 5): se quita el arancel de ejemplo y se avisa si alguien lo carga.

### Arqueo

- Se cuentan billetes y monedas. El sistema compara con el saldo de la cuenta Caja, guarda la diferencia y la lleva a «Faltantes y sobrantes de caja».
- Un arqueo no se borra: si se contó mal, se hace otro. Tampoco se guarda una diferencia si la caja se movió mientras se contaba.
- Ajuste opcional: avisar cuando la caja pasa de cierto importe (el estatuto modelo de SENASA pone un salario mínimo).

### Reportes

Una pantalla nueva, con una lista por tema. Cada reporte se filtra, se ve, se baja en CSV y se imprime. Temas: socios, consumo, facturación, deuda, cobranza, cortes, medidores, caja y contabilidad, ERSSAN, asamblea y actividad.

## Datos nuevos

- `settings`: `warn_invoices`, `water_point`, `cash_limit`, `contract`, `dncp_code` (un solo dato: «83101501-000»).
- `customers`: `kind`, `procurement`, `procurement_on`.
- `connections`: `contract_on`.
- `documents`: `rounding`, `stage`, `with_period`.
- `receivables`: `kind` pasa a factura, aparte, multa, debito o anterior; `fined_on`, `fined_by`.
- `cutoff_notices`: `document_id` (la factura que lo abrió) y `others` (lo vencido que no es del servicio).
- `meter_changes`: `cause`, `charge` (la liquidación), `document_id`, `waived_on`, `waived_reason`.
- `cash_counts`: cada arqueo.
- `accounts`: dos cuentas automáticas nuevas, «Redondeos a favor del socio» y «Faltantes y sobrantes de caja».

## Fuera de esta etapa

Cierre de caja por turno, reclamos con su proceso, firma digital del contrato, voto electrónico y carga de los volúmenes y productos químicos que pide el informe mensual de ERSSAN (esos renglones salen en blanco para completar).

## Fuentes

- Reglamento de Calidad para Permisionarios: https://www.undp.org/sites/g/files/zskgke326/files/migration/py/2-reglamento_de_calidad_para_permisionarios.pdf
- Reglamento del Usuario: https://informacionpublica.paraguay.gov.py/public/199680-ReglamentoN5delUsuariodoc-ReglamentoN5delUsuario.doc
- Ley 1614/2000: https://paraguay.justia.com/nacionales/leyes/ley-1614-nov-2-2000/gdoc
- Decreto 18.880/2002: https://paraguay.justia.com/nacionales/decretos/decreto-18880-oct-2-2002/gdoc
- Ley 3239/2007: https://paraguay.justia.com/nacionales/leyes/ley-3239-jul-10-2007/gdoc
- Estatuto modelo de una junta (manual de OPS y SENASA): https://www2.congreso.gob.pe/sicr/cendocbib/con4_uibd.nsf/7D52845284DCC4B305257CF3007204A7/$FILE/1_pdfsam_Paraguay_Funcionamiento_y_operacion_Juntas_Saneamiento.pdf
- Redondeo de SEDECO: https://www.ultimahora.com/sedeco-dispone-el-redondeo-precios-favor-consumidores-n3035916
- Proveedores del Estado y factura electrónica (RG DNIT 41/2025): https://www.dnit.gov.py/en/web/portal-institucional/w/resoluci%C3%B3n-general-dnit-n.%C2%B0-41/25
- Catálogo de la DNCP, «Abastecimiento de agua»: https://www.contrataciones.gov.py/catalogo/nivel-4/83101501.html
- Manual técnico SIFEN v150: https://tdn.totvs.com.br/download/attachments/502840885/MT_E_Kuatia_V150_24_06_2019.pdf?api=v2
