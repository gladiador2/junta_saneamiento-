import { describe, expect, it } from "vitest"
import { toCsv } from "@/lib/domain/csv"
import { MAX_MEMBERS, readMembers, readMeters } from "@/lib/domain/imports"
import { decodeSheet, parseAmount, parseDay, splitRows, type SheetProblem } from "@/lib/domain/sheet"

const sheet = (...lines: string[]) => lines.join("\n")
const texts = ({ problems }: { problems: SheetProblem[] }) => problems.map(({ row, text }) => `${row}: ${text}`)

describe("celdas de una planilla", () => {
  it("lee lo que se pega desde Excel y los CSV con punto y coma o coma", () => {
    expect(splitRows("Cuenta\tNombre\r\n1\tAna")).toEqual([["Cuenta", "Nombre"], ["1", "Ana"]])
    expect(splitRows("Cuenta;Nombre\n1;Benítez, Ana\n")).toEqual([["Cuenta", "Nombre"], ["1", "Benítez, Ana"]])
    expect(splitRows("Cuenta,Nombre\n1,Ana")).toEqual([["Cuenta", "Nombre"], ["1", "Ana"]])
  })
  it("respeta las celdas entre comillas, con el separador, comillas o saltos de línea adentro", () => {
    expect(splitRows('Cuenta;Nombre;Deuda\n1;"Almacén ""La Paz"" ; Suc. 2";500\n2;"Dos\nrenglones";600')).toEqual([["Cuenta", "Nombre", "Deuda"], ["1", 'Almacén "La Paz" ; Suc. 2', "500"], ["2", "Dos\nrenglones", "600"]])
    expect(splitRows('Cuenta\tDirección\n1\tCaño 1/2"\n2\t"El Triunfo" 500')).toEqual([["Cuenta", "Dirección"], ["1", 'Caño 1/2"'], ["2", '"El Triunfo" 500']])
  })
  it("entiende los archivos de Excel en español, los de UTF-8 y los de texto Unicode", () => {
    expect(decodeSheet(Uint8Array.from([0x54, 0x65, 0x6c, 0xe9, 0x66]))).toBe("Teléf")
    expect(decodeSheet(new TextEncoder().encode("\uFEFFTeléfono"))).toBe("Teléfono")
    expect(decodeSheet(Uint8Array.from([0xff, 0xfe, 0x43, 0x00, 0xf3, 0x00]))).toBe("Có")
  })
  it("avisa si el archivo es un libro de Excel y no una planilla de texto", () => {
    expect(decodeSheet(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toBeNull()
    expect(decodeSheet(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]))).toBeNull()
  })
  it.each([["12500", 12_500], ["12.500", 12_500], ["12,500", 12_500], ["Gs. 12.500", 12_500], ["₲ 1.250.000", 1_250_000], ["12.500,00", 12_500], ["0,5", 0.5], ["0", 0]])("el importe «%s»", (text, value) => { expect(parseAmount(text)).toBe(value) })
  it.each(["", "doce", "-500", "1.25.000", "12 mil", "########"])("no adivina el importe «%s»", (text) => { expect(parseAmount(text)).toBeNull() })
  it.each([["15/11/2026", "2026-11-15"], ["5/1/26", "2026-01-05"], ["05-01-2026", "2026-01-05"], ["15.11.2026", "2026-11-15"], ["2026-11-15", "2026-11-15"]])("la fecha «%s»", (text, day) => { expect(parseDay(text)).toBe(day) })
  it.each(["31/02/2026", "11/15/2026", "noviembre", "46341", ""])("no adivina la fecha «%s»", (text) => { expect(parseDay(text)).toBeNull() })
})

const nobody = { ruc: null, dv: null, identityType: null, identity: null }

describe("planilla de socios", () => {
  it("reconoce las columnas por su título, en cualquier orden y sin importar los acentos", () => {
    const { rows, problems, ignored } = readMembers(sheet(
      "NOMBRE Y APELLIDO\tN.º de cuenta\tC.I. / RUC\tCelular\tE-mail\tDirección\tReferencia\tBarrio\tPlan\tMedidor N.º\tÚltima lectura\tFecha de lectura\tSaldo anterior\tVencimiento\tTasa ERSSAN\tTipo de socio\tObservación",
      "Ana  Benítez\tSC-0012\t1.234.567\t981555123\tana@ejemplo.com\tCalle 1\tPortón verde\tSan Miguel\tFamiliar\tAQU-1\t1.250\t15/11/2026\tGs. 85.000\t10/11/2026\t1.700\tPersona física\tpaga siempre",
    ))
    expect(problems).toEqual([])
    expect(rows).toEqual([{
      row: 2, number: 12, name: "Ana Benítez", document: { ...nobody, identityType: 1, identity: "1234567" }, kind: "fisica", phone: "0981555123", email: "ana@ejemplo.com", address: "Calle 1", reference: "Portón verde", zone: "San Miguel", plan: "Familiar",
      meterNumber: "AQU-1", reading: 1_250, readOn: "2026-11-15", status: "activa", debt: 85_000, dueOn: "2026-11-10", erssan: 1_700, favor: 0,
    }])
    expect(ignored).toEqual(["Observación"])
  })
  it("lo vacío, los guiones y los «s/n» no dicen nada, y los renglones vacíos no pierden la cuenta", () => {
    const { rows, problems } = readMembers(sheet("Cuenta;Nombre;Cédula;Teléfono;Zona;Plan;Medidor;Lectura;Deuda;A favor;Estado", "", "1;Ana Benítez;-;s/n;;Sin medidor;S/N;;0;;", ";;;;;;;;;;", "0002;Luis Ríos;80012345-0;;Centro;Sin medidor;;;;12.000;CORTADA"))
    expect(problems).toEqual([])
    expect(rows).toMatchObject([
      { row: 3, number: 1, document: nobody, phone: "", zone: "", meterNumber: "", reading: null, readOn: null, debt: 0, dueOn: null, erssan: 0, favor: 0, status: "activa" },
      { row: 5, number: 2, document: { ruc: "80012345", dv: 0 }, zone: "Centro", favor: 12_000, status: "cortada" },
    ])
  })
  it("el nombre y el apellido pueden venir separados", () => {
    expect(readMembers(sheet("Cuenta\tNombres\tApellidos\tPlan", "1\tAna María\tBenítez\tFamiliar")).rows[0].name).toBe("Ana María Benítez")
  })
  it("sin las columnas que hacen falta, o con dos para lo mismo, no sigue", () => {
    expect(texts(readMembers("Nombre;Dirección\nAna;Calle 1"))).toEqual([expect.stringMatching(/^1: .*Cuenta.*1, 2, 3/), expect.stringMatching(/^1: .*Plan/)])
    expect(texts(readMembers(""))).toEqual([expect.stringContaining("Cuenta"), expect.stringContaining("Nombre"), expect.stringContaining("Plan")])
    expect(texts(readMembers("Cuenta;Nombre;Plan;Deuda;Saldo\n1;Ana;Familiar;1;2"))).toEqual([expect.stringMatching(/«Deuda».*«Saldo»/)])
    expect(texts(readMembers("Cuenta;Nombre;Plan\n;;"))).toEqual([expect.stringContaining("ningún socio")])
    expect(texts(readMembers(sheet("Cuenta;Nombre;Plan", ...Array.from({ length: MAX_MEMBERS + 1 }, (_, at) => `${at + 1};Ana;Familiar`))))).toEqual([expect.stringMatching(/1\.501.*1\.500/)])
  })
  it("dice en qué fila está cada problema", () => {
    const { rows, problems } = readMembers(sheet(
      "Cuenta;Nombre;Documento;Teléfono;Correo;Plan;Medidor;Lectura;Fecha de lectura;Deuda;Tasa;Vence;A favor;Estado",
      ";Sin cuenta;;;;Familiar;;;;;;;;", "2;Al;;;;Familiar;;;;;;;;", "3;Sin plan;;;;;;;;;;;;", "4;RUC mal;80012345-9;;;Familiar;;;;;;;;", "5;RUC sin dígito;80012345;;;Familiar;;;;;;;;", "6;Teléfono mal;;Juan;;Familiar;;;;;;;;",
      "7;Correo mal;;;ana@;Familiar;;;;;;;;", "8;Medidor largo;;;;Familiar;1,23E+11;;;;;;;", "9;Con litros;;;;Familiar;M9;234,567;;;;;;", "10;Fecha mal;;;;Familiar;M10;5;31/02/2026;;;;;", "11;Deuda mal;;;;Familiar;;;;-5.000;;;;",
      "12;Tasa de más;;;;Familiar;;;;1.000;2.000;;;", "13;Las dos cosas;;;;Familiar;;;;1.000;;;500;", "14;Estado raro;;;;Familiar;;;;;;;;De baja", "2;Repetida;;;;Familiar;;;;;;;;", "16;Mismo medidor;;;;Familiar;M9;5;;;;;;", "mil;Cuenta mal;;;;Familiar;;;;;;;;",
    ))
    expect(problems.map(({ row, text }) => `${row}: ${text}`)).toEqual([
      expect.stringMatching(/^2: .*cuenta/), expect.stringMatching(/^3: .*nombre.*«Al»/), expect.stringMatching(/^4: .*plan/), expect.stringMatching(/^5: .*RUC.*80012345-9.*verificador/), expect.stringMatching(/^6: .*80012345.*dígito verificador/), expect.stringMatching(/^7: .*teléfono.*Juan/),
      expect.stringMatching(/^8: .*correo.*ana@/), expect.stringMatching(/^9: .*medidor.*1,23E\+11.*texto/), expect.stringMatching(/^10: .*lectura.*234,567.*sin decimales/), expect.stringMatching(/^11: .*fecha.*31\/02\/2026/), expect.stringMatching(/^12: .*deuda.*-5\.000/),
      expect.stringMatching(/^13: .*tasa.*mayor/), expect.stringMatching(/^14: .*a favor/), expect.stringMatching(/^15: .*estado.*De baja/), expect.stringMatching(/^16: .*cuenta 2.*fila 3/), expect.stringMatching(/^17: .*M9.*fila 10/), expect.stringMatching(/^18: .*cuenta.*mil/),
    ])
    expect(rows.map((row) => row.row)).toEqual([])
  })
  it("un documento repetido es el mismo socio con otra conexión, salvo que el nombre sea otro", () => {
    const same = readMembers(sheet("Cuenta;Nombre;Cédula;Plan", "1;Ana Benítez;1234567;Familiar", "2;ANA BENITEZ;1.234.567;Familiar"))
    expect(same.problems).toEqual([])
    expect(texts(readMembers(sheet("Cuenta;Nombre;Cédula;Plan", "1;Ana Benítez;1234567;Familiar", "2;Luis Ríos;1.234.567;Familiar")))).toEqual([expect.stringMatching(/^3: .*1234567.*Ana Benítez.*fila 2/)])
  })
  it("vuelve a leer lo que el sistema exporta, con los códigos protegidos", () => {
    const file = toCsv([["Cuenta", "Nombre", "Documento", "Teléfono", "Plan", "Medidor", "Lectura"], [{ exact: "SC-0007" }, "=Raro", { exact: "80012345-0" }, { exact: "+595 981 555 123" }, "Familiar", { exact: "000123" }, 45]])
    expect(readMembers(file)).toMatchObject({ problems: [], rows: [{ number: 7, name: "=Raro", document: { ruc: "80012345" }, phone: "+595 981 555 123", meterNumber: "000123", reading: 45 }] })
  })
})

describe("planilla de lecturas", () => {
  it("toma la lectura actual y saltea a quien no se leyó", () => {
    expect(readMeters(sheet("Cuenta;Socio;Medidor;Lectura anterior;Lectura actual", "SC-0001;Ana;AQU-1;1.250;1.268", "2;Luis;AQU-2;300;", "3;Eva;AQU-3;12;15"))).toEqual({ problems: [], rows: [{ row: 2, number: 1, meterNumber: "AQU-1", reading: 1_268 }, { row: 4, number: 3, meterNumber: "AQU-3", reading: 15 }] })
  })
  it("alcanza con la cuenta o con el medidor", () => {
    expect(readMeters("Medidor\tLectura\nAQU-1\t20").rows).toEqual([{ row: 2, number: null, meterNumber: "AQU-1", reading: 20 }])
    expect(readMeters("Cuenta\tLectura\n1\t20").rows).toEqual([{ row: 2, number: 1, meterNumber: "", reading: 20 }])
    expect(texts(readMeters("Socio\tLectura\nAna\t20"))).toEqual([expect.stringMatching(/Cuenta.*Medidor/)])
    expect(texts(readMeters("Cuenta\tLectura anterior\n1\t20"))).toEqual([expect.stringContaining("«Lectura actual»")])
    expect(texts(readMeters("Cuenta\tLectura\n1\t"))).toEqual([expect.stringContaining("ninguna lectura")])
  })
  it("dice en qué fila está cada problema", () => {
    expect(texts(readMeters(sheet("Cuenta;Medidor;Lectura", ";;20", "2;;veinte", "3;;12,5", "4;;20", "4;;21", ";M1;5", "7;M1;5")))).toEqual([
      expect.stringMatching(/^2: .*cuenta/), expect.stringMatching(/^3: .*veinte/), expect.stringMatching(/^4: .*12,5.*sin decimales/), expect.stringMatching(/^6: .*cuenta 4.*fila 5/), expect.stringMatching(/^8: .*M1.*fila 7/),
    ])
  })
})
