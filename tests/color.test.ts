import { describe, expect, it } from "vitest"
import { contrast, themeColors } from "@/lib/domain/color"

describe("color de la junta", () => {
  it("mide el contraste como las pautas de accesibilidad", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5)
    expect(contrast("#ffffff", "#ffffff")).toBe(1)
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2)
  })
  it("el de la plantilla se usa tal cual, con letras blancas", () => {
    expect(themeColors("#087f78")).toEqual({ primary: "#087f78", foreground: "#ffffff", ink: "#087f78" })
  })
  it("sobre un color claro las letras van oscuras, y para escribir sobre blanco se oscurece", () => {
    const { primary, foreground, ink } = themeColors("#ffd400")
    expect(primary).toBe("#ffd400")
    expect(contrast(foreground, primary)).toBeGreaterThan(4.6)
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.6)
    expect(ink).not.toBe("#000000")
  })
  it("cualquier color deja leer los botones y los enlaces", () => {
    for (let red = 0; red <= 255; red += 51) for (let green = 0; green <= 255; green += 51) for (let blue = 0; blue <= 255; blue += 51) {
      const color = `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`, { foreground, ink } = themeColors(color)
      expect(contrast(foreground, color), color).toBeGreaterThanOrEqual(4.4)
      expect(contrast(ink, "#ffffff"), color).toBeGreaterThanOrEqual(4.6)
    }
  })
})
