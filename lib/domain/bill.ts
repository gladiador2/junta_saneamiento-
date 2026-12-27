import type { FeeTax, MinimumMode, VatRegime } from "./labels"

/** Un arancel con sus impuestos */
export type Cost = { name: string; total: number }
/** El precio de un plan en un período, en guaraníes por mes y por m³ de más. */
export type Rate = { amount: number; includedM3: number; excessPrice: number }
export type Minimum = { mode: MinimumMode; m3: number; amount: number }
type Price = { plan: string; rate: Rate; minimum: Minimum | null }
/** Cómo paga el agua una conexión. `previous`: el plan sin medidor que tenía, mientras se lo compara con el nuevo (Reglamento de Calidad, art. 69). */
export type Terms = Price & { metered: boolean; previous?: Price }
/** Cómo se calculan el IVA y la tasa ERSSAN de un comprobante */
export type TaxRules = { regime: VatRegime; pricesIncludeVat: boolean; /** Centésimas: 200 es 2 % */ erssanRate: number; erssanTax: Exclude<FeeTax, "gravado"> }

/**
 * Lo que muestra un comprobante y no es una línea. Se guarda con él: lo que cambie después en la conexión o en los aranceles no lo toca.
 */
export type BillDetail = {
  account: string
  address: string
  zone: string
  rules: TaxRules
  category?: string
  meter?: string | null
  terms?: Terms
  /** Lo que se cobró de agua, antes de sumarle un IVA que el precio no incluya */
  water?: number
  /** El período de consumo */
  cycle?: { from: string; to: string }
  reading?: { previous: number; current: number | null; carried: number; m3: number; readOn: string; previousOn: string | null; estimated: boolean; /** Lo estimado que ya no se va a ajustar: al emitir ya se supo el consumo, o no quedó con qué corregirlo */ settled?: "sabido" | "definitivo" }
  /** En los primeros meses con medidor, cuánto habría sido la factura por lo que marcó, si se cobró lo que ya pagaba */
  byMeter?: number
  /** Solo en una factura al Estado: el código de la contratación. En null, todavía no se tenía */
  procurement?: { code: string; on: string } | null
  /** De qué se compone el saldo anterior */
  debts?: { reference: string; dueOn: string; owed: number; /** Si es una multa por falta de pago */ fine?: true }[]
  /** Cuánto se cobra de multa, con sus impuestos, por cada factura que quede sin pagar */
  unpaidFine?: number
  /** Lo que avisa una factura de último aviso o de desconexión a quien debe facturas del servicio (Reglamento de Calidad, art. 81) */
  notice?: {
    invoices: number; overdue: number; /** El interés por ese atraso, que se cobra en esta factura */ late: number
    /** Con cuántas vencidas se puede cortar */
    limit: number
    /** Solo en la de desconexión: desde cuándo se puede cortar, los días para pagar desde que la recibe (vacío si ya se le había avisado antes) y lo que va a costar */
    cut?: { on: string; days: number | null; corte: Cost[]; reconexion: Cost[]; /** De dónde puede retirar agua aunque se le corte */ waterAt?: string }
  }
  /** La mora que se cobró de cada deuda: si la factura se cancela, vuelve a quedar por cobrar */
  late?: { receivableId: number; amount: number }[]
  /** Consumo de los períodos anteriores, del más viejo al más nuevo */
  history?: { period: string; m3: number }[]
}
