import { createHash } from "node:crypto"
import { SignedXml } from "xml-crypto"
import { openCertificate, type SifenConfig } from "./certificate"

const field = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]
const hex = (text: string) => Buffer.from(text, "utf8").toString("hex")

/** Firma digital de un nodo, ubicada a continuación de él como pide SIFEN. */
export function signNode(xml: string, tag: "DE" | "rEve", id: string | undefined, config: SifenConfig) {
  const { key, certificate } = openCertificate(config)
  if (!id) throw new Error("XML sin identificador")
  const xpath = `//*[local-name(.)='${tag}']`
  const signer = new SignedXml({
    privateKey: key, publicCert: certificate,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    // La DNIT verifica los eventos dentro del sobre SOAP: con la variante inclusiva la firma no le coincide (0141)
    canonicalizationAlgorithm: tag === "rEve" ? "http://www.w3.org/2001/10/xml-exc-c14n#" : "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    getKeyInfoContent: () => `<X509Data><X509Certificate>${certificate.replace(/-----[^-]+-----|\s/g, "")}</X509Certificate></X509Data>`,
  })
  signer.addReference({
    xpath, uri: `#${id}`, digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/2001/10/xml-exc-c14n#"],
  })
  signer.computeSignature(xml, { location: { reference: xpath, action: "after" } })
  return signer.getSignedXml()
}

/** Firma el documento y agrega el QR, que depende del resumen de la firma. */
export function signXml(xml: string, config: SifenConfig) {
  const cdc = /<DE Id="(\d{44})"/.exec(xml)?.[1]
  const signed = signNode(xml, "DE", cdc, config)

  const receiver = field(xml, "dRucRec") ? `dRucRec=${field(xml, "dRucRec")}` : `dNumIDRec=${field(xml, "dNumIDRec") ?? "0"}`
  const query = [
    "nVersion=150", `Id=${cdc}`, `dFeEmiDE=${hex(field(xml, "dFeEmiDE") ?? "")}`, receiver, `dTotGralOpe=${field(xml, "dTotGralOpe") ?? "0"}`, `dTotIVA=${field(xml, "dTotIVA") ?? "0"}`,
    `cItems=${xml.split("<gCamItem>").length - 1}`, `DigestValue=${hex(field(signed, "DigestValue") ?? "")}`, `IdCSC=${config.cscId}`,
  ].join("&")
  const hash = createHash("sha256").update(query + config.csc).digest("hex")
  const qrUrl = `https://ekuatia.set.gov.py/consultas${config.production ? "" : "-test"}/qr?${query}&cHashQR=${hash}`
  const group = `<gCamFuFD><dCarQR>${qrUrl.replaceAll("&", "&amp;")}</dCarQR></gCamFuFD>`
  return { signedXml: signed.replace("</rDE>", `${group}</rDE>`), qrUrl }
}
