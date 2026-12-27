import { inflateSync } from "node:zlib"

/** Cada hoja de un PDF: sus textos, en el orden en que se escribieron, y si lleva alguna imagen. pdfkit guarda cada texto comprimido y en hexadecimal. */
export const readPages = (pdf: Buffer) => [...pdf.toString("latin1").matchAll(/stream\n([\s\S]*?)\nendstream/g)]
  .flatMap(([, data]) => { try { return [inflateSync(Buffer.from(data, "latin1")).toString("latin1")] } catch { return [] } }).filter((page) => page.includes(" TJ"))
  .map((page) => ({ image: / Do\b/.test(page), texts: page.split("\n").flatMap((line) => (line.endsWith(" TJ") ? [[...line.matchAll(/<([0-9a-f]*)>/g)].map(([, hex]) => Buffer.from(hex, "hex").toString("latin1")).join("")] : [])) }))
export const readPdf = (pdf: Buffer) => readPages(pdf).flatMap((page) => page.texts)
/** De corrido: un texto largo queda partido en renglones */
export const flat = (texts: string[]) => texts.join(" ").replace(/\s+/g, " ")
