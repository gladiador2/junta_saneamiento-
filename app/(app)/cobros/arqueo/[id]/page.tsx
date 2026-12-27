import { ArrowLeft } from "lucide-react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import Link from "@/components/link"
import { linkButton, PageHeading } from "@/components/page-parts"
import { Paper, Signatures } from "@/components/paper"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import { denominations, gapText, moveLines } from "@/lib/domain/cash"
import { formatDateTime } from "@/lib/domain/dates"
import { viewers } from "@/lib/domain/labels"
import { formatGs, gs } from "@/lib/domain/money"
import { idParam } from "@/lib/search-params"
import { getCount } from "@/lib/services/cash"
import { getSettings } from "@/lib/services/settings"

export const metadata: Metadata = { title: "Arqueo de caja" }

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage(viewers)
  const id = idParam((await params).id), count = id ? await getCount(id) : null
  if (!count) notFound()
  const junta = await getSettings(), { previous, counted, expected } = count, gap = counted - expected
  return <>
    <PageHeading title={`Arqueo N.º ${count.id}`} description={`${formatDateTime(count.countedAt)} · ${gapText(gap)}`}><Link href="/cobros/arqueo" className={linkButton()}><ArrowLeft data-icon="inline-start" /> Arqueos</Link><PrintButton /></PageHeading>
    <div className="view">
      <Paper junta={junta} title="ARQUEO DE CAJA" number={`N.º ${count.id}`} detail={<span>{formatDateTime(count.countedAt)}</span>}>
        <h2>Lo que se contó</h2>
        <table className="paper-table"><thead><tr><th>Billete o moneda</th><th>Cuántos</th><th>Importe</th></tr></thead><tbody>
          {denominations.map((value) => { const pieces = count.detail[value] ?? 0; return <tr key={value}><td>{gs(value)}</td><td>{pieces ? formatGs(pieces) : "—"}</td><td>{pieces ? formatGs(value * pieces) : "—"}</td></tr> })}
        </tbody><tfoot><tr><td>Total contado</td><td /><td>{gs(counted)}</td></tr></tfoot></table>
        <h2>Lo que dicen los libros</h2>
        <table className="paper-table"><tbody>
          <tr><td>{previous ? `Había en el arqueo N.º ${previous.id}, del ${formatDateTime(previous.countedAt)}` : "Al empezar a usar el sistema"}</td><td>{formatGs(count.opening)}</td></tr>
          {moveLines(count.moves).map(({ label, amount }) => <tr key={`${label}${amount > 0}`}><td>{label}</td><td>{formatGs(amount)}</td></tr>)}
        </tbody><tfoot><tr><td>Tenía que haber</td><td>{gs(expected)}</td></tr><tr><td>Diferencia</td><td>{gap ? gapText(gap) : "ninguna"}</td></tr></tfoot></table>
        {gap !== 0 && <p>La diferencia quedó anotada en la cuenta «Faltantes y sobrantes de caja»: desde este arqueo, los libros dicen lo que se contó.</p>}
        {count.note && <p>Observación: {count.note}</p>}
        <Signatures names={[count.user ? `Contó: ${count.user}` : "Quien contó", "Tesorero/a de la junta"]} />
      </Paper>
    </div>
  </>
}
