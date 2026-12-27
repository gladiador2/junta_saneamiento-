"use client"

import { Bell, BookOpenText, CalendarDays, ChartColumn, ChevronRight, Droplets, FileCheck2, FileSignature, Gauge, LayoutDashboard, LogOut, Menu, Scissors, Settings2, ShieldCheck, SlidersHorizontal, UserRound, Users, Wallet, X, type LucideIcon } from "lucide-react"
import Link from "@/components/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { logoutAction } from "@/app/actions/session"
import { BrandMark } from "@/components/brand"
import { GlobalSearch } from "@/components/global-search"
import { Toaster } from "@/components/overlays"
import { Avatar } from "@/components/page-parts"
import { adminOnly, allRoles, bookkeepers, counted, readingsLeft, roleLabels, viewers, type Role } from "@/lib/domain/labels"
import type { Alert } from "@/lib/services/alerts"

type NavItem = { href: string; label: string; icon: LucideIcon; roles: Role[]; count?: "documents" }

const management: NavItem[] = [
  { href: "/resumen", label: "Resumen", icon: LayoutDashboard, roles: viewers },
  { href: "/socios", label: "Socios y conexiones", icon: Users, roles: viewers },
  { href: "/lecturas", label: "Lecturas y facturación", icon: Gauge, roles: allRoles },
  { href: "/cobros", label: "Cobros", icon: Wallet, roles: viewers },
  { href: "/cortes", label: "Avisos y cortes", icon: Scissors, roles: viewers },
  { href: "/comprobantes", label: "Comprobantes SIFEN", icon: FileCheck2, roles: viewers, count: "documents" },
  { href: "/documentos", label: "Documentos", icon: FileSignature, roles: viewers },
  { href: "/aranceles", label: "Aranceles", icon: SlidersHorizontal, roles: viewers },
  { href: "/contabilidad", label: "Contabilidad", icon: BookOpenText, roles: bookkeepers },
  { href: "/reportes", label: "Reportes", icon: ChartColumn, roles: viewers },
]
const system: NavItem[] = [
  { href: "/ajustes", label: "Ajustes", icon: Settings2, roles: adminOnly },
  { href: "/mi-cuenta", label: "Mi cuenta", icon: UserRound, roles: allRoles },
]

export type ShellData = {
  junta: { name: string; legalName: string; logo: string | null }
  user: { name: string; role: Role }
  /** El período abierto, con cuántos medidores van leídos */
  period: { name: string; days: string; read: number; total: number } | null
  sifen: "apagado" | "prueba" | "producción"
  /** Comprobantes sin aprobar o rechazados */
  documents: number
  alerts: Alert[]
}

const sifenLabels = { apagado: "SIFEN · envío apagado", prueba: "SIFEN · ambiente de prueba", producción: "SIFEN · producción" }

/** Un panel que se abre con un botón y se cierra al elegir algo, al tocar afuera o con Escape */
function AlertBell({ alerts }: { alerts: Alert[] }) {
  const panel = useRef<HTMLDivElement>(null)
  return <>
    <button type="button" className="icon-button notification-button" popoverTarget="avisos" aria-label={alerts.length ? counted(alerts.length, "aviso", "avisos") : "Sin avisos"}><Bell size={18} />{alerts.length > 0 && <i />}</button>
    <div ref={panel} id="avisos" popover="auto" className="alert-panel">
      <strong>Para mirar hoy</strong>
      {alerts.length ? alerts.map((alert) => <Link key={alert.title} href={alert.href} onClick={() => panel.current?.hidePopover()}><span><b>{alert.title}</b><small>{alert.detail}</small></span><ChevronRight size={15} /></Link>) : <p>No hay nada pendiente.</p>}
    </div>
  </>
}

export function AppShell({ junta, user, period, sifen, documents, alerts, year, children }: ShellData & { year: string; children: React.ReactNode }) {
  const pathname = usePathname(), [open, setOpen] = useState(false)
  // Al cambiar de pantalla en el celular, el menú se cierra
  useEffect(() => setOpen(false), [pathname])
  const active = ({ href }: NavItem) => pathname === href || pathname.startsWith(`${href}/`)
  const links = (items: NavItem[]) => items.filter((item) => item.roles.includes(user.role)).map((item) => <Link key={item.href} href={item.href} className={`nav-item ${active(item) ? "nav-active" : ""}`} aria-current={active(item) ? "page" : undefined}><item.icon size={17} strokeWidth={1.8} /><span>{item.label}</span>{item.count && documents > 0 && <span className="nav-count" title="Sin aprobar por la DNIT">{documents}</span>}</Link>)
  const current = [...management, ...system].find(active)?.label ?? ""
  const advance = period?.total ? Math.round((period.read / period.total) * 100) : 0

  return <div className="app-shell">
    <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
      <div className="brand-lockup"><BrandMark logo={junta.logo} /><div><strong>{junta.name}</strong><span>JUNTA DE SANEAMIENTO</span></div><button type="button" className="icon-button sidebar-close" onClick={() => setOpen(false)} aria-label="Cerrar menú"><X size={17} /></button></div>
      <Link href="/lecturas" className="org-switcher"><span className="org-avatar"><CalendarDays size={16} /></span><span className="org-copy"><strong>{period?.name ?? "Sin período abierto"}</strong><span>{period?.days ?? "Abrí el primer mes"}</span></span><ChevronRight size={15} className="muted-icon" /></Link>
      <div className="nav-label">GESTIÓN</div>
      <nav className="side-nav" aria-label="Navegación principal">{links(management)}</nav>
      <div className="nav-label secondary-label">SISTEMA</div>
      <nav className="side-nav" aria-label="Sistema">{links(system)}</nav>
      <div className="sidebar-bottom">
        {period && period.total > 0 && <div className="water-card"><div className="water-card-head"><span><Droplets size={14} /> Lecturas del mes</span><b>{advance} %</b></div><strong>{readingsLeft(period)}</strong><small>{period.name}</small><div className="water-meter"><span style={{ width: `${advance}%` }} /></div></div>}
        <div className="profile-row"><Avatar name={user.name} className="profile-avatar" /><div className="profile-copy"><strong>{user.name}</strong><span>{roleLabels[user.role]}</span></div><form action={logoutAction}><button className="icon-button" aria-label="Cerrar sesión" title="Cerrar sesión"><LogOut size={17} /></button></form></div>
      </div>
    </aside>
    {open && <button type="button" className="sidebar-scrim" aria-label="Cerrar menú" onClick={() => setOpen(false)} />}
    <main className="main-panel">
      <header className="topbar">
        <div className="breadcrumb"><button type="button" className="mobile-menu icon-button" aria-label="Abrir menú" onClick={() => setOpen(true)}><Menu size={19} /></button><span>{junta.name}</span><ChevronRight size={14} /><strong>{current}</strong></div>
        <div className="topbar-actions">
          {viewers.includes(user.role) && <><GlobalSearch /><span className="top-divider" /><div className="sifen-connection"><span className={`live-dot ${sifen === "apagado" ? "dot-off" : ""}`} /><span>{sifenLabels[sifen]}</span></div></>}
          <AlertBell alerts={alerts} />
          <Link href="/mi-cuenta" aria-label="Mi cuenta"><Avatar name={user.name} className="top-avatar" /></Link>
        </div>
      </header>
      <div className="content-wrap">
        {children}
        <footer className="page-footer"><span>© {year} {junta.legalName}</span><span><ShieldCheck size={13} /> Sistema de gestión · Paraguay</span></footer>
      </div>
    </main>
    <Toaster />
  </div>
}
