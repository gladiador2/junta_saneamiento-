import { dayInWords, daysAfter, daysBetween, validDay } from "./dates"
import { counted } from "./labels"

/** Los artículos que se citan acá son los del estatuto modelo de las juntas de saneamiento: si el de la junta dice otra cosa, vale el suyo. */
export type AssemblyKind = "ordinaria" | "extraordinaria"
export const assemblyLabels: Record<AssemblyKind, string> = { ordinaria: "Asamblea general ordinaria", extraordinaria: "Asamblea general extraordinaria" }
export const assemblyKinds = Object.keys(assemblyLabels) as AssemblyKind[]

/** Lo que se escribe para convocarla, que sirve para todos sus papeles. Lo que falta va vacío y se completa a mano. */
export type Assembly = { kind: AssemblyKind; on: string; time: string; place: string; agenda: string[]; posts: string[] }

/** El orden del día que le toca a una ordinaria (arts. 23, 24 y 46) */
export const ordinaryAgenda = [
  "Elección del Presidente de la Asamblea y de uno o dos Secretarios de Actas",
  "Rendición de cuentas: memoria, balance general, inventario y cuadro de resultados de la Comisión Directiva, con el informe del Síndico",
  "Elección de autoridades",
  "Designación de tres asambleístas para firmar el acta",
]
/** Los cargos que elige una asamblea (arts. 23 y 47) */
export const usualPosts = ["Presidente", "Vicepresidente", "Secretario", "Tesorero", "Vocales titulares y suplentes", "Síndico titular y suplente", "Miembros del Tribunal Electoral Independiente"]

/** Lo que declara quien se postula, bajo juramento (arts. 49, 53 y 55) */
export const candidateRules = [
  "Vivo en la localidad de la junta.", "Tengo capacidad civil para contratar.", "Soy socio con derecho a voto: no debo nada vencido.", "No tengo antecedentes penales.",
  "No tengo ninguna causa judicial por delitos contra el patrimonio público o privado.", "No integré una Comisión Directiva intervenida por el SENASA.", "No recibí ninguna sanción disciplinaria grave.",
  "No incumplí el Estatuto, los reglamentos ni lo que disponen las autoridades que rigen a las juntas.", "No soy pariente, hasta el segundo grado de consanguinidad o de afinidad, de quien integra la Comisión Directiva o la Sindicatura.",
  "No ocupé un cargo en la Comisión Directiva durante dos períodos seguidos, o ya pasó un año desde el último.",
]

/** Un punto por renglón; la numeración la pone el papel. */
export const itemsIn = (text: string) => text.split(/\r?\n/).map((line) => line.replace(/^\s*(\d+\s*[.)]|[-•])\s*/, "").trim()).filter(Boolean).slice(0, 40)
export const readAssembly = (read: (key: "tipo" | "fecha" | "hora" | "lugar" | "orden" | "cargos") => string): Assembly => ({
  kind: assemblyKinds.find((kind) => kind === read("tipo")) ?? "ordinaria", on: validDay(read("fecha")) ?? "", time: /^([01]\d|2[0-3]):[0-5]\d$/.test(read("hora")) ? read("hora") : "",
  place: read("lugar").trim().slice(0, 200), agenda: itemsIn(read("orden")), posts: itemsIn(read("cargos")),
})

/** La mitad más uno (art. 32) */
export const quorumOf = (enabled: number) => Math.floor(enabled / 2) + 1
/** Sin quórum se puede empezar una hora después, con los que estén (art. 32). */
export const hourAfter = (time: string) => `${String((Number(time.slice(0, 2)) + 1) % 24).padStart(2, "0")}${time.slice(2)}`

const NOTICE_DAYS = 30, CLOSING_DAYS = 60
/** Lo que no cumple una convocatoria. No la frena: el estatuto de la junta puede decir otra cosa. */
export function assemblyWarnings({ kind, on, agenda, posts }: Assembly, today: string) {
  const left = on ? daysBetween(today, on) : 0, limit = on && daysAfter(`${Number(on.slice(0, 4)) - 1}-12-31`, CLOSING_DAYS)
  return [
    !on && "Falta la fecha de la asamblea.",
    on && left < 0 && "Esa fecha ya pasó.",
    on && left >= 0 && left < NOTICE_DAYS && `${left === 1 ? "Falta" : "Faltan"} ${counted(left, "día", "días")}: se convoca con ${NOTICE_DAYS} de anticipación (art. 20). Con ese mismo plazo se les avisa al SENASA, al Tribunal Electoral Independiente, al Juzgado Electoral y a la Municipalidad (arts. 21 y 22).`,
    on && kind === "ordinaria" && on > limit && `La ordinaria se hace dentro de los ${CLOSING_DAYS} días del cierre del ejercicio: hasta el ${dayInWords(limit)} (art. 20).`,
    !agenda.length && (kind === "extraordinaria" ? "Falta el orden del día: en una extraordinaria solo se trata lo que figura ahí (art. 30)." : "Falta el orden del día (art. 20)."),
    !posts.length && agenda.some((item) => /elecci[oó]n(es)? de (las |los )?(autoridades|comisi[oó]n|miembros)/i.test(item)) && "Se eligen autoridades: hay que decir qué cargos (art. 20).",
  ].filter((text) => typeof text === "string" && text !== "") as string[]
}
