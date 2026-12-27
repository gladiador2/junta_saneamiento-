/** `exact`: un código que Excel no tiene que tocar. Uno de barras lo mostraría como 7,84E+12 y a «MAR-1» lo volvería una fecha. */
export type Cell = string | number | null | { exact: string }

const BOM = "\uFEFF", LINE = "\r\n"

function cell(value: Cell) {
  if (typeof value === "number") return String(value)
  // Un texto que empieza así se ejecutaría como fórmula al abrir la planilla; una cantidad o un porcentaje negativos, no
  const text = typeof value === "object" && value ? `="${value.exact.replaceAll('"', '""')}"` : (value ?? "").replace(/^(?!-[\d.]+(?:,\d+)?(?: %)?$)([=+\-@\t\r])/, "'$1")
  return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const lines = (rows: Cell[][]) => rows.map((row) => row.map(cell).join(";")).join(LINE)

/** CSV para Excel en español: separado por punto y coma y con marca UTF-8. */
export const toCsv = (rows: Cell[][]) => BOM + lines(rows)

/** El mismo archivo de a tandas, ninguna vacía, para no tenerlo entero en memoria. Si algo falla, la descarga se corta y no parece completa. */
export function csvStream(parts: AsyncIterable<Cell[][]>) {
  const iterator = parts[Symbol.asyncIterator](), encoder = new TextEncoder()
  let before = BOM
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await iterator.next()
      if (done) return controller.close()
      controller.enqueue(encoder.encode(before + lines(value)))
      before = LINE
    },
    cancel: async () => { await iterator.return?.() },
  })
}
