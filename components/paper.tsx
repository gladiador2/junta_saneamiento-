import { BrandMark, logoUrl } from "@/components/brand"
import type { Block, Run } from "@/lib/domain/contract"
import { cn } from "@/lib/utils"

/** De la junta, lo que va en el membrete */
export type Letterhead = { legalName: string; ruc: string; dv: number; address: string; cityName: string; phone: string; hasLogo: boolean; logoVersion: number }

/** El membrete, con el nombre del papel a la derecha y lo que lo identifica */
export const PaperTop = ({ junta, title, number, children }: { junta: Letterhead; title: string; number?: string; children?: React.ReactNode }) => <div className="kude-top">
  <div className="kude-company"><BrandMark logo={logoUrl(junta)} className="kude-logo" size={22} /><div><strong>{junta.legalName}</strong><span>RUC {junta.ruc}-{junta.dv}</span><small>{[junta.address, junta.cityName, junta.phone && `Tel. ${junta.phone}`].filter(Boolean).join(" · ")}</small></div></div>
  <div className="kude-title"><strong>{title}</strong>{number && <b>{number}</b>}{children}</div>
</div>

/** Una hoja para imprimir y firmar. Si hay varias, cada una empieza en su página. */
export const Paper = ({ className, children, ...top }: Parameters<typeof PaperTop>[0] & { className?: string; detail?: React.ReactNode }) =>
  <article className={cn("kude-paper paper-sheet", className)}><PaperTop junta={top.junta} title={top.title} number={top.number}>{top.detail}</PaperTop>{children}</article>

/** El lugar para escribir a mano un dato que falta */
export const Blank = ({ short }: { short?: boolean }) => <i className={cn("paper-blank", short && "paper-blank-short")} />

/** Datos con su nombre, de a dos por renglón; el que falta queda en blanco */
export const PaperFacts = ({ items }: { items: [string, React.ReactNode, "wide"?][] }) =>
  <dl className="paper-facts">{items.map(([label, value, wide]) => <div key={label} className={wide && "paper-wide"}><dt>{label}</dt><dd>{value || <Blank />}</dd></div>)}</dl>

/** Casilleros para marcar; los de `chosen` ya salen marcados */
export const PaperChecks = ({ items, chosen = [], inline }: { items: string[]; chosen?: string[]; inline?: boolean }) =>
  <ul className={cn("paper-checks", inline && "paper-checks-inline")}>{items.map((item) => <li key={item}><i className="paper-box">{chosen.includes(item) && "✕"}</i><span>{item}</span></li>)}</ul>

/** Renglones vacíos para escribir */
export const PaperLines = ({ count }: { count: number }) => <div className="paper-lines">{Array.from({ length: count }, (_, at) => <i key={at} />)}</div>

export const Signatures = ({ names }: { names: string[] }) => <div className="paper-signatures">{names.map((name, at) => <span key={at}>{name}</span>)}</div>

const runsOf = (runs: Run[]) => runs.map(({ text, strong }, at) => (strong ? <strong key={at}>{text}</strong> : text))
/** El texto del contrato */
export const PaperBlocks = ({ blocks }: { blocks: Block[] }) => <div className="paper-text">{blocks.map((block, at) =>
  block.kind === "part" ? <h2 key={at}>{runsOf(block.runs)}</h2>
  : block.kind === "clause" ? <h3 key={at}>{block.number}. {runsOf(block.runs)}</h3>
  : block.kind === "list" ? <ul key={at}>{block.items.map((item, line) => <li key={line}>{runsOf(item)}</li>)}</ul>
  : <p key={at}>{runsOf(block.runs)}</p>)}</div>
