import { requirePage } from "@/lib/auth"
import { stageLabels, viewers } from "@/lib/domain/labels"
import { fileParts, toHand } from "@/lib/domain/print"
import { fileResponse, notFoundResponse } from "@/lib/file-response"
import { pageParam, periodParam } from "@/lib/search-params"
import { monthBills } from "@/lib/services/document-queries"
import { getLogo } from "@/lib/services/settings"
import { toPrint } from "@/lib/services/transmission"
import { buildKudes } from "@/lib/sifen/kude"
import { choiceOf, fileLimit } from "../parts"

/** Las facturas de un mes listas para imprimir: `?periodo=`, y lo que se haya elegido en la pantalla */
export async function GET(request: Request) {
  await requirePage(viewers)
  const params = Object.fromEntries(new URL(request.url).searchParams), period = periodParam(params.periodo), choice = choiceOf(params)
  const bills = period ? toHand((await monthBills(period)).bills, choice) : [], parts = fileParts(bills.length, fileLimit()), part = parts[pageParam(params.parte) - 1]
  if (!part) return notFoundResponse("No hay facturas de ese mes para imprimir")
  const chosen = bills.slice(part.from - 1, part.to), zone = choice.zoneId && chosen[0].zone
  const name = [`Facturas ${period}`, zone, choice.stage && stageLabels[choice.stage].toLowerCase(), parts.length > 1 && `parte ${part.part}`].filter(Boolean).join(" ")
  return fileResponse(await buildKudes(await toPrint(chosen.map((bill) => bill.id)), await getLogo()), "application/pdf", `${name}.pdf`)
}
