import { requirePage } from "@/lib/auth"
import { viewers } from "@/lib/domain/labels"
import { fileResponse, notFoundResponse } from "@/lib/file-response"
import { idParam } from "@/lib/search-params"
import { getDocument } from "@/lib/services/document-queries"

/** El documento firmado, tal como se mandó a la DNIT: es el que vale y el que hay que guardar */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requirePage(viewers)
  const id = idParam((await params).id), document = id ? (await getDocument(id))?.document : null
  if (!document?.signedXml) return notFoundResponse(document ? "Ese comprobante todavía no se firmó" : "Ese comprobante no existe")
  return fileResponse(document.signedXml, "application/xml; charset=utf-8", `${document.cdc}.xml`, true)
}
