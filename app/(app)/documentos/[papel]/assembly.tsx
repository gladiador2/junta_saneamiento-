import { Blank, Paper, PaperChecks, PaperFacts, PaperLines, Signatures, type Letterhead } from "@/components/paper"
import { assemblyLabels, candidateRules, hourAfter, quorumOf, type Assembly } from "@/lib/domain/assembly"
import { dayInWords, formatDay, weekdayInWords } from "@/lib/domain/dates"
import { accountCode, counted } from "@/lib/domain/labels"
import { formatGs } from "@/lib/domain/money"
import type { Voter } from "@/lib/services/papers"

export type AssemblyProps = { junta: Letterhead & { accountPrefix: string }; assembly: Assembly; today: string }

/** «el sábado 20 de febrero de 2027, a las 08:00, en la escuela», con un renglón para lo que falte */
const When = ({ assembly: { on, time, place } }: { assembly: Assembly }) => <>el <strong>{on ? `${weekdayInWords(on)} ${dayInWords(on)}` : <Blank />}</strong>, a las <strong>{time || <Blank short />}</strong> horas, en <strong>{place || <Blank />}</strong></>
const Agenda = ({ items }: { items: string[] }) => (items.length ? <ol className="paper-agenda">{items.map((item, at) => <li key={at}>{item}</li>)}</ol> : <PaperLines count={4} />)
const nameOf = ({ kind }: Assembly) => assemblyLabels[kind].toLowerCase()

export function SummonsPaper({ junta, assembly, today }: AssemblyProps) {
  const { kind, time, agenda, posts } = assembly
  return <Paper junta={junta} title="CONVOCATORIA" detail={<span>Fecha: {formatDay(today)}</span>}>
    <h1>{assemblyLabels[kind]} de socios</h1>
    <p>La Comisión Directiva de la {junta.legalName} convoca a todos sus socios a la {nameOf(assembly)}, que se hace <When assembly={assembly} />.</p>
    <h2>Orden del día</h2>
    <Agenda items={agenda} />
    {posts.length > 0 && <><h2>Cargos que se eligen</h2><p>{posts.join(", ")}.</p><p>El voto para elegir autoridades es secreto. Puede postularse todo socio con derecho a voto que cumpla los requisitos del Estatuto. La ficha se retira en la oficina de la junta.</p></>}
    {kind === "ordinaria" && <p>La memoria, el balance general, el inventario y el cuadro de resultados acompañan esta convocatoria y están a disposición de los socios en la oficina de la junta.</p>}
    {kind === "extraordinaria" && <p>En esta asamblea solo se tratan los asuntos de este orden del día.</p>}
    <h2>Quiénes participan</h2>
    <p>Todos los socios tienen voz. Vota quien está al día con la junta: quien debe algo vencido puede ponerse al día antes de que empiece. Cada socio tiene un solo voto, aunque tenga varias conexiones, y no lo puede dar por poder. Las personas jurídicas votan por medio de su representante.</p>
    <p>Si a la hora fijada no está la mitad más uno de los socios habilitados, la asamblea empieza {time ? <>a las <strong>{hourAfter(time)}</strong> horas</> : "una hora después"} con los que estén presentes.</p>
    <Signatures names={["Presidente", "Secretario"]} />
  </Paper>
}

/** A quiénes se les avisa, y qué se le pide a cada uno */
const recipients: [string, string][] = [
  ["Servicio Nacional de Saneamiento Ambiental (SENASA)", "Quedamos a disposición por cualquier consulta."],
  ["Tribunal Electoral Independiente de la junta", "Pedimos que habilite el padrón de socios y, si se eligen autoridades, que tome a su cargo la elección."],
  ["Juzgado Electoral de la jurisdicción", "Quedamos a disposición por cualquier consulta."],
  ["Municipalidad", "Pedimos que designe a su representante ante la Comisión Directiva."],
]
export const LettersPaper = ({ junta, assembly, today }: AssemblyProps) => recipients.map(([name, request]) =>
  <Paper key={name} junta={junta} title="NOTA" detail={<span>Fecha: {formatDay(today)}</span>}>
    <p>Señores<br /><strong>{name}</strong><br />Presente</p>
    <p>De nuestra consideración:</p>
    <p>Les comunicamos que la {junta.legalName} convoca a sus socios a la {nameOf(assembly)}, que se hace <When assembly={assembly} />.</p>
    {assembly.posts.length > 0 && <p>En ella se eligen estos cargos: {assembly.posts.join(", ").toLowerCase()}.</p>}
    <p>Adjuntamos una copia de la convocatoria, con el orden del día. {request}</p>
    <p>Los saludamos atentamente.</p>
    <Signatures names={["Presidente", "Secretario", "Recibido por: firma, sello y fecha"]} />
  </Paper>)

const accountsOf = (prefix: string, { accounts }: Voter) => accounts.map((number) => accountCode(prefix, number)).join(", ")
const Heading = ({ title, assembly, children }: { title: string; assembly: Assembly; children: React.ReactNode }) => <><h1>{title}</h1><p>{assemblyLabels[assembly.kind]}{assembly.on && ` del ${dayInWords(assembly.on)}`}. {children}</p></>

export function RollPaper({ junta, assembly, today, roll }: AssemblyProps & { roll: Voter[] }) {
  const voters = roll.filter((row) => row.enabled)
  return <Paper junta={junta} title="PADRÓN" detail={<span>Al {formatDay(today)}</span>}>
    <Heading title="Socios habilitados para votar" assembly={assembly}>{counted(voters.length, "socio habilitado", "socios habilitados")}: hay quórum con {quorumOf(voters.length)}. Una hora después de la fijada, se empieza con los que estén.</Heading>
    <table className="paper-table"><thead><tr><th>N.º</th><th className="paper-left">Socio</th><th className="paper-left">Documento</th><th className="paper-left">Cuentas</th></tr></thead>
      <tbody>{voters.map((row, at) => <tr key={row.id}><td>{at + 1}</td><td className="paper-left">{row.name}</td><td className="paper-left">{row.document}</td><td className="paper-left">{accountsOf(junta.accountPrefix, row)}</td></tr>)}</tbody></table>
    <Signatures names={["Tribunal Electoral Independiente", "Secretario"]} />
  </Paper>
}

/** Con lo que debe cada uno: es para la mesa, no para pegar en la pared */
export function UnpaidPaper({ junta, assembly, today, roll }: AssemblyProps & { roll: Voter[] }) {
  const debtors = roll.filter((row) => !row.enabled)
  return <Paper junta={junta} title="USO INTERNO" detail={<span>Al {formatDay(today)}</span>}>
    <Heading title="Socios con voz y sin voto" assembly={assembly}>{debtors.length ? "Tienen algo vencido. Votan si lo pagan antes de que empiece la asamblea." : "Ninguno: todos los socios están al día."}</Heading>
    {debtors.length > 0 && <table className="paper-table"><thead><tr><th>N.º</th><th className="paper-left">Socio</th><th className="paper-left">Documento</th><th className="paper-left">Cuentas</th><th>Vencido, Gs.</th></tr></thead>
      <tbody>{debtors.map((row, at) => <tr key={row.id}><td>{at + 1}</td><td className="paper-left">{row.name}</td><td className="paper-left">{row.document}</td><td className="paper-left">{accountsOf(junta.accountPrefix, row)}</td><td>{formatGs(row.overdue)}</td></tr>)}</tbody></table>}
    <p className="paper-small">Lleva datos personales: no se publica ni se entrega a otras personas.</p>
  </Paper>
}

export const AttendancePaper = ({ junta, assembly, today, roll }: AssemblyProps & { roll: Voter[] }) => <Paper junta={junta} title="ASISTENCIA" detail={<span>Padrón al {formatDay(today)}</span>}>
  <Heading title="Planilla de asistencia" assembly={assembly}>Quien figura con «voz» puede votar si antes de empezar paga lo que tiene vencido.</Heading>
  <table className="paper-table paper-signing"><thead><tr><th>N.º</th><th className="paper-left">Socio</th><th className="paper-left">Documento</th><th className="paper-left">Tiene</th><th className="paper-left">Firma</th></tr></thead>
    <tbody>{roll.map((row, at) => <tr key={row.id}><td>{at + 1}</td><td className="paper-left">{row.name}</td><td className="paper-left">{row.document}</td><td className="paper-left">{row.enabled ? "voz y voto" : "voz"}</td><td /></tr>)}</tbody></table>
  <PaperFacts items={[["Presentes con derecho a voto", null], ["Empezó a las", null]]} />
  <Signatures names={["Presidente de la Asamblea", "Secretario de Actas"]} />
</Paper>

export const CandidatePaper = ({ junta, assembly }: AssemblyProps) => <Paper junta={junta} title="CANDIDATURA" detail={<span>Fecha: <Blank short /></span>}>
  <Heading title="Ficha de inscripción de un candidato" assembly={assembly}>Se presenta al Tribunal Electoral Independiente.</Heading>
  <PaperFacts items={[["Nombre y apellido", null, "wide"], ["C.I. N.º", null], ["Cuenta N.º", null], ["Domicilio", null], ["Teléfono", null], ["Lista", null]]} />
  <h2>Cargo al que se postula</h2>
  {assembly.posts.length ? <PaperChecks inline items={assembly.posts} /> : <PaperLines count={1} />}
  <h2>Declaro bajo juramento que</h2>
  <PaperChecks items={candidateRules} />
  <p>Sé que los cargos no se pagan, y me comprometo a cumplir el Estatuto si resulto electo.</p>
  <Signatures names={["Firma y aclaración del candidato", "Recibido por el Tribunal: firma, fecha y hora"]} />
</Paper>

export function MinutesPaper({ junta, assembly, roll }: AssemblyProps & { roll: Voter[] }) {
  const { on, time, place, agenda, posts } = assembly, voters = roll.filter((row) => row.enabled).length
  return <Paper junta={junta} title="ACTA" number="N.º ________">
    <h1>Acta de la {nameOf(assembly)}</h1>
    <p>El {on ? <strong>{dayInWords(on)}</strong> : <Blank />}, a las {time || <Blank short />} horas, en {place || <Blank />}, se reúnen los socios de la {junta.legalName} en {nameOf(assembly)}, convocada por la Comisión Directiva.</p>
    <p>El padrón tiene {counted(voters, "socio habilitado", "socios habilitados")}. Están presentes <Blank short /> con derecho a voto. La asamblea empieza a las <Blank short /> horas, en:</p>
    <PaperChecks inline items={["primera convocatoria, con la mitad más uno", "segunda convocatoria, con los presentes"]} />
    <h2>Se trató el orden del día</h2>
    {(agenda.length ? agenda : ["", "", "", ""]).map((item, at) => <section key={at} className="paper-item"><h3>{at + 1}. {item || <Blank />}</h3><PaperLines count={4} /></section>)}
    {posts.length > 0 && <section className="paper-item"><h2>Resultaron electos</h2><PaperFacts items={posts.map((post) => [post, null])} /></section>}
    <p>Sin otros asuntos, la asamblea termina a las <Blank short /> horas. Leída el acta, la firman:</p>
    <Signatures names={["Presidente de la Asamblea", "Secretario de Actas", "Secretario de Actas", "Asambleísta: firma, aclaración y C.I.", "Asambleísta: firma, aclaración y C.I.", "Asambleísta: firma, aclaración y C.I."]} />
  </Paper>
}
