"use server"

import { z } from "zod"
import type { SaveContext } from "@/components/quick-form"
import { counted, readers } from "@/lib/domain/labels"
import { run } from "@/lib/run-action"
import { estimateMissing, estimateReading, removeReading, saveReading } from "@/lib/services/readings"
import { cubic, day, id, number, optionalNumber } from "@/lib/validation"

const reading = z.object({ connectionId: id, current: number(cubic), readOn: day.optional(), confirmed: z.boolean() })
export async function saveReadingAction(input: z.input<typeof reading>) {
  return run(readers, (user) => saveReading(user, reading.parse(input)))
}
export async function removeReadingAction(connectionId: number) {
  return run(readers, (user) => removeReading(user, id.parse(connectionId)))
}

const estimate = z.object({ reason: z.enum(["sin acceso", "medidor averiado"]), m3: optionalNumber(cubic).optional(), meterNow: optionalNumber(cubic).optional() })
export async function estimateReadingAction(connectionId: number, values: Record<string, string>, { confirmed }: SaveContext) {
  return run(readers, (user) => {
    const { reason, m3, meterNow } = estimate.parse(values)
    return estimateReading(user, { connectionId: id.parse(connectionId), reason, m3: m3 ?? undefined, meterNow: meterNow ?? undefined, confirmed: confirmed === true })
  })
}
/** Devuelve lo que se cuenta al terminar */
export async function estimateMissingAction(confirmed: boolean) {
  return run(readers, async (user) => {
    const { estimated, missing } = await estimateMissing(user, confirmed === true)
    return `Se ${estimated === 1 ? "estimó" : "estimaron"} ${counted(estimated, "lectura", "lecturas")}${missing ? `. ${missing === 1 ? "Queda 1 sin consumo anterior: cargala" : `Quedan ${missing} sin consumo anterior: cargalas`} a mano` : ""}`
  })
}
