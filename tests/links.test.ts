import { expect, it } from "vitest"
import { hrefWith, whatsapp } from "@/lib/domain/links"

it("un celular escrito como sea abre WhatsApp con el código de Paraguay", () => {
  for (const phone of ["0981 123 456", "0981123456", "981-123-456", "+595 981 123 456", "595981123456"]) expect(whatsapp(phone), phone).toBe("https://wa.me/595981123456")
  expect(whatsapp("0981 123 456", "Hola: son Gs. 1.000 & más")).toBe("https://wa.me/595981123456?text=Hola%3A%20son%20Gs.%201.000%20%26%20m%C3%A1s")
})
it("un teléfono fijo o vacío no ofrece WhatsApp, y uno de otro país se respeta", () => {
  for (const phone of ["", "021 000 000", "0521 200 300", "123"]) expect(whatsapp(phone), phone).toBeNull()
  expect(whatsapp("+54 9 11 5555 4444")).toBe("https://wa.me/5491155554444")
})
it("una dirección lleva solo los parámetros que tienen algo", () => {
  expect(hrefWith("/socios", { buscar: "Peña & hijos", zona: null, estado: "", pagina: 2, ver: undefined })).toBe("/socios?buscar=Pe%C3%B1a+%26+hijos&pagina=2")
  expect(hrefWith("/socios", {})).toBe("/socios")
})
