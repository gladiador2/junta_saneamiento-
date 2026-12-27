import type { Line } from "@/lib/domain/billing"
import { formatGs, formatM3 } from "@/lib/domain/money"

type Shown = Pick<Line, "description" | "unit" | "quantity" | "unitPrice" | "total">
/** Las líneas de una factura, como van a salir. `sums`: lo que va debajo, y el último es el que se paga. */
export function BillLines({ lines, sums }: { lines: Shown[]; sums: [label: string, amount: number][] }) {
  return <div className="bill-lines">
    <div className="table-scroll"><table className="data-table table-fit"><thead><tr><th>Concepto</th><th className="number-head">Cantidad</th><th className="number-head">Precio</th><th className="number-head">Importe</th></tr></thead><tbody>
      {lines.map((line, at) => <tr key={at}><td className="wrap-cell">{line.description}</td><td className="number-cell">{line.unit === "m3" ? formatM3(line.quantity) : formatGs(line.quantity)}</td><td className="number-cell mono-cell">{formatGs(line.unitPrice)}</td><td className="money-cell">{formatGs(line.total)}</td></tr>)}
    </tbody></table></div>
    <dl>{sums.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount < 0 ? "−" : ""}{formatGs(Math.abs(amount))}</dd></div>)}</dl>
  </div>
}
