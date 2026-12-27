import { Paper, PaperFacts, Signatures, type Letterhead } from "@/components/paper"
import { dayInWords, formatDay } from "@/lib/domain/dates"
import { identification } from "@/lib/domain/identity"
import { DAMAGE_DAYS, stageLabels } from "@/lib/domain/labels"
import { formatGs, gs } from "@/lib/domain/money"
import { periodName } from "@/lib/domain/periods"
import { debtName } from "@/lib/domain/receivable"
import type { Account } from "@/lib/services/customers"
import type { DamageDetail } from "@/lib/services/meters"
import type { clearanceOf, owedOn } from "@/lib/services/papers"
import type { StatementRow } from "@/lib/services/payments"

export type SheetProps = { junta: Letterhead; account: Account; /** El número de la cuenta, como se escribe */ code: string; today: string }

const whose = ({ account: { customer, connection, zone, plan }, code }: SheetProps): [string, React.ReactNode, "wide"?][] => [
  ["Socio", customer.name], ["Documento", identification(customer)], ["Inmueble", [connection.address, connection.reference, zone].filter(Boolean).join(", "), "wide"], ["Cuenta", code], ["Plan", plan],
]

/** Certifica que el inmueble no tiene deudas, y dice lo que todavía no se facturó */
export function ClearancePaper({ clearance: { last, unbilled }, ...props }: SheetProps & { clearance: Awaited<ReturnType<typeof clearanceOf>> }) {
  const { junta, account: { connection, zone, customer }, code, today } = props
  return <Paper junta={junta} title="CONSTANCIA" number={code} detail={<span>Fecha: {formatDay(today)}</span>}>
    <h1>Constancia de no adeudar</h1>
    <p>La {junta.legalName}, con RUC {junta.ruc}-{junta.dv}, deja constancia de que el inmueble de <strong>{connection.address}</strong>, zona {zone}, cuenta <strong>{code}</strong>, a nombre de <strong>{customer.name}</strong>, {identification(customer)}, <strong>no tiene deudas con la junta</strong> al {dayInWords(today)}, ni por el servicio de agua potable ni por otros conceptos.</p>
    <p>{last ? `La última factura del servicio es la N.º ${last.number}, de ${periodName(last.period).toLowerCase()}, emitida el ${formatDay(last.issuedOn)}. El consumo posterior todavía no se facturó.` : "Todavía no se le emitió ninguna factura del servicio."}</p>
    {unbilled.length > 0 && <><p>Además, falta facturar:</p><ul>{unbilled.map(({ name, amount }, at) => <li key={at}>{name}: {gs(amount)}</li>)}</ul></>}
    <p>Se entrega a pedido del interesado, para presentar ante quien corresponda{junta.cityName && `, en ${junta.cityName}`}.</p>
    <Signatures names={["Presidente", "Tesorero"]} />
  </Paper>
}

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
const movement = (row: StatementRow) => [
  `${row.kind === "cobro" ? "Recibo" : capital(row.kind)} ${row.reference}`.trim(), row.period && periodName(row.period).toLowerCase(), row.fine && "multa por falta de pago", row.stage !== "normal" && stageLabels[row.stage].toLowerCase(), row.voided && "sin efecto",
].filter(Boolean).join(", ")

/** Lo que debe hoy, con el interés de cada deuda, y todo lo que se le facturó y pagó */
export function StatementPaper({ debts, favor, rows, ...props }: SheetProps & { debts: Awaited<ReturnType<typeof owedOn>>; favor: number; rows: StatementRow[] }) {
  const { junta, code, today } = props, owed = debts.reduce((sum, debt) => sum + debt.owed, 0), late = debts.reduce((sum, debt) => sum + debt.late, 0)
  return <Paper junta={junta} title="ESTADO DE CUENTA" number={code} detail={<span>Al {formatDay(today)}</span>}>
    <PaperFacts items={whose(props)} />
    <h2>Lo que debe</h2>
    {debts.length ? <table className="paper-table"><thead><tr><th>Comprobante</th><th>Emitido</th><th>Vence</th><th>Debe</th><th>Interés a hoy</th></tr></thead><tbody>
      {debts.map((debt) => <tr key={debt.id}><td>{debtName(debt.reference)}</td><td>{formatDay(debt.issuedOn)}</td><td>{formatDay(debt.dueOn)}{debt.overdue && ", vencido"}</td><td>{formatGs(debt.owed)}</td><td>{formatGs(debt.late)}</td></tr>)}
    </tbody><tfoot>
      <tr><td colSpan={3}>Total</td><td>{formatGs(owed)}</td><td>{formatGs(late)}</td></tr>
      {favor > 0 && <tr><td colSpan={3}>Saldo a favor</td><td>−{formatGs(favor)}</td><td /></tr>}
      <tr><td colSpan={3}>TOTAL CON INTERESES</td><td colSpan={2}>{gs(owed + late - favor)}</td></tr>
    </tfoot></table> : <p>No debe nada{favor > 0 && `, y tiene ${gs(favor)} a favor`}.</p>}
    <h2>Movimientos</h2>
    {rows.length ? <table className="paper-table"><thead><tr><th>Fecha</th><th className="paper-left">Movimiento</th><th>Importe</th><th>Saldo</th></tr></thead><tbody>
      {[...rows].reverse().map((row, at) => <tr key={at}><td>{formatDay(row.day)}</td><td className="paper-left">{movement(row)}</td><td>{row.amount < 0 ? `−${formatGs(-row.amount)}` : formatGs(row.amount)}</td><td>{row.balance < 0 ? `−${formatGs(-row.balance)}` : formatGs(row.balance)}</td></tr>)}
    </tbody></table> : <p>Todavía no tiene ninguno.</p>}
    <p className="paper-small">Este papel es informativo: no es una factura ni un recibo. El interés se cobra en la factura siguiente. Lo que está sin efecto no suma en el saldo.</p>
  </Paper>
}

/** Los materiales y el trabajo de reponer un medidor, para que el socio los acepte o los objete (Reglamento de Calidad, art. 27) */
export function DamagePaper({ damage, ...props }: SheetProps & { damage: DamageDetail }) {
  const { junta, code, today } = props
  return <Paper junta={junta} title="LIQUIDACIÓN" number={code} detail={<span>Fecha: {formatDay(today)}</span>}>
    <h1>Liquidación por el medidor destruido</h1>
    <PaperFacts items={[...whose(props), ["Medidor retirado", damage.oldMeter], ["Medidor nuevo", damage.newMeter], ["Se cambió el", formatDay(damage.changedOn)], ["Qué pasó", damage.reason]]} />
    <table className="paper-table"><thead><tr><th className="paper-left">Materiales y trabajo</th><th>Cantidad</th><th>Importe</th></tr></thead>
      <tbody>{damage.lines.map((line, at) => <tr key={at}><td className="paper-left">{line.description}</td><td>{formatGs(line.quantity)}</td><td>{formatGs(line.total)}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={2}>TOTAL</td><td>{gs(damage.total)}</td></tr></tfoot></table>
    <p>El medidor se perdió o se dañó por una causa que está a cargo del socio. Por eso le corresponde pagar lo que cuesta reponerlo (Reglamento de Calidad en la Prestación del Servicio del ERSSAN, artículo 27).</p>
    <p>Si no está de acuerdo, puede objetar que la causa sea suya, los trabajos o los precios. Presente su reclamo en la junta. Si la respuesta no lo conforma, puede apelar ante el ERSSAN.</p>
    <p>Lo que quede firme se cobra en una sola factura, aparte de la del mes, que vence a los {DAMAGE_DAYS} días. No es motivo de corte del servicio.</p>
    <Signatures names={["Por la junta", "Recibido por: firma, aclaración, C.I. y fecha"]} />
  </Paper>
}
