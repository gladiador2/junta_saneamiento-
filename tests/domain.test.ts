import { describe, expect, it } from "vitest"
import { agoText } from "@/lib/domain/dates"
import { buildCdc, cancelBlocker, documentSteps, mod11, parseRuc, spacedCdc } from "@/lib/domain/fiscal"
import { identification, identify, identityFields, NO_IDENTITY, RUC } from "@/lib/domain/identity"
import { counted, CREDIT_NOTE, DEBIT_NOTE, INVOICE, readingsLeft } from "@/lib/domain/labels"
import { axisTicks, compactGs, formatGs, formatM3, formatPercent, includedVat, percentOf, share, withVat } from "@/lib/domain/money"
import { daysRange, followingPeriod, isPeriod, monthDays, monthsBetween, periodName, periodsBetween, shiftPeriod, shortPeriod, startingPeriod } from "@/lib/domain/periods"
import { amountInWords } from "@/lib/domain/words"

describe("períodos", () => {
  it("se escriben con el nombre del mes", () => {
    expect(periodName("2026-12")).toBe("Diciembre 2026")
    expect(shortPeriod("2026-01")).toBe("ene 26")
  })
  it("se corren de a meses, también al cambiar de año", () => {
    expect(shiftPeriod("2026-12", 1)).toBe("2027-01")
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12")
    expect(shiftPeriod("2026-03", -15)).toBe("2024-12")
    expect(monthsBetween("2026-11", "2027-02")).toBe(3)
  })
  it("se listan con las dos puntas", () => {
    expect(periodsBetween("2026-11", "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"])
    expect(periodsBetween("2027-01", "2026-11")).toEqual([])
  })
  it("dicen cómo va la carga de lecturas, también donde nadie tiene medidor", () => {
    expect(readingsLeft({ read: 3, total: 10 })).toBe("Faltan 7 de 10")
    expect(readingsLeft({ read: 9, total: 10 })).toBe("Falta 1 de 10")
    expect(readingsLeft({ read: 10, total: 10 })).toBe("Todos los medidores leídos")
    expect(readingsLeft({ read: 0, total: 0 })).toBe("No hay medidores que leer")
  })
  it("conocen sus días, incluso en un año bisiesto", () => {
    expect(monthDays("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    // Lo que se carga antes de abrir el primer mes vale desde el más viejo con el que se puede empezar
    expect(startingPeriod(undefined, "2027-01-05")).toBe("2026-12")
    expect(startingPeriod("2026-10", "2027-01-05")).toBe("2026-10")
    expect(daysRange("2026-12-01", "2026-12-31")).toBe("del 01/12/2026 al 31/12/2026")
  })
  it("el período siguiente sigue con los mismos días de corte", () => {
    expect(followingPeriod({ period: "2026-12", endsOn: "2026-12-31" })).toEqual({ period: "2027-01", startsOn: "2027-01-01", endsOn: "2027-01-31" })
    expect(followingPeriod({ period: "2027-02", endsOn: "2027-02-28" })).toEqual({ period: "2027-03", startsOn: "2027-03-01", endsOn: "2027-03-31" })
    expect(followingPeriod({ period: "2026-12", endsOn: "2026-12-20" })).toEqual({ period: "2027-01", startsOn: "2026-12-21", endsOn: "2027-01-20" })
    expect(followingPeriod({ period: "2027-01", endsOn: "2027-01-30" })).toEqual({ period: "2027-02", startsOn: "2027-01-31", endsOn: "2027-02-28" })
  })
  it("lo que no es un mes se rechaza", () => {
    expect(["2026-12", "2026-13", "2026-1", "26-12", "", undefined].map(isPeriod)).toEqual([true, false, false, false, false, false])
  })
})

describe("fechas", () => {
  it("hace cuánto pasó algo, para la actividad reciente", () => {
    const ago = (text: string) => agoText(new Date(`${text}-03:00`), new Date("2026-12-26T15:00:00-03:00"))
    expect(["2026-12-26T14:59:40", "2026-12-26T14:52:00", "2026-12-26T09:10:00", "2026-12-25T23:50:00", "2026-12-24T23:50:00", "2025-12-12T10:00:00"].map(ago)).toEqual(["Recién", "Hace 8 min", "Hace 5 h", "Ayer", "24/12", "12/12/2025"])
  })
})

describe("importes", () => {
  it("lo que se cuenta lleva puntos de miles", () => {
    expect([counted(1, "socio", "socios"), counted(1_500, "socio", "socios")]).toEqual(["1 socio", "1.500 socios"])
  })
  it("se escriben como en Paraguay", () => {
    expect(formatGs(1_250_000)).toBe("1.250.000")
    expect(formatGs(-0)).toBe("0")
    expect(formatM3(1_200)).toBe("1.200 m³")
  })
  it("en el eje de un gráfico van abreviados, todos con la misma unidad", () => {
    expect([0, 5_000_000, 12_500_000].map((amount) => compactGs(amount, 24_860_000))).toEqual(["0", "5 M", "12,5 M"])
    expect([0, 250_000, 750_000].map((amount) => compactGs(amount, 1_000_000))).toEqual(["0", "0,25 M", "0,75 M"])
    expect([0, 150_000].map((amount) => compactGs(amount, 600_000))).toEqual(["0", "150 mil"])
    expect(axisTicks(2_800_000)).toEqual([0, 1_000_000, 2_000_000, 3_000_000])
    expect(axisTicks(18_420_500)).toEqual([0, 5_000_000, 10_000_000, 15_000_000, 20_000_000])
    expect(axisTicks(10_000_000)).toEqual([0, 2_500_000, 5_000_000, 7_500_000, 10_000_000])
    expect(axisTicks(0)).toEqual([0, 1])
  })
  it("los porcentajes se guardan en centésimas", () => {
    expect([200, 175, 1_850].map(formatPercent)).toEqual(["2 %", "1,75 %", "18,5 %"])
    expect(share(40_453, 200)).toBe(809)
    expect(percentOf(1, 3)).toBe("33,3 %")
    expect(percentOf(5, 0)).toBe("0 %")
  })
  it("el IVA se saca de adentro del precio o se le suma", () => {
    expect(includedVat(33_000)).toBe(3_000)
    expect(withVat(30_000)).toBe(33_000)
    expect(withVat(2_505)).toBe(2_756)
  })
  it("se escriben en letras para el recibo", () => {
    expect(amountInWords(41_262)).toBe("cuarenta y un mil doscientos sesenta y dos guaraníes")
  })
})

describe("documentos", () => {
  it("comprueba el dígito verificador del RUC", () => {
    expect(mod11("80012345")).toBe(0)
    expect(parseRuc("80.012.345-0")).toEqual({ number: "80012345", dv: 0 })
    expect(parseRuc("80012345-1")).toBeNull()
  })
  it("un socio puede tener RUC, cédula, un documento extranjero o ninguno", () => {
    expect(identify(RUC, "80012345-0")).toEqual({ ruc: "80012345", dv: 0, identityType: null, identity: null })
    expect(identify(1, "1.234.567")).toEqual({ ruc: null, dv: null, identityType: 1, identity: "1234567" })
    expect(identify(1, "AB123456")).toBeNull()
    expect(identify(2, "ab-123456")).toMatchObject({ identityType: 2, identity: "AB123456" })
    const nobody = identify(NO_IDENTITY, "lo que sea")!
    expect(identification(nobody)).toBe("Sin documento")
    expect(identityFields(nobody)).toEqual({ type: NO_IDENTITY, number: "" })
    expect(identityFields(identify(RUC, "80012345-0")!)).toEqual({ type: RUC, number: "80012345-0" })
  })
  it("arma el CDC de 44 cifras con su dígito verificador", () => {
    const cdc = buildCdc({ documentType: 1, ruc: "80012345", dv: 0, establishment: "001", point: "001", number: 123, taxpayerType: 2, date: "20261226", emissionType: 1, securityCode: "123456789" })
    expect(cdc).toHaveLength(44)
    expect(mod11(cdc.slice(0, 43))).toBe(Number(cdc[43]))
    expect(spacedCdc("012345678")).toBe("0123 4567 8")
  })
  it("lo que se puede hacer con uno depende de en qué quedó con la DNIT", () => {
    const now = new Date("2027-03-01T12:00:00Z"), ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
    const stand = { documentType: INVOICE, status: "aprobado" as const, sentAt: ago(11), approvedAt: ago(10), identified: true, creditable: true, notes: [] }
    const steps = (values: Partial<Parameters<typeof documentSteps>[0]>) => documentSteps({ ...stand, ...values }, now)
    expect(steps({})).toEqual(["cancelar", "credito", "debito"])
    // Pasadas las 48 horas, o con una nota encima, solo se corrige con notas
    expect(steps({ approvedAt: ago(49) })).toEqual(["credito", "debito"])
    expect(steps({ notes: [{ documentType: DEBIT_NOTE, status: "aprobado", establishment: "001", point: "001", number: 1 }] })).toEqual(["credito", "debito"])
    expect(steps({ creditable: false, approvedAt: ago(49) })).toEqual(["debito"])
    expect(steps({ identified: false, approvedAt: ago(49) })).toEqual(["nominar", "credito", "debito"])
    // Una nota de débito tiene 168 horas; una de crédito no se cancela
    expect(steps({ documentType: DEBIT_NOTE, approvedAt: ago(160) })).toEqual(["cancelar"])
    expect(steps({ documentType: DEBIT_NOTE, approvedAt: ago(170) })).toEqual([])
    expect(steps({ documentType: CREDIT_NOTE, identified: false })).toEqual([])
    // Mientras no haya salido se anula; con un intento sin respuesta puede que la DNIT ya la tenga
    expect(steps({ status: "pendiente", sentAt: null, approvedAt: null })).toEqual(["enviar", "anular", "credito", "debito"])
    expect(steps({ status: "pendiente", approvedAt: null })).toEqual(["enviar", "credito", "debito"])
    expect(steps({ status: "enviado", approvedAt: null })).toEqual(["consultar", "credito", "debito"])
    expect(steps({ status: "rechazado", approvedAt: null })).toEqual(["corregir", "anular"])
    // El número de una que nunca se aprobó hay que informarlo
    expect(steps({ status: "cancelado", approvedAt: null })).toEqual(["inutilizar"])
    expect(steps({ status: "cancelado" })).toEqual([])
    expect(steps({ status: "inutilizado", approvedAt: null })).toEqual([])
  })
  it("una factura con notas no se cancela sin ocuparse antes de ellas", () => {
    const note = { establishment: "001", point: "001", number: 7, status: "aprobado" as const }
    expect(cancelBlocker([])).toBeNull()
    expect(cancelBlocker([{ ...note, documentType: CREDIT_NOTE, status: "cancelado" }])).toBeNull()
    expect(cancelBlocker([{ ...note, documentType: CREDIT_NOTE }])).toContain("ya no se cancela")
    expect(cancelBlocker([{ ...note, documentType: DEBIT_NOTE }])).toContain("001-001-0000007")
  })
})
