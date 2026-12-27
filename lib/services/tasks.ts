import { pendingSummary, syncDocuments } from "./transmission"

/** Lo que hay que hacer cada tanto aunque nadie esté usando el sistema. Puede correr a la vez desde varios lados. */
export async function runTasks() {
  const { error } = await syncDocuments()
  return { pending: (await pendingSummary()).count, error }
}
