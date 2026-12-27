import forge from "node-forge"
import { at, TODAY } from "./clock"

/** Un certificado descartable en formato .p12, en base64. Vence en diez días. */
export function throwawayP12(password: string) {
  const keys = forge.pki.rsa.generateKeyPair(2048)
  const cert = forge.pki.createCertificate(), now = at(TODAY).getTime()
  Object.assign(cert, { publicKey: keys.publicKey, serialNumber: "01", validity: { notBefore: new Date(now - 86_400_000), notAfter: new Date(now + 10 * 86_400_000 + 60_000) } })
  cert.setSubject([{ name: "commonName", value: "Titular de Prueba" }])
  cert.setIssuer([{ name: "commonName", value: "Autoridad" }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.util.encode64(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password)).getBytes())
}

let made: { p12: string; password: string } | undefined
/** El mismo para todo un archivo de pruebas: generar la clave lleva su tiempo. */
export const testCertificate = () => (made ??= { p12: throwawayP12("clave-de-prueba"), password: "clave-de-prueba" })
