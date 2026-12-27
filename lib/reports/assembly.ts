import { quorumOf } from "@/lib/domain/assembly"
import { accountCode, counted } from "@/lib/domain/labels"
import { reportsOf, type ReportParams } from "@/lib/domain/report"
import { rollOf } from "@/lib/services/papers"

const report = reportsOf("asamblea")

export const assembly = [
  report({
    key: "habilitados-para-votar", title: "Socios habilitados para votar", detail: "Quiénes están al día y pueden votar en una asamblea, y qué debe cada uno de los que no",
    rows: ({ today }: ReportParams) => rollOf(today),
    columns: ({ prefix }) => [
      ["Socio", "text", (row) => row.name], ["Documento", "text", (row) => row.document], ["Cuentas", "text", (row) => row.accounts.map((number) => accountCode(prefix, number)).join(", ")], ["Debe vencido", "number", (row) => row.overdue || null],
      ["¿Puede votar?", "text", (row) => (row.enabled ? "Sí" : "No"), (rows) => `${rows.filter((row) => row.enabled).length} de ${rows.length}`],
    ],
    note: (rows) => {
      const enabled = rows.filter((row) => row.enabled).length, needed = quorumOf(enabled)
      return enabled ? `Para empezar ${needed === 1 ? "tiene" : "tienen"} que estar ${counted(needed, "habilitado", "habilitados")}, la mitad más uno; una hora después se empieza con los que estén (estatuto modelo, art. 32). Si el estatuto de la junta dice otra cosa, vale ese.` : null
    },
  }),
]
