import { asc, eq } from "drizzle-orm"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { cutoffNotices, documentLines, fees, receivables, serviceEvents } from "@/lib/db/schema"
import { INVOICE } from "@/lib/domain/labels"
import { annulDocument } from "@/lib/services/annulment"
import { issueBills, previewBills } from "@/lib/services/billing"
import { saveFee } from "@/lib/services/catalog"
import { cutService, issueNotices, listCutoffs } from "@/lib/services/cutoffs"
import { getDocument, listDocuments } from "@/lib/services/document-queries"
import { addOpening } from "@/lib/services/openings"
import { accountStatement } from "@/lib/services/payments"
import { debtOf, openDebts } from "@/lib/services/receivables"
import { finesOf, lastOf, pay, separate, useFine } from "./bills"
import { balance } from "./books"
import { admin, at, base, connect, open, setSettings, useBoard } from "./helpers"

useBoard()
beforeEach(() => setSettings({ lateRate: 0 }))

/** Emite un mes y devuelve lo que pasó. La cuota fija son 35.700 con su tasa. */
const issue = async (connectionId: number, period: string, on: string, dueOn: string) => {
  await open(period).catch(() => {})
  const result = await issueBills(admin, { period, connectionIds: [connectionId], dueOn, issuedAt: at(on) }, true)
  expect(result.skipped).toEqual([])
  return result
}
const linesOf = async (documentId: number) => (await getDb().select().from(documentLines).where(eq(documentLines.documentId, documentId)).orderBy(asc(documentLines.id))).map((line) => [line.description, line.total])

/** Diciembre quedó impago: venció el 15 de enero */
const lateMember = async () => {
  const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
  await issue(connectionId, "2026-12", "2026-12-31", "2027-01-15")
  return connectionId
}

describe("la multa por cada falta de pago", () => {
  it("sale en su propia factura junto con la del mes, y entra en el total a pagar que se había mostrado", async () => {
    await useFine()
    const connectionId = await lateMember()
    await open("2027-01")
    const { rows: [row] } = await previewBills({ period: "2027-01", day: "2027-01-31" })
    expect(row).toMatchObject({ total: 35_700, previousBalance: 35_700, fines: 5_000, toPay: 76_400 })

    expect(await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")).toMatchObject({ issued: 1, total: 35_700, fines: 1, finesTotal: 5_000 })
    const [fine, ...others] = await finesOf(connectionId), monthly = await lastOf(connectionId)
    expect(others).toEqual([])
    expect(fine).toMatchObject({ withPeriod: "2027-01", dueOn: "2027-02-15", total: 5_000, purpose: "aparte" })
    expect(await linesOf(fine.id)).toEqual([["Multa por falta de pago: factura 001-001-0000001", 5_000]])
    expect(monthly).toMatchObject({ period: "2027-01", total: 35_700, previousBalance: 40_700 })
    expect(monthly.total + monthly.previousBalance).toBe(row.toPay)
    // Nunca en la factura del agua (Reglamento de Calidad, art. 77)
    expect((await linesOf(monthly.id)).map(([name]) => name)).toEqual(["Plan Sin medidor, importe fijo", "Tasa ERSSAN (2 %)"])
    expect(await balance("multas")).toBe(-5_000)
  })

  it("dos facturas impagas llevan dos multas en una sola factura, y al mes siguiente solo la que falta", async () => {
    await useFine()
    const connectionId = await lateMember()
    // Diciembre todavía no había vencido
    expect(await issue(connectionId, "2027-01", "2027-01-14", "2027-02-14")).toMatchObject({ fines: 0 })
    expect(await issue(connectionId, "2027-02", "2027-02-28", "2027-03-15")).toMatchObject({ fines: 1, finesTotal: 10_000 })
    expect(await linesOf((await finesOf(connectionId))[0].id)).toEqual([["Multa por falta de pago: factura 001-001-0000001", 5_000], ["Multa por falta de pago: factura 001-001-0000002", 5_000]])
    expect(await issue(connectionId, "2027-03", "2027-03-31", "2027-04-15")).toMatchObject({ fines: 1, finesTotal: 5_000 })
    expect((await finesOf(connectionId)).map((row) => row.total)).toEqual([10_000, 5_000])
  })

  it("volver a emitir el mes no la repite, y anulada tampoco se vuelve a cobrar", async () => {
    await useFine()
    const connectionId = await lateMember()
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    await annulDocument(admin, { documentId: (await lastOf(connectionId)).id, reason: "Mal emitida" })
    expect(await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")).toMatchObject({ fines: 0 })
    expect(await lastOf(connectionId)).toMatchObject({ previousBalance: 40_700 })

    const [fine] = await finesOf(connectionId)
    await annulDocument(admin, { documentId: fine.id, reason: "La comisión la perdonó" })
    expect(await debtOf(connectionId)).toMatchObject({ owed: 71_400 })
    // La de febrero cobra la de enero, no otra vez la de diciembre
    expect(await issue(connectionId, "2027-02", "2027-02-28", "2027-03-15")).toMatchObject({ fines: 1, finesTotal: 5_000 })
    expect(await linesOf((await finesOf(connectionId))[1].id)).toEqual([["Multa por falta de pago: factura 001-001-0000004", 5_000]])
  })

  it("al ponerla en uso, lo que ya estaba vencido queda sin multa", async () => {
    const connectionId = await lateMember()
    // Hoy es 1 de marzo: diciembre venció, y enero todavía no
    await issue(connectionId, "2027-01", "2027-02-28", "2027-03-10")
    const feeId = await useFine()
    expect(await issue(connectionId, "2027-02", "2027-03-31", "2027-04-15")).toMatchObject({ fines: 1, finesTotal: 5_000 })
    expect(await linesOf((await finesOf(connectionId))[0].id)).toEqual([["Multa por falta de pago: factura 001-001-0000002", 5_000]])
    // Cambiarle el importe no perdona nada
    await useFine({ id: feeId, amount: 7_000 }, false)
    expect(await issue(connectionId, "2027-03", "2027-04-30", "2027-05-15")).toMatchObject({ fines: 1, finesTotal: 7_000 })
  })

  it("la factura que la originó no se anula antes que la multa", async () => {
    await useFine()
    const connectionId = await lateMember(), first = await lastOf(connectionId)
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    const [fine] = await finesOf(connectionId)
    await expect(annulDocument(admin, { documentId: first.id, reason: "Error" })).rejects.toThrow("Primero anulá la factura 001-001-0000002: es la multa por no haber pagado esta")
    await annulDocument(admin, { documentId: fine.id, reason: "Error" })
    await annulDocument(admin, { documentId: first.id, reason: "Error" })
  })

  it("un cobro cubre primero el servicio y después la multa que vence el mismo día", async () => {
    await useFine()
    const connectionId = await lateMember()
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    await pay(connectionId, 71_400, "2027-02-10")
    expect((await openDebts(connectionId)).map((debt) => [debt.kind, debt.reference, debt.total - debt.paid])).toEqual([["multa", "Multa 001-001-0000002", 5_000]])
  })

  it("no genera mora: esa corre solo sobre las facturas", async () => {
    await setSettings({ lateRate: 1_800 })
    await useFine()
    const connectionId = await lateMember()
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    const fine = (await getDb().select().from(receivables).where(eq(receivables.kind, "multa")))[0]
    await issue(connectionId, "2027-02", "2027-02-28", "2027-03-15")
    const { detail } = await lastOf(connectionId)
    expect(detail.late).toHaveLength(2)
    expect(detail.late!.map((item) => item.receivableId)).not.toContain(fine.id)
    // Tampoco al cambiar la tasa ni al pagarla tarde
    vi.setSystemTime(at("2027-06-30"))
    await pay(connectionId, 500_000, "2027-06-30")
    expect((await getDb().select().from(receivables).where(eq(receivables.id, fine.id)))[0]).toMatchObject({ paid: 5_000, lateAccrued: 0 })
  })

  it("no la lleva quien pagó antes de la factura siguiente ni quien debe una diferencia que no se puede pagar en efectivo", async () => {
    await useFine()
    const paid = await lateMember(), little = await lateMember()
    await pay(paid, 35_700, "2027-01-20")
    await pay(little, 35_660, "2027-01-20", "transferencia")
    for (const connectionId of [paid, little]) expect(await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")).toMatchObject({ fines: 0 })
  })
  it("espera a que pasen los días de gracia", async () => {
    await useFine()
    await setSettings({ lateGraceDays: 16 })
    const connectionId = await lateMember()
    expect(await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")).toMatchObject({ fines: 0 })
    expect(await issue(connectionId, "2027-02", "2027-02-28", "2027-03-15")).toMatchObject({ fines: 1, finesTotal: 5_000 })
  })

  it("lo que se debía antes de usar el sistema no la lleva, y sin factura del mes no hay multa", async () => {
    await useFine()
    const connectionId = await connect({ name: "Ana Benítez", planId: base.fixedId })
    await addOpening(admin, { connectionId, kind: "deuda", amount: 90_000, erssan: 0, dueOn: "2026-11-15" }, true)
    expect(await issue(connectionId, "2026-12", "2026-12-31", "2027-01-15")).toMatchObject({ fines: 0 })

    await setSettings({ cutCharge: "nada" })
    await getDb().execute("update connections set status = 'cortada'")
    await open("2027-01")
    expect((await issueBills(admin, { period: "2027-01", connectionIds: [connectionId], dueOn: "2027-02-15", issuedAt: at("2027-01-31") }, true)).issued).toBe(0)
    expect(await finesOf(connectionId)).toEqual([])
  })

  it("ni una multa ni una factura aparte cuentan para el corte: la ley habla de facturas del servicio", async () => {
    await useFine()
    const connectionId = await lateMember()
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    for (let each = 0; each < 3; each++) await separate(connectionId, { dueOn: "2027-03-15" })
    expect(await debtOf(connectionId, undefined, "2027-04-01")).toMatchObject({ invoices: 2, overdue: 71_400 + 5_000 + 150_000 })
    expect((await issueNotices(admin, { connectionIds: [connectionId], day: "2027-04-01" })).skipped[0].reason).toBe("Tiene 2 facturas vencidas y para cortar hacen falta 3")
  })

  it("el aviso de corte pone por separado las facturas que cuentan para cortar y lo demás que debe", async () => {
    await useFine()
    const connectionId = await lateMember(), day = "2027-04-01", others = 10_000 + 50_000
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    await issue(connectionId, "2027-02", "2027-02-28", "2027-03-15")
    await separate(connectionId, { dueOn: "2027-03-15" })
    expect(await listCutoffs({ day })).toMatchObject([{ connectionId, invoices: 3, service: 107_100, overdue: 107_100 + others }])

    expect(await issueNotices(admin, { connectionIds: [connectionId], day })).toMatchObject({ issued: 1 })
    expect(await getDb().select().from(cutoffNotices)).toMatchObject([{ invoices: 3, debt: 107_100, late: 0, others }])
    await cutService(admin, { connectionId, day: "2027-04-16", fees: [] })
    expect((await getDb().select().from(serviceEvents).where(eq(serviceEvents.kind, "corte"))).map((event) => event.note)).toEqual(["Debía Gs. 167.100 en 3 facturas vencidas y otras deudas"])
  })
})

describe("dónde se ve", () => {
  it("la multa y la factura del mes se nombran una a la otra, y el período trae las dos", async () => {
    await useFine()
    const connectionId = await lateMember()
    await issue(connectionId, "2027-01", "2027-01-31", "2027-02-15")
    const [fine] = await finesOf(connectionId), monthly = await lastOf(connectionId)
    expect((await getDocument(monthly.id))!.companion).toMatchObject({ id: fine.id })
    expect((await getDocument(fine.id))!.companion).toMatchObject({ id: monthly.id })
    expect((await listDocuments({ period: "2027-01", type: INVOICE })).rows.map((row) => [row.id, row.withPeriod])).toEqual([[monthly.id, null], [fine.id, "2027-01"]])
    expect((await accountStatement(connectionId)).find((row) => row.documentId === fine.id)).toMatchObject({ fine: true, amount: 5_000 })
  })
})

describe("el arancel", () => {
  it("por falta de pago es siempre una multa, y al ponerlo en uso avisa lo que dice la ley", async () => {
    const service = { fine: false, billing: "mensual" } as object
    await expect(useFine(service, false)).rejects.toThrow(/art\. 84.*asamblea.*ERSSAN/)
    // Apagado o sin importe no se cobra: se puede dejar cargado sin preguntar
    const id = await useFine({ ...service, active: false }, false)
    expect((await getDb().select().from(fees).where(eq(fees.id, id)))[0]).toMatchObject({ fine: true, billing: "aparte", erssan: false, moment: "mora" })
    await expect(useFine({ id }, false)).rejects.toThrow("asamblea")
    await useFine({ id })
    await useFine({ id, amount: 8_000 }, false)
  })
  it("una multa no se propone al cortar ni al reconectar: eso va con la factura del mes", async () => {
    await expect(saveFee(admin, { name: "Multa por reconexión", amount: 9_000, tax: "regimen", erssan: false, billing: "aparte", fine: true, moment: "reconexion", active: true }, true)).rejects.toThrow("art. 77")
  })
})
