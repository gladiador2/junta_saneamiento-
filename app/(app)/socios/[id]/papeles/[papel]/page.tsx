import { ArrowLeft, Wallet } from "lucide-react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import Link from "@/components/link"
import { ContractPaper, RequestPaper } from "@/components/member-papers"
import { linkButton, Notice, PageHeading, SectionTabs } from "@/components/page-parts"
import { PrintButton } from "@/components/small-buttons"
import { requirePage } from "@/lib/auth"
import { blanksIn } from "@/lib/domain/contract"
import { formatDay, localDate } from "@/lib/domain/dates"
import { accountCode, staff, viewers } from "@/lib/domain/labels"
import { gs } from "@/lib/domain/money"
import { joinWords } from "@/lib/domain/words"
import { choiceParam, idParam, type SearchParams } from "@/lib/search-params"
import { listCategories } from "@/lib/services/catalog"
import { getAccount } from "@/lib/services/customers"
import { getDamage } from "@/lib/services/meters"
import { clearanceOf, contractValues, getContract, owedOn } from "@/lib/services/papers"
import { accountStatement } from "@/lib/services/payments"
import { favorOf } from "@/lib/services/receivables"
import { getSettings } from "@/lib/services/settings"
import { ClearancePaper, DamagePaper, StatementPaper, type SheetProps } from "./papers"

const papers = { solicitud: "Solicitud", contrato: "Contrato", "estado-de-cuenta": "Estado de cuenta", "no-adeudar": "Constancia de no adeudar", liquidacion: "Liquidación del medidor" }
type PaperKey = keyof typeof papers
type Props = { params: Promise<{ id: string; papel: string }>; searchParams: SearchParams }

const paperOf = async (params: Props["params"]) => choiceParam((await params).papel, Object.keys(papers) as PaperKey[])
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: papers[(await paperOf(params)) ?? "solicitud"] })

async function RequestSheet({ junta, account, code }: SheetProps) {
  return <RequestPaper junta={junta} account={account} number={code} categories={(await listCategories()).map((category) => category.name)} />
}

async function ContractSheet({ junta, account, code }: SheetProps) {
  const [{ text }, values] = await Promise.all([getContract(), contractValues(account)]), blanks = blanksIn(text, values), { contractOn } = account.connection
  return <>
    <div className="no-print paper-notes">
      {contractOn ? <Notice tone="good" title={`Firmado el ${formatDay(contractOn)}`}>Vale la copia en papel que se firmó. Si después cambiaron los aranceles o el texto, acá se ve con lo de hoy.</Notice>
        : <Notice title="Todavía no está firmado">Imprimí dos copias, una para cada parte. Cuando lo firme, anotá la fecha en su cuenta.</Notice>}
      {blanks.length > 0 && <Notice tone="warn" title="Va a salir con renglones para completar">{joinWords(blanks)}.</Notice>}
    </div>
    <ContractPaper junta={junta} number={code} text={text} values={values} />
  </>
}

async function StatementSheet(props: SheetProps) {
  const id = props.account.connection.id, [debts, favor, rows] = await Promise.all([owedOn(id, props.today), favorOf(id), accountStatement(id)])
  return <StatementPaper {...props} debts={debts} favor={favor} rows={rows} />
}

async function ClearanceSheet({ canCollect, ...props }: SheetProps & { canCollect: boolean }) {
  const id = props.account.connection.id, clearance = await clearanceOf(id, props.today)
  if (clearance.cleared) return <ClearancePaper {...props} clearance={clearance} />
  return <Notice tone="bad" title={`No se puede dar: debe ${gs(clearance.owed)}`} action={canCollect && <Link href={`/cobros?cuenta=${id}`} className={linkButton()}><Wallet data-icon="inline-start" /> Cobrar</Link>}>La constancia dice que el inmueble no tiene ninguna deuda, ni siquiera sin vencer. El detalle está en su estado de cuenta.</Notice>
}

export default async function AccountPaperPage({ params, searchParams }: Props) {
  const user = await requirePage(viewers), id = idParam((await params).id), paper = await paperOf(params), account = id && paper ? await getAccount(id) : null
  if (!id || !paper || !account) notFound()
  const junta = await getSettings(), changeId = idParam((await searchParams).cambio), damage = paper === "liquidacion" && changeId ? await getDamage(changeId) : null
  if (paper === "liquidacion" && damage?.connectionId !== id) notFound()
  const props: SheetProps = { junta, account, code: accountCode(junta.accountPrefix, account.connection.number), today: localDate(new Date()) }
  return <>
    <PageHeading eyebrow={`Cuenta ${props.code}`} title={papers[paper]} description={account.customer.name}>
      <Link href={`/socios/${id}`} className={linkButton()}><ArrowLeft data-icon="inline-start" /> Su cuenta</Link><PrintButton />
    </PageHeading>
    <SectionTabs label="Papeles de la cuenta" current={paper} items={(Object.keys(papers) as PaperKey[]).filter((key) => key !== "liquidacion" || damage).map((key) => ({ key, label: papers[key], href: `/socios/${id}/papeles/${key}${key === "liquidacion" ? `?cambio=${changeId}` : ""}` }))} />
    {paper === "solicitud" && <RequestSheet {...props} />}
    {paper === "contrato" && <ContractSheet {...props} />}
    {paper === "estado-de-cuenta" && <StatementSheet {...props} />}
    {paper === "no-adeudar" && <ClearanceSheet {...props} canCollect={staff.includes(user.role)} />}
    {damage && <DamagePaper {...props} damage={damage} />}
  </>
}
