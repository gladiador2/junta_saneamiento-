"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { adminOnly, counted, readers } from "@/lib/domain/labels"
import { MAX_TEXT } from "@/lib/domain/sheet"
import { run } from "@/lib/run-action"
import { importConnections, importReadings } from "@/lib/services/import"
import { day, period } from "@/lib/validation"

type Values = Record<string, string>

const pasted = z.object({ sheet: z.string().min(1).max(MAX_TEXT), readOn: day })
/** «Se cargaron 12 lecturas. 3 ya estaban igual» */
const summary = (loaded: number, noun: [string, string], same: number, unchanged: [string, string]) =>
  [loaded ? `${loaded === 1 ? "Se cargó" : "Se cargaron"} ${counted(loaded, ...noun)}` : "No había nada nuevo para cargar", same && counted(same, ...unchanged)].filter(Boolean).join(". ")

export async function importMembersAction(values: Values, { confirmed }: SaveContext) {
  return run(adminOnly, async (user) => {
    const { sheet, readOn, billedFrom } = pasted.extend({ billedFrom: period }).parse(values)
    const { added, skipped } = await importConnections(user, { text: sheet, readOn, billedFrom, confirmed: confirmed === true })
    return summary(added, ["conexión", "conexiones"], skipped, ["ya estaba", "ya estaban"])
  })
}

export async function importReadingsAction(values: Values, { confirmed }: SaveContext) {
  return run(readers, async (user) => {
    const { sheet, readOn } = pasted.parse(values)
    const { saved, same } = await importReadings(user, { text: sheet, readOn, confirmed: confirmed === true })
    return summary(saved, ["lectura", "lecturas"], same, ["ya estaba igual", "ya estaban igual"])
  })
}
