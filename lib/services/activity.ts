import { auditGroups, type AuditGroup } from "@/lib/domain/audit"
import { adminOnly, bookkeepers, type Role } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { listAudit } from "./audit"
import { listPayments } from "./payments"

export type Activity = { key: string; at: Date; group: AuditGroup | null; title: string; detail: string; href: string | null }

/** Lo de usuarios y ajustes, para quien administra; los asientos, para quienes entran a Contabilidad. */
const reserved: Partial<Record<AuditGroup, Role[]>> = { acceso: adminOnly, contabilidad: bookkeepers }

/** Lo último que pasó: las operaciones registradas y los cobros, que por ser tantos no van a la auditoría. */
export async function recentActivity(role: Role, size = 5): Promise<Activity[]> {
  const group = (Object.keys(auditGroups) as AuditGroup[]).filter((name) => reserved[name]?.includes(role) ?? true)
  const [done, paid] = await Promise.all([listAudit({ group, page: 1 }), listPayments({})])
  return [
    ...done.rows.map((row) => ({ key: `a${row.id}`, at: row.at, group: row.group, title: [row.label, row.subject].filter(Boolean).join(" · "), detail: [row.text, row.user].filter(Boolean).join(" · "), href: row.href })),
    ...paid.rows.filter((row) => !row.voidedAt).map((row) => ({ key: `p${row.id}`, at: row.paidAt, group: "cobros" as const, title: `Cobro de ${gs(row.amount)}`, detail: `${row.customer} · recibo ${row.receipt}`, href: `/cobros/${row.id}` })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, size)
}
