import { SearchX } from "lucide-react"
import Link from "@/components/link"
import { linkButton } from "@/components/page-parts"

export default function NotFound() {
  return <section className="error-card"><SearchX size={26} /><h1>No encontramos lo que buscás</h1><p>Puede que la dirección esté mal escrita o que ese registro no exista.</p><Link href="/" className={linkButton("primary")}>Ir al inicio</Link></section>
}
