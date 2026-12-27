import { AppShell } from "@/components/app-shell"
import { logoUrl } from "@/components/brand"
import { requirePage } from "@/lib/auth"
import { formatShortDay, localDate } from "@/lib/domain/dates"
import { allRoles } from "@/lib/domain/labels"
import { periodName } from "@/lib/domain/periods"
import { listAlerts } from "@/lib/services/alerts"
import { currentPeriod } from "@/lib/services/periods"
import { readingProgress } from "@/lib/services/readings"
import { getSettings } from "@/lib/services/settings"
import { pendingSummary } from "@/lib/services/transmission"

const shortDay = (day: string) => formatShortDay(new Date(`${day}T12:00:00-03:00`))

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { name, role } = await requirePage(allRoles)
  const [junta, open, alerts, waiting] = await Promise.all([getSettings(), currentPeriod(), listAlerts(role), pendingSummary()])
  const progress = open && await readingProgress(open.period)
  return <AppShell
    junta={{ name: junta.name, legalName: junta.legalName, logo: logoUrl(junta) }} user={{ name, role }}
    period={open && progress && { name: periodName(open.period), days: `${shortDay(open.startsOn)} al ${shortDay(open.endsOn)}`, read: progress.read, total: progress.total }}
    sifen={!junta.sifenSending ? "apagado" : junta.sifenProduction ? "producción" : "prueba"} documents={waiting.count + waiting.rejected}
    alerts={alerts} year={localDate(new Date()).slice(0, 4)}
  >{children}</AppShell>
}
