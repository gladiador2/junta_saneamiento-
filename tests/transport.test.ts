import { createServer, type Server } from "node:https"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { openCertificate, type SifenConfig } from "@/lib/sifen/certificate"
import { post, SifenUnavailable } from "@/lib/sifen/transport"
import { testCertificate } from "./certificate"
import { at, TODAY } from "./clock"

/** Un servidor propio en el lugar del de la DNIT. `cuts`: cuántos pedidos corta después de recibirlos, como ella cuando se abren varias conexiones a la vez. */
const dnit = { cuts: 0, status: 200, reply: "", received: [] as string[], pauses: [] as number[] }
let server: Server, config: SifenConfig
vi.mock("node:https", async (original) => {
  const https = await original<typeof import("node:https")>()
  const local = (url: string) => url.replace(/^https:\/\/sifen(-test)?\.set\.gov\.py/, `https://127.0.0.1:${(server.address() as AddressInfo).port}`)
  return { ...https, request: (url: string, options: object, onReply: never) => https.request(local(url), { ...options, rejectUnauthorized: false }, onReply) }
})
vi.mock("node:timers/promises", async (original) => ({ ...(await original<object>()), setTimeout: async (ms: number) => { dnit.pauses.push(ms) } }))

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: at(TODAY) })
  config = { ...testCertificate(), cscId: "1", csc: "x", production: false }
  const { key, certificate } = openCertificate(config)
  server = createServer({ key, cert: certificate }, async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    dnit.received.push(`${request.url} ${body}`)
    if (dnit.cuts-- > 0) request.socket.destroy()
    else { response.statusCode = dnit.status; response.end(dnit.reply) }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
})
afterAll(() => { server.closeAllConnections(); server.close(); vi.useRealTimers() })
beforeEach(() => { Object.assign(dnit, { cuts: 0, status: 200, reply: "<env:Envelope>listo</env:Envelope>", received: [], pauses: [] }) })

it("si la DNIT corta la conexión, vuelve a pedir lo mismo después de una pausa", async () => {
  dnit.cuts = 2
  expect(await post("event", "<pedido/>", config)).toContain("listo")
  expect(dnit.received).toHaveLength(3)
  expect(new Set(dnit.received).size).toBe(1)
  expect(dnit.received[0]).toMatch(/^\/de\/ws\/eventos\/evento\.wsdl .*<pedido\/>/)
  expect(dnit.pauses).toHaveLength(2)
})
it("si la sigue cortando, avisa que no hubo respuesta", async () => {
  dnit.cuts = 100
  await expect(post("document", "<pedido/>", config)).rejects.toThrow(new SifenUnavailable("No hubo respuesta de SIFEN (ECONNRESET)"))
  expect(dnit.received).toHaveLength(4)
})
it("los pedidos que coincidieron no vuelven a coincidir", async () => {
  dnit.cuts = 6
  await Promise.all(Array.from({ length: 6 }, () => post("document", "<pedido/>", config)))
  expect(new Set(dnit.pauses).size).toBe(6)
})
it("un rechazo con sobre SOAP vale aunque llegue con código de error; otra cosa no se repite", async () => {
  dnit.status = 500
  expect(await post("document", "<pedido/>", config)).toContain("listo")
  Object.assign(dnit, { status: 503, reply: "<html>mantenimiento</html>", received: [] })
  await expect(post("document", "<pedido/>", config)).rejects.toThrow(/^SIFEN respondió algo inesperado \(HTTP 503\)$/)
  expect(dnit.received).toHaveLength(1)
})
it("si la DNIT desvía el pedido, manda a mirar su semáforo: contesta lo mismo con el servicio caído que sin reconocer el certificado", async () => {
  Object.assign(dnit, { status: 302, reply: "" })
  const notice = (services: string) => new SifenUnavailable(`La DNIT no está atendiendo o no reconoce el certificado (HTTP 302). Para saber cuál de las dos, mirá su semáforo, semaforo-sifen.dnit.gov.py/semaforo: si los servicios de ${services} están en verde, es el certificado`)
  await expect(post("document", "<pedido/>", config)).rejects.toThrow(notice("Test"))
  await expect(post("document", "<pedido/>", { ...config, production: true })).rejects.toThrow(notice("Producción"))
  expect(dnit.received).toHaveLength(2)
})
