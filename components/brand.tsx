import { Droplets } from "lucide-react"

/** El logo de la junta, o la gota de la plantilla mientras no cargue uno. La versión en la dirección evita mostrar el anterior. */
export function BrandMark({ logo, size = 21, className = "brand-mark" }: { logo: string | null; size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- sale de la base y ya viene chico
  return logo ? <span className={`${className} brand-logo`}><img src={logo} alt="" /></span> : <span className={className}><Droplets size={size} strokeWidth={2.2} /></span>
}

export const logoUrl = ({ hasLogo, logoVersion }: { hasLogo: boolean; logoVersion: number }) => (hasLogo ? `/logo?v=${logoVersion}` : null)
