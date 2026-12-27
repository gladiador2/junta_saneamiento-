import { requirePage } from "@/lib/auth"
import { numberOf } from "@/lib/domain/fiscal"
import { documentTitle, viewers } from "@/lib/domain/labels"
import { fileResponse, notFoundResponse } from "@/lib/file-response"
import { idParam } from "@/lib/search-params"
import { getLogo } from "@/lib/services/settings"
import { toPrint } from "@/lib/services/transmission"
import { buildKude } from "@/lib/sifen/kude"

/** El KuDE, en hoja o, con `?formato=ticket`, en rollo de 80 mm */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requirePage(viewers)
  const id = idParam((await params).id), [detail] = id ? await toPrint([id]) : []
  if (!detail) return notFoundResponse("Ese comprobante no existe")
  const pdf = await buildKude(detail, new URL(request.url).searchParams.get("formato") === "ticket" ? "ticket" : "a4", await getLogo())
  return fileResponse(pdf, "application/pdf", `${documentTitle(detail.document.documentType)} ${numberOf(detail.document)}.pdf`)
}
