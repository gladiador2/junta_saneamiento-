import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { AppError } from "@/lib/errors"

const ALGORITHM = "aes-256-gcm", VERSION = "v1"

function key() {
  const bytes = Buffer.from(process.env.CLAVE_SECRETOS ?? "", "base64")
  if (bytes.length !== 32) throw new AppError("Falta CLAVE_SECRETOS en el servidor, o no son 32 bytes en base64: sin ella no se guardan el certificado ni el CSC. Está explicado en .env.example")
  return bytes
}

/** Cifra un secreto para guardarlo en la base. La clave está solo en el servidor: con una copia de la base no se lo puede leer. */
export function seal(text: string) {
  const nonce = randomBytes(12), cipher = createCipheriv(ALGORITHM, key(), nonce)
  const content = Buffer.concat([cipher.update(text, "utf8"), cipher.final()])
  return [VERSION, ...[nonce, cipher.getAuthTag(), content].map((part) => part.toString("base64url"))].join(".")
}

export function unseal(sealed: string) {
  const [version, nonce, tag, content] = sealed.split("."), secret = key()
  try {
    if (version !== VERSION) throw new Error("Formato desconocido")
    const decipher = createDecipheriv(ALGORITHM, secret, Buffer.from(nonce, "base64url"))
    decipher.setAuthTag(Buffer.from(tag, "base64url"))
    return Buffer.concat([decipher.update(Buffer.from(content, "base64url")), decipher.final()]).toString("utf8")
  } catch {
    throw new AppError("No se pudo abrir el certificado guardado: CLAVE_SECRETOS no es la misma con la que se cargó. Reponé la de antes o volvé a cargar el certificado y el CSC en Ajustes")
  }
}
