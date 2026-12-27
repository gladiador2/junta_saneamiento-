import PDFDocument from "pdfkit"
import QRCode from "qrcode"
import { INVOICE } from "@/lib/domain/labels"
import type { DocumentDetail } from "@/lib/services/document-queries"
import { kudeColumns, kudeContent, type Fact, type Kude } from "./kude-content"

type Pdf = InstanceType<typeof PDFDocument>
type Align = "left" | "center" | "right"
type Style = { font?: string; size?: number; color?: string; align?: Align }
type Look = { logo: string | null; qr: string | null; accent: string }
export type KudeFormat = "a4" | "ticket"
export type Logo = { type: string; data: Buffer } | null

const MM = 72 / 25.4
const regular = "Helvetica", bold = "Helvetica-Bold"
const INK = "#2f3d44", MUTED = "#6f7d84", LINE = "#dde4e6"
/** Con borde grueso: se tiene que notar también impreso en blanco y negro */
const alerts = { ultimo_aviso: { ink: "#7a5210", fill: "#fdf8ea" }, desconexion: { ink: "#9c332b", fill: "#fdf1f0" } }

/** Las tipografías de todo PDF traen las letras del español. Las del guaraní que faltan (ỹ, ẽ, ĩ, ũ, g̃) van sin su tilde: si no, saldrían otras. */
const printable = (text: string) => text.normalize("NFC").replace(/[ʼꞌʹ′]/g, "'").replace(/[^\n\x20-\x7e\xa1-\xff€‘’“”–—•…]/gu, (letter) => letter.normalize("NFD").replace(/[^\x20-\x7e]/gu, "")).replace(/ {2,}/g, " ")

const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
/** El color de la junta mezclado con blanco; 1 es el color entero */
const tint = (color: string, amount: number) => `#${channels(color).map((value) => Math.round(255 - (255 - value) * amount).toString(16).padStart(2, "0")).join("")}`
/** Letra blanca u oscura, la que se lea mejor sobre ese color */
const over = (color: string) => { const [r, g, b] = channels(color); return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? INK : "#ffffff" }

/** Escribe y mide siempre con las mismas reglas. Deja el lápiz en `doc.y`. */
function pen(doc: Pdf) {
  const set = ({ font = regular, size = 8, color = INK }: Style) => doc.font(font).fontSize(size).fillColor(color)
  return {
    put: (text: string, x: number, y: number, width: number, style: Style = {}) => { set(style).text(printable(text), x, y, { width, align: style.align ?? "left" }); return doc.y },
    height: (text: string, width: number, style: Style = {}) => set(style).heightOfString(printable(text), { width }),
  }
}

/** Representación gráfica del documento firmado. La DNIT admite el rollo de 80 mm para las facturas; una nota sale en hoja A4. */
export async function buildKude(detail: DocumentDetail, format: KudeFormat, logo: Logo = null): Promise<Buffer> {
  return format === "ticket" && detail.document.documentType === INVOICE ? buildTicket(detail, logo) : buildKudes([detail], logo)
}

// Como texto, para que el PDF guarde la imagen una sola vez aunque salga en todas las hojas
const embedded = (image: Logo) => image && `data:${image.type};base64,${image.data.toString("base64")}`
// En escala de grises (0): con transparencia, cada QR pesa el doble y separarla es lo que más demora
const gray = { deflateLevel: 9, colorType: 0 }
const qrOf = async ({ qrUrl }: Kude) => embedded(qrUrl ? { type: "image/png", data: await QRCode.toBuffer(qrUrl, { width: 400, margin: 0, rendererOpts: gray }) } : null)

function finish(doc: Pdf, draw: () => void) {
  const chunks: Buffer[] = []
  doc.on("data", (chunk: Buffer) => chunks.push(chunk))
  const done = new Promise<Buffer>((resolve, reject) => { doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject) })
  draw()
  doc.end()
  return done
}

/** Varios comprobantes en un solo archivo, cada uno en su hoja */
export async function buildKudes(details: DocumentDetail[], logo: Logo = null): Promise<Buffer> {
  const page = { size: "A4", margin: 0 }, image = embedded(logo), items = await Promise.all(details.map(async (detail) => { const data = kudeContent(detail); return { data, look: { logo: image, qr: await qrOf(data), accent: detail.junta.color } } }))
  const doc = new PDFDocument({ ...page, bufferPages: true, autoFirstPage: false, info: { Title: items.length === 1 ? `${items[0].data.name} ${items[0].data.number}` : `${items.length} comprobantes` } })
  return finish(doc, () => { for (const { data, look } of items) { doc.addPage(page); drawA4(doc, data, look, () => { doc.addPage(page) }) } })
}

const X = 36, WIDTH = 523, FOOT = 724, TOP = 28
/** Lo que mide cada columna del detalle, en el orden de `kudeColumns` */
const widths = [62, 171, 30, 34, 50, 36, 54, 32, 54], aligns: Align[] = ["left", "left", "center", "right", "right", "right", "right", "right", "right"]
const lefts = widths.map((_, index) => X + widths.slice(0, index).reduce((sum, width) => sum + width, 0))

function drawA4(doc: Pdf, data: Kude, { logo, qr, accent }: Look, turn: () => void) {
  // Con un aviso arriba todo va más junto, para que siga entrando en una hoja
  const tight = data.alert !== null, gap = tight ? 7 : 10
  const first = doc.bufferedPageRange().count - 1, soft = tint(accent, 0.07), { put, height } = pen(doc)
  let y = TOP
  const rule = (top = y, color = LINE) => { doc.moveTo(X, top).lineTo(X + WIDTH, top).lineWidth(0.6).strokeColor(color).stroke() }
  const panel = (left: number, top: number, width: number, tall: number, fill: string) => { doc.roundedRect(left, top, width, tall, 5).fillColor(fill).fill() }
  // Lo que no entra sigue en otra hoja, que repite de qué comprobante es
  const room = (needed: number, again?: () => void) => {
    if (y + needed <= FOOT - 8) return
    turn()
    y = put(`${data.title}   ${data.number}`, X, TOP, WIDTH, { font: bold, size: 9, color: MUTED, align: "center" }) + 8
    again?.()
  }

  // Quién emite, a la izquierda; qué comprobante es, a la derecha
  const box = { x: X + WIDTH - 200, width: 200 }, mark = 54, side = X + mark + 12, room4name = box.x - side - 12
  if (logo) doc.image(logo, X, y, { fit: [mark, mark], align: "center", valign: "center" })
  else { panel(X, y, mark, mark, accent); const [cx, cy] = [X + mark / 2, y + mark / 2]; doc.path(`M ${cx} ${cy - 16} C ${cx + 5} ${cy - 8} ${cx + 11} ${cy - 3} ${cx + 11} ${cy + 5} A 11 11 0 0 1 ${cx - 11} ${cy + 5} C ${cx - 11} ${cy - 3} ${cx - 5} ${cy - 8} ${cx} ${cy - 16} Z`).fillColor(over(accent)).fill() }
  let left = put(data.legalName, side, y + 1, room4name, { font: bold, size: 12 }) + 2
  for (const line of data.issuer) left = put(line, side, left, room4name, { color: MUTED }) + 1
  const tall = 82
  panel(box.x, y, box.width, tall, soft)
  let right = put(data.title, box.x + 8, y + 9, box.width - 16, { font: bold, size: 9.5, color: over(accent) === INK ? INK : accent, align: "center" }) + 3
  for (const line of data.fiscal) right = put(line, box.x + 8, right, box.width - 16, { color: MUTED, align: "center" }) + 1
  put(data.number, box.x + 8, right + 3, box.width - 16, { font: bold, size: 12, align: "center" })
  y = Math.max(left, y + tall) + gap
  rule(); y += 8

  if (data.alert) {
    const { ink, fill } = alerts[data.alert.stage], inner = WIDTH - 24, text = { size: 8 }, size = 27 + data.alert.lines.reduce((sum, line) => sum + height(line, inner, text) + 2, 0)
    doc.roundedRect(X, y, WIDTH, size, 5).lineWidth(1.5).fillAndStroke(fill, ink)
    let at = put(data.alert.title, X + 12, y + 8, inner, { font: bold, size: 11, color: ink }) + 2
    for (const line of data.alert.lines) at = put(line, X + 12, at, inner, text) + 2
    y += size + 8
  }

  // A quién y cómo: cuatro lugares por renglón
  const lines = data.facts.reduce<Fact[][]>((all, fact) => { const last = all.at(-1); if (last && last.reduce((sum, [, , span = 1]) => sum + span, fact[2] ?? 1) <= 4) last.push(fact); else all.push([fact]); return all }, [])
  for (const line of lines) {
    let x = X, tallest = 0
    for (const [label, value, span = 1] of line) {
      const width = (WIDTH / 4) * span - 8
      put(label, x, y, width, { size: 6.5, color: MUTED })
      tallest = Math.max(tallest, put(value, x, y + 9, width, { font: bold, size: 8.5 }) - y)
      x += (WIDTH / 4) * span
    }
    y += tallest + 6
  }

  if (data.consumption) {
    const { period, days, measures, history } = data.consumption, chart = history.length > 1, inner = chart ? 300 : WIDTH - 24, each = inner / measures.length
    const notes = Math.max(...measures.map(([, , note]) => (note ? height(note, each - 10, { size: 6.5 }) : 0))), size = Math.max(chart ? (tight ? 68 : 82) : 0, 62 + notes)
    panel(X, y, WIDTH, size, soft)
    put(period, X + 12, y + 9, inner, { font: bold, size: 9.5 })
    put(days, X + 12, y + 21, inner, { size: 7, color: MUTED })
    measures.forEach(([label, value, note], index) => {
      const x = X + 12 + index * each
      put(label, x, y + 33, each - 10, { size: 6.5, color: MUTED })
      const under = put(value, x, y + 41, each - 10, { font: bold, size: 11 })
      if (note) put(note, x, under, each - 10, { size: 6.5, color: MUTED })
    })
    if (chart) {
      const base = y + size - 17, step = 190 / history.length, wide = Math.min(20, step * 0.62), most = Math.max(1, ...history.map((row) => row.m3)), start = X + WIDTH - 12 - 190
      put("Consumo en m³", start, y + 8, 190, { size: 6.5, color: MUTED })
      history.forEach(({ label, m3 }, index) => {
        const x = start + index * step, high = Math.max(1, (m3 / most) * (size - 48))
        doc.rect(x + (step - wide) / 2, base - high, wide, high).fillColor(index === history.length - 1 ? accent : tint(accent, 0.4)).fill()
        put(String(m3), x, base - high - 8, step, { size: 6.5, align: "center" })
        put(label, x, base + 4, step, { size: 6.5, color: MUTED, align: "center" })
      })
    }
    y += size + gap
  }

  const cells = (values: string[], style: Style, from = 0) => values.forEach((value, index) => { const column = from + index; put(value, lefts[column] + 3, y + 4, widths[column] - 6, { align: aligns[column], ...style }) })
  const header = () => { panel(X, y, WIDTH, 16, tint(accent, 0.14)); cells(kudeColumns, { font: bold, size: 7 }); y += 18 }
  room(40); header()
  for (const row of data.rows) {
    const size = Math.max(...row.map((value, column) => height(value, widths[column] - 6, { size: 7.5 }))) + 7
    room(size, header)
    cells(row, { size: 7.5 })
    y += size
    rule(y - 1)
  }
  room(data.rounding ? 75 : 62)
  cells(data.subtotals, { font: bold, size: 7.5 }, 6)
  put("Subtotales", lefts[1] + 3, y + 4, 200, { size: 7.5, color: MUTED }); y += 17
  if (data.rounding) { put("Redondeo (Resolución SEDECO 1670/2022)", lefts[1] + 3, y, 250, { size: 7.5, color: MUTED }); put(data.rounding, X + WIDTH - 203, y, 200, { size: 7.5, align: "right" }); y += 13 }
  rule(y, "#c5cfd2")
  put("Total de la operación", X + 3, y + 6, 200, { font: bold, size: 9 }); put(data.total, X + WIDTH - 203, y + 5, 200, { font: bold, size: 11, align: "right" }); y += 20
  const words = put(`Son ${data.words}`, X + 3, y, WIDTH - 268, { size: 7.5, color: MUTED }), vat = X + WIDTH - 253
  put("Liquidación del IVA", vat, y, 80, { size: 7.5, color: MUTED }); y = Math.max(words, put(data.vat, vat + 80, y, 170, { size: 7.5, align: "right" })) + gap - 2

  if (data.payment) {
    const { rows, toPay, due, debts, note } = data.payment, middle = { x: X + 172, width: 176 }, last = { x: X + WIDTH - 163, width: 163 }
    const extra = [...debts, ...(note ? [note] : [])], size = Math.max(60, 16 + rows.length * 13, 14 + extra.reduce((sum, line) => sum + height(line, middle.width, { size: 6.5 }) + 1.5, 0))
    room(size + 8)
    panel(X, y, WIDTH, size, soft); panel(last.x, y, last.width, size, accent)
    rows.forEach(([label, value], index) => { put(label, X + 10, y + 10 + index * 13, 80); put(value, X + 80, y + 10 + index * 13, 78, { font: bold, align: "right" }) })
    let at = y + 9
    for (const line of extra) at = put(line, middle.x, at, middle.width, { size: 6.5, color: MUTED }) + 1.5
    const ink = over(accent), center = y + size / 2 + 3
    put("TOTAL A PAGAR", last.x + 8, center - 23, last.width - 16, { font: bold, size: 7.5, color: ink, align: "center" })
    put(`Gs. ${toPay}`, last.x + 8, center - 12, last.width - 16, { font: bold, size: 16, color: ink, align: "center" })
    put(due, last.x + 8, center + 9, last.width - 16, { font: bold, size: 8.5, color: ink, align: "center" })
    y += size + gap
  }

  // Dos columnas: cada cosa va en la que esté más corta
  const half = WIDTH / 2 - 8, text = { size: 7, color: MUTED }
  let columns = [y, y]
  for (const [title, value] of data.info) {
    const size = height(value, half, text) + 11, page = doc.bufferedPageRange().count, column = columns[1] < columns[0] ? 1 : 0, x = X + column * (half + 16)
    y = columns[column]
    room(size)
    if (doc.bufferedPageRange().count > page) columns = [y, y]
    put(title, x, y, half, { font: bold, size: 7.5 }); put(value, x, y + 10, half, text)
    columns[column] = y + size + 5
  }

  // El pie ocupa lo mismo en todas las hojas: cada una lleva el QR y el CDC
  const count = doc.bufferedPageRange().count - first, beside = X + (qr ? 98 : 0), wide = X + WIDTH - beside
  for (let page = 0; page < count; page++) {
    doc.switchToPage(first + page)
    rule(FOOT)
    if (qr) doc.image(qr, X, FOOT + 8, { width: 86 })
    let at = put(data.consult, beside, FOOT + 8, wide, { size: 7.5 })
    at = put(data.url, beside, at + 1, wide, { size: 7.5 })
    at = put(`CDC: ${data.cdc}`, beside, at + 4, wide, { font: bold, size: 9.5 })
    at = put(data.notice, beside, at + 4, wide, { size: 7.5 })
    at = put(data.correction, beside, at + 2, wide, { size: 6.5, color: MUTED })
    if (data.warning) put(data.warning, beside, at + 4, wide, { font: bold, size: 9 })
    if (count > 1) put(`${page + 1}/${count}`, X, FOOT + 88, WIDTH, { size: 7.5, color: MUTED, align: "right" })
  }
}

const ROLL = 80 * MM, EDGE = 4 * MM

async function buildTicket(detail: DocumentDetail, logo: Logo): Promise<Buffer> {
  const data = kudeContent(detail), look = { logo: embedded(logo), qr: await qrOf(data), accent: detail.junta.color }
  // Primera pasada para medir: el rollo se corta justo donde termina el contenido
  const draft = new PDFDocument({ size: [ROLL, 14_000], margin: 0 })
  draft.resume()
  const height = drawTicket(draft, data, look) + EDGE
  draft.end()
  const doc = new PDFDocument({ size: [ROLL, height], margin: 0, info: { Title: `${data.name} ${data.number}` } })
  return finish(doc, () => { drawTicket(doc, data, look) })
}

function drawTicket(doc: Pdf, data: Kude, { logo, qr }: Look) {
  const width = ROLL - 2 * EDGE, { put, height } = pen(doc)
  let y = EDGE
  const text = (value: string, style: Style = {}) => { y = put(value, EDGE, y, width, { color: "#000000", ...style }) + 1.5 }
  const pair = (left: string, right: string, style: Style = {}) => {
    const wide = width * 0.6, look = { color: "#000000", ...style }
    put(left, EDGE, y, wide, look); put(right, EDGE + wide, y, width - wide, { ...look, align: "right" })
    y += Math.max(height(left, wide, look), height(right, width - wide, look)) + 1.5
  }
  const rule = () => { doc.moveTo(EDGE, y + 2).lineTo(EDGE + width, y + 2).lineWidth(0.5).strokeColor("#000000").stroke(); y += 6 }
  const center: Style = { align: "center" }

  if (logo) { doc.image(logo, EDGE + (width - 60) / 2, y, { fit: [60, 60], align: "center", valign: "center" }); y += 64 }
  text(data.legalName, { ...center, font: bold, size: 10 })
  for (const line of [...data.issuer, ...data.fiscal]) text(line, { ...center, size: 7 })
  rule()
  text(data.title, { ...center, font: bold })
  text(data.number, { ...center, font: bold, size: 11 })
  rule()
  if (data.alert) { text(data.alert.title, { ...center, font: bold, size: 11 }); for (const line of data.alert.lines) text(line); rule() }
  for (const [label, value] of data.facts) text(`${label}: ${value}`)
  if (data.consumption) {
    rule()
    text(data.consumption.period, { font: bold }); text(data.consumption.days, { size: 7 })
    for (const [label, value, note] of data.consumption.measures) { pair(label, value); if (note) text(note, { size: 7 }) }
  }
  rule()
  for (const [, description, unit, quantity, price, , exempt, , taxed] of data.rows) { text(description); pair(`  ${quantity} ${unit} × ${price}`, exempt === "0" ? taxed : exempt) }
  rule()
  if (data.rounding) pair("Redondeo (SEDECO)", data.rounding)
  pair("Total de la operación", data.total, { font: bold, size: 9 })
  pair("Exentas", data.subtotals[0], { size: 7 }); text(`IVA ${data.vat}`, { size: 7 }); text(`Son ${data.words}`, { size: 7 })
  if (data.payment) {
    const { rows, toPay, due, debts, note } = data.payment
    rule()
    for (const [label, value] of rows) pair(label, value)
    for (const line of [...debts, ...(note ? [note] : [])]) text(line, { size: 7 })
    pair("TOTAL A PAGAR", toPay, { font: bold, size: 11 })
    text(due, { font: bold, size: 9 })
  }
  if (data.info.length) rule()
  for (const [title, value] of data.info) { text(title, { font: bold, size: 7 }); text(value, { size: 7 }) }
  rule()
  if (qr) { doc.image(qr, EDGE + (width - 100) / 2, y, { width: 100 }); y += 106 }
  for (const line of [data.consult, data.url]) text(line, { ...center, size: 7 })
  text(`CDC: ${data.cdc}`, { ...center, font: bold, size: 6.5 })
  for (const line of [data.notice, data.correction]) text(line, { ...center, size: 6.5 })
  if (data.warning) text(data.warning, { ...center, font: bold })
  return y
}
