import { describe, expect, it } from "vitest"
import { fileParts, toHand, type MonthBill } from "@/lib/domain/print"

const row = (id: number, more: Partial<MonthBill> = {}): MonthBill => ({ id, fine: false, zoneId: 1, zone: "Centro", stage: "normal", active: true, ...more })
const ids = (bills: MonthBill[]) => bills.map((bill) => bill.id)

describe("qué facturas del mes se imprimen", () => {
  const bills = [row(1), row(2, { stage: "ultimo_aviso" }), row(3, { stage: "ultimo_aviso", fine: true }), row(4, { stage: "desconexion", zoneId: 2 }), row(5, { active: false }), row(6, { active: false, stage: "desconexion", zoneId: 2 })]

  it("salen todas, menos las de quienes ya no tienen servicio", () => {
    expect(ids(toHand(bills))).toEqual([1, 2, 3, 4])
    expect(ids(toHand(bills, { inactive: true }))).toEqual([1, 2, 3, 4, 5, 6])
  })
  it("se puede elegir una zona o una clase, y dejar las multas para otra vez", () => {
    expect(ids(toHand(bills, { zoneId: 2 }))).toEqual([4])
    expect(ids(toHand(bills, { stage: "ultimo_aviso" }))).toEqual([2, 3])
    expect(ids(toHand(bills, { stage: "desconexion", inactive: true }))).toEqual([4, 6])
    expect(ids(toHand(bills, { fines: false }))).toEqual([1, 2, 4])
    expect(ids(toHand(bills, { zoneId: 9 }))).toEqual([])
  })
})

describe("en cuántos archivos salen", () => {
  it("sin límite, en uno solo", () => {
    expect(fileParts(750, null)).toEqual([{ part: 1, from: 1, to: 750 }])
  })
  it("con límite, en los que hagan falta, sin repetir ni saltear ninguna", () => {
    expect(fileParts(100, 100)).toEqual([{ part: 1, from: 1, to: 100 }])
    expect(fileParts(201, 100)).toEqual([{ part: 1, from: 1, to: 100 }, { part: 2, from: 101, to: 200 }, { part: 3, from: 201, to: 201 }])
  })
  it("si no hay ninguna, en ninguno", () => {
    expect(fileParts(0, null)).toEqual([])
    expect(fileParts(0, 100)).toEqual([])
  })
})
