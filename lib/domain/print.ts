import type { BillStage } from "./labels"

/** Una factura de un período, para imprimirla y repartirla */
export type MonthBill = {
  id: number; /** La multa por falta de pago que salió con la del mes: va detrás de ella y con las de su clase */ fine: boolean
  zoneId: number; zone: string; stage: BillStage; /** Si la conexión sigue teniendo servicio: no está cortada, suspendida ni de baja */ active: boolean
}
export type PrintChoice = { zoneId?: number | null; stage?: BillStage | null; inactive?: boolean; fines?: boolean }

/** Las que se imprimen: todas, menos las de quienes ya no tienen servicio */
export const toHand = <Row extends MonthBill>(bills: Row[], { zoneId, stage, inactive = false, fines = true }: PrintChoice = {}) =>
  bills.filter((bill) => (inactive || bill.active) && (fines || !bill.fine) && (!zoneId || bill.zoneId === zoneId) && (!stage || bill.stage === stage))

/** En cuántos archivos salen, y desde cuál hasta cuál trae cada uno; sin límite, en uno solo */
export const fileParts = (count: number, limit: number | null) => {
  const size = limit ?? count
  return Array.from({ length: count && Math.ceil(count / size) }, (_, at) => ({ part: at + 1, from: at * size + 1, to: Math.min(count, (at + 1) * size) }))
}
