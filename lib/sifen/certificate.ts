import forge from "node-forge"
import { AppError } from "@/lib/errors"

export type SifenConfig = { p12: string; password: string; cscId: string; csc: string; production: boolean }
type Stored = Pick<SifenConfig, "p12" | "password">

export function readCertificate({ p12, password }: Stored) {
  let store: forge.pkcs12.Pkcs12Pfx
  try {
    store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(p12)), password)
  } catch {
    throw new AppError("No se pudo abrir el certificado: revisá el archivo y la contraseña")
  }
  const bags = (type: string) => store.getBags({ bagType: type })[type] ?? []
  const key = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)][0]?.key as forge.pki.rsa.PrivateKey | undefined
  // El archivo suele traer también la cadena de la autoridad: se busca el que corresponde a la clave
  const certificate = bags(forge.pki.oids.certBag).map((bag) => bag.cert).find((cert) => key && (cert?.publicKey as forge.pki.rsa.PublicKey | undefined)?.n.equals(key.n))
  if (!key || !certificate) throw new AppError("El certificado no contiene la clave privada")
  return { key: forge.pki.privateKeyToPem(key), pem: forge.pki.certificateToPem(certificate), certificate }
}

export function openCertificate(config: Stored) {
  const { key, pem, certificate } = readCertificate(config)
  const now = new Date()
  if (now < certificate.validity.notBefore || now > certificate.validity.notAfter) throw new AppError("El certificado de firma está vencido o todavía no es válido")
  return { key, certificate: pem }
}

export type CertificateInfo = { owner: string; issuer: string; until: Date; daysLeft: number } | { error: string }

/** Datos del certificado cargado, para avisar antes de que venza. */
export function certificateInfo(config: Stored): CertificateInfo {
  try {
    const { certificate } = readCertificate(config)
    const until = certificate.validity.notAfter
    const name = (entity: typeof certificate.subject) => String(entity.getField("CN")?.value ?? "Sin nombre")
    return { owner: name(certificate.subject), issuer: name(certificate.issuer), until, daysLeft: Math.floor((until.getTime() - Date.now()) / 86_400_000) }
  } catch (error) {
    return { error: error instanceof AppError ? error.message : "No se pudo leer el certificado" }
  }
}
