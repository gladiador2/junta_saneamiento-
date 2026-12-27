import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { describe, expect, it } from "vitest"
import { getDb } from "@/lib/db"
import { fees, meterChanges } from "@/lib/db/schema"
import type { MeterCause } from "@/lib/domain/labels"
import { annulDocument } from "@/lib/services/annulment"
import { listAudit } from "@/lib/services/audit"
import { saveFee } from "@/lib/services/catalog"
import { billDamage, changeMeter, damagesOf, getDamage, waiveDamage, type Damage } from "@/lib/services/meters"
import { debtOf } from "@/lib/services/receivables"
import { detailOf, lastOf } from "./bills"
import { balance } from "./books"
import { admin, connect, operator, TODAY, useBoard } from "./helpers"

useBoard()

const destroyed = { name: "Medidor destruido por el socio", amount: 250_000, tax: "regimen" as const, erssan: false, billing: "aparte" as const, fine: false, moment: "medidor" as const, active: true }
type Change = { cause?: MeterCause; damage?: Damage | null; requestId?: string; reason?: string; newMeter?: string }
const change = (connectionId: number, { cause = "destruido", damage = null, requestId = randomUUID(), reason = "Lo golpeó un vehículo", newMeter = "N-1" }: Change = {}, confirmed = false) =>
  changeMeter(operator, { requestId, connectionId, changedOn: TODAY, finalReading: null, newMeter, initialReading: 0, cause, reason, damage }, confirmed)
const ana = () => connect({ name: "Ana Benítez", document: [1, "1234567"], meter: "A-1" })

describe("un medidor destruido por el socio", () => {
  it("se le cobra en una factura aparte, con vencimiento a 30 días", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed), before = await balance("aranceles")
    const changeId = await change(id, { damage: { lines: [{ feeId, amount: 300_000 }], dueOn: "2027-03-31" } }), bill = await lastOf(id), { lines, debt } = await detailOf(bill.id)
    expect(bill).toMatchObject({ purpose: "aparte", total: 300_000, period: null, dueOn: "2027-03-31" })
    expect(lines).toMatchObject([{ kind: "arancel", description: "Medidor destruido por el socio: N.º A-1", total: 300_000 }])
    expect(debt).toMatchObject({ kind: "aparte", total: 300_000 })
    expect(Math.abs((await balance("aranceles")) - before)).toBe(300_000)
    // Es una deuda, pero por ella no se le puede cortar el agua
    expect(await debtOf(id, getDb(), "2027-06-01")).toMatchObject({ owed: 300_000, invoices: 0 })
    expect(await getDamage(changeId)).toMatchObject({ oldMeter: "A-1", newMeter: "N-1", cause: "destruido", total: 300_000, documentId: bill.id, waivedOn: null, customer: "Ana Benítez" })
    expect(await damagesOf(id)).toEqual([])
  })
  it("se le puede presentar primero la liquidación y facturarla cuando la acepte", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed)
    const changeId = await change(id, { damage: { lines: [{ feeId, amount: 250_000 }], dueOn: null } })
    expect(await lastOf(id)).toBeUndefined()
    expect(await damagesOf(id)).toMatchObject([{ id: changeId, total: 250_000, changedOn: TODAY }])
    // El precio que se le presentó es el que paga, aunque después cambie el arancel
    await getDb().update(fees).set({ amount: 900_000 }).where(eq(fees.id, feeId))
    const documentId = await billDamage(operator, { changeId, requestId: randomUUID(), dueOn: "2027-03-31" })
    expect((await lastOf(id))).toMatchObject({ id: documentId, total: 250_000 })
    expect(await damagesOf(id)).toEqual([])
    await expect(billDamage(operator, { changeId, requestId: randomUUID(), dueOn: "2027-03-31" })).rejects.toThrow("ya está facturada")
    await expect(waiveDamage(admin, { changeId, reason: "No fue el socio" })).rejects.toThrow("ya está facturada")
  })
  it("si no fue el socio, queda sin efecto y con su motivo", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed)
    const changeId = await change(id, { damage: { lines: [{ feeId, amount: 250_000 }], dueOn: null } })
    await waiveDamage(operator, { changeId, reason: "Lo rompió el camión de la basura" })
    expect(await damagesOf(id)).toEqual([])
    expect(await getDamage(changeId)).toMatchObject({ waivedOn: TODAY, waivedReason: "Lo rompió el camión de la basura", documentId: null })
    await expect(billDamage(operator, { changeId, requestId: randomUUID(), dueOn: "2027-03-31" })).rejects.toThrow("sin efecto")
    await expect(waiveDamage(operator, { changeId, reason: "Otra vez" })).rejects.toThrow("sin efecto")
  })
  it("cancelar su factura deja la liquidación otra vez para facturar", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed)
    const changeId = await change(id, { damage: { lines: [{ feeId, amount: 250_000 }], dueOn: "2027-03-31" } })
    await annulDocument(admin, { documentId: (await lastOf(id)).id, reason: "El socio la objetó" })
    expect(await damagesOf(id)).toMatchObject([{ id: changeId }])
    expect((await debtOf(id)).owed).toBe(0)
  })
  it("repetir el pedido no lo registra ni lo cobra dos veces", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed), requestId = randomUUID(), damage = { lines: [{ feeId, amount: 250_000 }], dueOn: "2027-03-31" }
    expect(await change(id, { requestId, damage })).toBe(await change(id, { requestId, damage }))
    expect(await getDb().$count(meterChanges)).toBe(1)
    expect((await debtOf(id)).owed).toBe(250_000)
  })
  it("avisa si le da menos de 30 días para pagarlo", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed), damage = { lines: [{ feeId, amount: 250_000 }], dueOn: "2027-03-20" }
    await expect(change(id, { damage })).rejects.toThrow("30 días")
    expect(await getDb().$count(meterChanges)).toBe(0)
    await change(id, { damage }, true)
    expect(await lastOf(id)).toMatchObject({ dueOn: "2027-03-20" })
  })
  it("sin importes no hay liquidación, y por otra causa lo paga la junta", async () => {
    const id = await ana(), feeId = await saveFee(admin, destroyed)
    await change(id, { damage: { lines: [{ feeId, amount: 0 }], dueOn: "2027-03-31" } })
    expect([await lastOf(id), await damagesOf(id)]).toEqual([undefined, []])
    for (const cause of ["averia", "vida_util", "robo"] as const) await expect(change(id, { cause, newMeter: "N-2", damage: { lines: [{ feeId, amount: 250_000 }], dueOn: null } })).rejects.toThrow("lo paga la junta")
    const changeId = await change(id, { cause: "averia", newMeter: "N-2", reason: "No gira" })
    expect(await getDamage(changeId)).toBeNull()
  })
})

describe("en la auditoría", () => {
  it("dice qué medidor salió, con qué lectura si se pudo tomar, y cuál entró", async () => {
    const id = await ana(), texts = async () => (await listAudit({ page: 1 })).rows.filter((row) => row.action === "conexion.medidor").map((row) => row.text)
    await change(id, { cause: "averia" })
    await changeMeter(operator, { connectionId: id, changedOn: TODAY, finalReading: 12, newMeter: "N-2", initialReading: 3, cause: "averia", reason: "Marcaba de menos" })
    expect(await texts()).toEqual(["N-1, que quedó en 12 m³, por N-2, que empieza en 3 m³. Se averió o marca mal", "A-1, sin lectura final, por N-1, que empieza en 0 m³. Se averió o marca mal"])
  })
})

describe("su arancel", () => {
  it("va siempre en una factura aparte y sin tasa ERSSAN", async () => {
    const id = await saveFee(admin, { ...destroyed, billing: "mensual", erssan: true }, true)
    expect(await getDb().select().from(fees).where(eq(fees.id, id))).toMatchObject([{ billing: "aparte", erssan: false, moment: "medidor" }])
  })
})
