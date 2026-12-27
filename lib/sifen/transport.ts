import { request } from "node:https"
import { setTimeout as pause } from "node:timers/promises"
import { AppError } from "@/lib/errors"
import { openCertificate, type SifenConfig } from "./certificate"

/** Para todos los intentos juntos */
const TIMEOUT_MS = 25_000
/**
 * Cuando se le abren varias conexiones a la vez, la DNIT corta una parte: con cinco o seis, la mitad.
 * Visto en su ambiente de prueba: lo cortado no quedó registrado. Se repite tras una pausa al azar, para que no coincidan de nuevo.
 */
const ATTEMPTS = 4, PAUSE_MS = 1_000
const paths = {
  document: "sync/recibe", batch: "async/recibe-lote", event: "eventos/evento",
  queryDocument: "consultas/consulta", queryBatch: "consultas/consulta-lote", queryRuc: "consultas/consulta-ruc",
}
export type Service = keyof typeof paths

/** No hubo respuesta útil: no se sabe si la DNIT procesó el pedido. */
export class SifenUnavailable extends AppError {}

/** Envía un pedido SOAP identificándose con el certificado del contribuyente. */
export async function post(service: Service, body: string, config: SifenConfig): Promise<string> {
  const { key, certificate } = openCertificate(config), signal = AbortSignal.timeout(TIMEOUT_MS)
  const envelope = `<?xml version="1.0" encoding="UTF-8"?><env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope"><env:Header/><env:Body>${body}</env:Body></env:Envelope>`
  const send = () => new Promise<string>((resolve, reject) => {
    const call = request(`https://${config.production ? "sifen" : "sifen-test"}.set.gov.py/de/ws/${paths[service]}.wsdl`, {
      method: "POST", key, cert: certificate, signal,
      headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Length": Buffer.byteLength(envelope), "User-Agent": "junta-saneamiento" },
    }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("error", reject)
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8"), status = `(HTTP ${response.statusCode})`
        // Los rechazos llegan con código HTTP de error y un sobre SOAP válido
        if (/<(\w+:)?Envelope/.test(text)) resolve(text)
        // Visto en su ambiente de prueba: su puerta de entrada contesta 302 a quien no presenta un certificado y, cuando el servicio está caído, a todos
        else reject(new SifenUnavailable(response.statusCode === 302 ? `La DNIT no está atendiendo o no reconoce el certificado ${status}. Para saber cuál de las dos, mirá su semáforo, semaforo-sifen.dnit.gov.py/semaforo: si los servicios de ${config.production ? "Producción" : "Test"} están en verde, es el certificado` : `SIFEN respondió algo inesperado ${status}`))
      })
    })
    call.on("error", reject)
    call.end(envelope)
  })
  for (let attempt = 1; ; attempt++) {
    try {
      return await send()
    } catch (problem) {
      if (problem instanceof AppError) throw problem
      const { name, code, message } = problem as Error & { code?: string }
      if (code !== "ECONNRESET" || attempt === ATTEMPTS) throw new SifenUnavailable(`No hubo respuesta de SIFEN (${name === "AbortError" || name === "TimeoutError" ? "tiempo agotado" : code ?? message})`)
      await pause(Math.random() * PAUSE_MS * attempt)
    }
  }
}
