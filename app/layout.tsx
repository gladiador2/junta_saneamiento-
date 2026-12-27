import { Geist, Geist_Mono } from 'next/font/google'
import type { Metadata, Viewport } from 'next'
import { logoUrl } from '@/components/brand'
import { themeColors } from '@/lib/domain/color'
import { findSettings } from '@/lib/services/settings'
import './globals.css'

const geistSans = Geist({ subsets: ['latin'], variable: '--font-geist-sans' })
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' })

/** Sin base todavía, o si se cayó: la página de error también necesita un título y un color. */
const board = () => findSettings().catch(() => null)

export async function generateMetadata(): Promise<Metadata> {
  const junta = await board(), logo = junta && logoUrl(junta), name = junta?.name ?? 'Junta de saneamiento'
  return {
    title: { default: name, template: `%s · ${name}` },
    description: 'Lecturas, facturación electrónica, cobros y contabilidad de una junta de saneamiento.',
    icons: { icon: logo ?? '/icon.svg', apple: logo ?? '/apple-icon.png' },
    robots: { index: false, follow: false },
  }
}

export const viewport: Viewport = { colorScheme: 'light', themeColor: '#ffffff' }

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const junta = await board(), theme = junta && themeColors(junta.color)
  return (
    <html lang="es" className="bg-background" style={theme ? { '--primary': theme.primary, '--primary-foreground': theme.foreground, '--primary-ink': theme.ink } as React.CSSProperties : undefined}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased font-sans`}>
        {children}
      </body>
    </html>
  )
}
