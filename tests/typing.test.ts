import { describe, expect, it } from "vitest"
import { groupDigits } from "@/lib/domain/typing"

describe("importes mientras se escriben", () => {
  /** La barra marca dónde está el cursor */
  const type = (text: string) => { const { value, caret } = groupDigits(text.replace("|", ""), text.indexOf("|")); return `${value.slice(0, caret)}|${value.slice(caret)}` }

  it("pone los puntos de los miles y deja el cursor donde estaba", () => {
    for (const [typed, shown] of [["|", "|"], ["1|", "1|"], ["1250|", "1.250|"], ["1.2505|", "12.505|"], ["1250000|", "1.250.000|"]]) expect(type(typed)).toBe(shown)
  })
  it("en el medio del número, el cursor queda delante de los mismos dígitos", () => {
    expect(type("15|.000")).toBe("15|.000")
    expect(type("159|.000")).toBe("159|.000")
    expect(type("1594|.000")).toBe("1.594|.000")
    expect(type("|250.000")).toBe("|250.000")
  })
  it("saca lo que no es un número y los ceros de adelante", () => {
    expect(type("Gs. 12a5|")).toBe("125|")
    expect(type("007|")).toBe("7|")
    expect(type("0|")).toBe("0|")
  })
})
