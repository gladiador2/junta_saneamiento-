import { Ban, CircleX, Clock3, ShieldCheck, type LucideIcon } from "lucide-react"
import QRCode from "qrcode"
import { BrandMark, logoUrl } from "@/components/brand"
import type { Tone } from "@/components/page-parts"
import type { DocumentStatus } from "@/lib/domain/labels"
import type { DocumentDetail } from "@/lib/services/document-queries"
import { kudeContent } from "@/lib/sifen/kude-content"

const stamps: Record<DocumentStatus, [string, Tone, LucideIcon]> = {
  aprobado: ["APROBADO", "good", ShieldCheck], pendiente: ["SIN ENVIAR", "warn", Clock3], enviado: ["EN PROCESO", "warn", Clock3], rechazado: ["RECHAZADO", "bad", CircleX], cancelado: ["CANCELADO", "neutral", Ban], inutilizado: ["INUTILIZADO", "neutral", Ban],
}

/** El comprobante como lo ve el socio, con lo mismo que lleva el PDF */
export async function KudePaper({ detail }: { detail: DocumentDetail }) {
  const kude = kudeContent(detail), { consumption, payment } = kude, [stamp, tone, Icon] = stamps[kude.status]
  const qr = kude.qrUrl ? await QRCode.toDataURL(kude.qrUrl, { margin: 0, width: 220 }) : null
  return <article className="kude-paper kude-document">
    <div className="kude-top">
      <div className="kude-company"><BrandMark logo={logoUrl(detail.junta)} className="kude-logo" size={22} /><div><strong>{kude.legalName}</strong>{kude.issuer.map((line) => <small key={line}>{line}</small>)}</div></div>
      <div className="kude-title"><strong>{kude.name.toUpperCase()}</strong>{kude.fiscal.map((line) => <span key={line}>{line}</span>)}<b>{kude.number}</b></div>
    </div>
    {kude.alert && <div className={`kude-alert ${kude.alert.stage === "desconexion" ? "kude-alert-cut" : ""}`}><strong>{kude.alert.title}</strong>{kude.alert.lines.map((line) => <p key={line}>{line}</p>)}</div>}
    <div className="kude-info-grid kude-facts">{kude.facts.map(([label, value, span]) => <div key={label} className={span && "kude-wide"}><span>{label}</span><strong>{value}</strong></div>)}</div>
    {consumption && <div className="kude-reading"><div><strong>{consumption.period}</strong><small>{consumption.days}</small></div>{consumption.measures.map(([label, value, note]) => <div key={label}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>)}</div>}
    <div className="table-scroll"><table className="kude-table"><thead><tr><th>DESCRIPCIÓN</th><th>CANT.</th><th>PRECIO</th><th>EXENTAS</th><th>5 %</th><th>10 %</th></tr></thead><tbody>
      {kude.rows.map(([, description, unit, quantity, price, , exempt, five, ten], at) => <tr key={at}><td>{description}</td><td>{quantity}{unit === "m³" && " m³"}</td><td>{price}</td><td>{exempt}</td><td>{five}</td><td>{ten}</td></tr>)}
    </tbody><tfoot><tr><td colSpan={3}>SUBTOTALES</td>{kude.subtotals.map((value, at) => <td key={at}>{value}</td>)}</tr></tfoot></table></div>
    <div className="kude-totals"><div><span>Son {kude.words}</span><span>Liquidación del IVA · {kude.vat}</span></div><div className="kude-grand-total">{kude.rounding && <small>Redondeo (SEDECO): {kude.rounding}</small>}<span>TOTAL DE LA OPERACIÓN</span><strong>{kude.total}</strong></div></div>
    {payment && <div className="kude-pay">
      <dl>{payment.rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="kude-debts">{payment.debts.map((line) => <small key={line}>{line}</small>)}{payment.note && <small>{payment.note}</small>}</div>
      <div className="kude-to-pay"><span>TOTAL A PAGAR</span><strong>Gs. {payment.toPay}</strong><span>{payment.due}</span></div>
    </div>}
    {kude.info.length > 0 && <div className="kude-notes">{kude.info.map(([title, text]) => <p key={title}><strong>{title}</strong>{text}</p>)}</div>}
    <div className="kude-bottom">
      {/* eslint-disable-next-line @next/next/no-img-element -- se arma acá mismo */}
      {qr ? <img src={qr} alt="Código QR para verlo en la DNIT" className="kude-qr" width={92} height={92} /> : <div className="kude-qr kude-no-qr">Lleva su QR al firmarse</div>}
      <div className="kude-cdc"><span>CDC · CÓDIGO DE CONTROL</span><strong>{kude.cdc}</strong><small>{kude.consult} {kude.url}</small></div>
      <div className={`kude-stamp stamp-${tone}`}><Icon size={22} /><strong>{stamp}</strong><span>SIFEN · DNIT</span></div>
    </div>
    <div className="kude-footer">{kude.warning && <strong>{kude.warning}</strong>}{kude.notice}</div>
  </article>
}
