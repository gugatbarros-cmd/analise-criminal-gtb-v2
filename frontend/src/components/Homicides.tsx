import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addManualMvi, dismissHomicide, getHomicideFollowup, reviewMviCad, type HomicideCase, type HomicideFollowup, type HomicidePerson, type HomicideStatus } from '../services/api'
import '../iml-check.css'

const categories = ['Homicídio doloso', 'Feminicídio', 'Latrocínio', 'Lesão corporal seguida de morte']
const tone: Record<HomicideStatus, string> = { sem_vitima: 'alert', neac_fora: 'alert', conferir: 'warn', contado: 'ok', tentativa: 'neutral', a_esclarecer: 'neutral', descartado: 'neutral' }
const br = (value?: string | null) => value ? value.slice(0, 10).split('-').reverse().join('/') : ''
const monthLabel = (value: string) => value.split('-').reverse().join('/')
const plural = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`

export type Answer = { kind: 'person'; person: HomicidePerson; decision: 'confirmed' | 'rejected' | 'pending'; category?: string; note: string; deathDate: string }
  | { kind: 'manual'; victim: string; category: string; note: string; deathDate: string } | { kind: 'dismiss'; note: string; undo?: boolean }

/** Como o total do MVI CAD se forma a partir das ocorrências de homicídio. */
export function balance(data: HomicideFollowup): string {
  const parts = [`${plural(data.homicides_counted, 'homicídio com vítima contada', 'homicídios com vítima contada')}`]
  if (data.extra_victims) parts.push(`+ ${plural(data.extra_victims, 'vítima a mais', 'vítimas a mais')} em ocorrência com mais de um morto`)
  if (data.outside_homicide) parts.push(`+ ${plural(data.outside_homicide, 'vítima confirmada', 'vítimas confirmadas')} em ocorrência de outra natureza`)
  return `${parts.join(' ')} = ${data.mvi_cad} no MVI CAD`
}

/** A referência é obrigatória quando a decisão muda a contagem. */
export const needsReference = (person: HomicidePerson) => !person.counted

export function CaseReview({ item, busy, onDecide }: { item: HomicideCase; busy: boolean; onDecide: (answer: Answer) => void }) {
  const firstNeac = item.neac.find(entry => entry.status !== 'confirmado')
  const [note, setNote] = useState('')
  const [deathDate, setDeathDate] = useState('')
  const [category, setCategory] = useState(categories[0])
  const [victim, setVictim] = useState(firstNeac?.victim || '')
  const short = note.trim().length < 12
  return <div className="iml-case" role="group" aria-label={`Conferência da ocorrência ${item.occurrence}`}>
    {item.narratives.length ? item.narratives.map((text, index) => <p key={index} className="cad-review-narrative">{text}</p>)
      : <p className="muted">Sem relato nas bases do CAD para esta ocorrência.</p>}
    {item.neac.length > 0 && <div className="cad-review-neac"><strong>NEAC</strong><ul>{item.neac.map((entry, index) =>
      <li key={index}>{entry.victim} · {br(entry.event_date)} · {entry.municipality} · {entry.label}</li>)}</ul></div>}
    <div className="cad-review-evidence">
      <label>Referência (obrigatória para incluir, retirar ou descartar)<textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)}
        placeholder="Ex.: relato do CAD, laudo do IML, NEAC ou boletim complementar" /></label>
      <label>Data do óbito, se conhecida<input type="date" min={item.event_date} value={deathDate} onChange={event => setDeathDate(event.target.value)} /></label>
      <label>Classificação<select value={category} onChange={event => setCategory(event.target.value)}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
    </div>
    {item.people.length > 0 && <><strong>Pessoas no MVI CAD</strong><ul className="homicide-people">{item.people.map(person => <li key={person.natural_key}>
      <div><strong>{person.victim}</strong>{person.manual && ' (incluída à mão)'}
        <small>{[person.role || 'sem envolvimento', person.death ? `óbito: ${person.death}` : 'óbito em branco', person.age ? `${person.age} anos` : '', person.nature].filter(Boolean).join(' · ')}</small>
        <small>{person.counted ? 'Contada no MVI CAD' : 'Fora da contagem'}{person.decision ? ` · ${person.decision === 'confirmed' ? 'confirmada' : 'descartada'} por ${person.reviewer} em ${br(person.reviewed_at)}` : ''}{person.note ? ` · ${person.note}` : ''}</small></div>
      {person.can_confirm && <div className="cad-review-actions">
        {person.decision !== 'confirmed' && <button type="button" className="primary" disabled={busy || (needsReference(person) && short)}
          onClick={() => onDecide({ kind: 'person', person, decision: 'confirmed', category: person.counted ? person.category : category, note, deathDate })}>{person.counted ? 'Reconfirmar' : 'Incluir no MVI'}</button>}
        {person.counted ? <button type="button" disabled={busy || short} onClick={() => onDecide({ kind: 'person', person, decision: 'rejected', note, deathDate: '' })}>Retirar do MVI</button>
          : person.decision !== 'rejected' && <button type="button" disabled={busy || short} onClick={() => onDecide({ kind: 'person', person, decision: 'rejected', note, deathDate: '' })}>Não é MVI</button>}
        {person.decision && !person.manual && <button type="button" disabled={busy} onClick={() => onDecide({ kind: 'person', person, decision: 'pending', note: '', deathDate: '' })}>Reabrir</button>}
      </div>}
    </li>)}</ul></>}
    <details open={!item.people.some(person => person.can_confirm)}><summary>A vítima não está na lista acima: incluir à mão</summary>
      <div className="cad-review-actions"><label>Nome da vítima (vazio se não identificada)<input value={victim} maxLength={200} onChange={event => setVictim(event.target.value)} /></label>
        <button type="button" className="primary" disabled={busy || short} onClick={() => onDecide({ kind: 'manual', victim, category, note, deathDate })}>Incluir vítima no MVI</button></div>
      <small className="muted">Se o CAD trouxer esta vítima depois, a inclusão à mão sai sozinha para não contar duas vezes.</small>
    </details>
    {item.counted === 0 && (item.dismissal
      ? <p>Descartado por {item.dismissal.reviewer} em {br(item.dismissal.reviewed_at)}: {item.dismissal.note} <button type="button" disabled={busy} onClick={() => onDecide({ kind: 'dismiss', note: '', undo: true })}>Reabrir ocorrência</button></p>
      : <button type="button" disabled={busy || short} onClick={() => onDecide({ kind: 'dismiss', note })}>Ocorrência conferida: não é MVI</button>)}
  </div>
}

function CaseRow({ item, year }: { item: HomicideCase; year: number }) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const decide = useMutation({
    mutationFn: async (answer: Answer) => {
      if (answer.kind === 'person') await reviewMviCad(answer.person.natural_key, answer.person.row_hash, answer.decision, answer.decision === 'confirmed' ? answer.category : undefined, answer.note, answer.deathDate || undefined)
      else if (answer.kind === 'manual') await addManualMvi({ year, occurrence: item.occurrence, victim: answer.victim, category: answer.category, note: answer.note, death_date: answer.deathDate || null })
      else await dismissHomicide({ year, occurrence: item.occurrence, note: answer.note, undo: answer.undo })
    },
    onSuccess: () => { setOpen(false); void client.invalidateQueries() },
  })
  return <article className={`homicide-case iml-${tone[item.status]}`}>
    <div className="homicide-head"><div><strong>{br(item.event_date)} · {item.municipality} · ocorrência {item.occurrence}</strong>
      <small>{item.nature || 'Fora da base geral'}{item.cad_natures.filter(value => value !== item.nature).map(value => ` · no MVI CAD: ${value}`).join('')}</small>
      {item.people.filter(person => person.counted).map(person => <small key={person.natural_key}>Contada: {person.victim}{person.decision === 'confirmed' ? ' ✓ reconfirmada' : ''}</small>)}
      {item.reasons.map(reason => <p key={reason}>{reason}</p>)}</div>
      <div><span className={`iml-badge iml-${tone[item.status]}`}>{item.label}</span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Fechar' : 'Conferir'}</button></div></div>
    {open && <CaseReview item={item} busy={decide.isPending} onDecide={answer => decide.mutate(answer)} />}
    {decide.isError && <p className="error" role="alert">{decide.error.message}</p>}
  </article>
}

const useFollowup = (year: number) => useQuery({ queryKey: ['homicide-followup', year], queryFn: () => getHomicideFollowup(year), staleTime: 60000 })

/** Aviso no dashboard e no MVI CAD enquanto houver homicídio a conferir. */
export function HomicideNotice({ year }: { year: number }) {
  const data = useFollowup(year).data
  if (!data?.pending) return null
  return <section className="notice" aria-label="Homicídios a conferir"><p>{plural(data.pending, 'caso', 'casos')} de {year} a conferir: {data.homicides - data.homicides_counted} de {plural(data.homicides, 'homicídio', 'homicídios')} sem vítima contada no MVI CAD. <a href="#homicidios">Abrir a Conferência de homicídios</a></p></section>
}

export function Summary({ data }: { data: HomicideFollowup }) {
  return <>
    <section className="metrics" aria-label="Resumo da conferência">
      <article><span>Homicídios no CAD</span><strong>{data.homicides}</strong><small>Ocorrências · base geral e MVI CAD</small></article>
      <article><span>MVI CAD</span><strong>{data.mvi_cad}</strong><small>Vítimas contadas · {data.reconfirmed} reconfirmadas</small></article>
      <article><span>MVI NEAC</span><strong>{data.mvi_neac}</strong><small>Vítimas · fonte oficial importada</small></article>
      <article><span>A conferir</span><strong>{data.pending}</strong><small>{data.homicides - data.homicides_counted} homicídio(s) sem vítima contada</small></article>
    </section>
    <p><strong>Como o número se forma:</strong> {balance(data)}.</p>
    <details><summary>Comparar mês a mês</summary><div className="iml-table-wrap"><table className="iml-table"><thead><tr><th>Mês</th><th>Homicídios no CAD</th><th>Vítimas MVI CAD</th><th>Vítimas NEAC</th><th>A conferir</th></tr></thead>
      <tbody>{data.months.map(row => <tr key={row.month}><td>{monthLabel(row.month)}</td><td>{row.homicides}</td><td>{row.mvi_cad}</td><td>{row.mvi_neac}</td><td>{row.pending}</td></tr>)}</tbody></table></div></details>
  </>
}

export function Homicides() {
  const current = new Date().getFullYear()
  const [year, setYear] = useState(current)
  const [filter, setFilter] = useState<HomicideStatus | 'pendentes' | 'todos'>('pendentes')
  const query = useFollowup(year)
  const data = query.data
  const items = (data?.items || []).filter(item => filter === 'todos' || (filter === 'pendentes' ? data!.pending_statuses.includes(item.status) : item.status === filter))
  return <section className="panel iml-check" aria-labelledby="homicides-title">
    <div className="section-head"><div><p className="eyebrow">Acompanhamento</p><h2 id="homicides-title">Conferência de homicídios: CAD × MVI CAD × NEAC</h2></div><span>Dados pessoais ficam só neste computador</span></div>
    <p className="muted">Cada homicídio do CAD é comparado com as vítimas contadas no MVI CAD e com o NEAC. O que não fecha aparece primeiro, com o motivo. O número muda quando você inclui ou retira uma vítima.</p>
    <div className="filters"><label>Ano<select value={year} onChange={event => setYear(Number(event.target.value))}>{[0, 1, 2, 3].map(back => <option key={back}>{current - back}</option>)}</select></label></div>
    {query.isPending && <p role="status">Conferindo os homicídios de {year}…</p>}
    {query.isError && <p className="error" role="alert">{query.error.message}</p>}
    {data && <>
      <Summary data={data} />
      <div className="iml-totals">
        <button type="button" className={`chip${filter === 'pendentes' ? ' selected' : ''}`} onClick={() => setFilter('pendentes')}>A conferir ({data.pending})</button>
        {(Object.keys(data.statuses) as HomicideStatus[]).filter(name => data.totals[name]).map(name => <button type="button" key={name} className={`chip iml-${tone[name]}${filter === name ? ' selected' : ''}`} onClick={() => setFilter(name)}>{data.statuses[name]} ({data.totals[name]})</button>)}
        <button type="button" className={`chip${filter === 'todos' ? ' selected' : ''}`} onClick={() => setFilter('todos')}>Todos ({data.items.length})</button>
      </div>
      {items.length ? items.map(item => <CaseRow key={item.occurrence} item={item} year={year} />) : <p className="muted">Nenhum caso nesta lista.</p>}
      {data.neac_unlinked.length > 0 && <div className="iml-neac-only"><h3>No NEAC, sem ocorrência compatível no CAD ({data.neac_unlinked.length})</h3>
        <ul>{data.neac_unlinked.map((entry, index) => <li key={index}>{br(entry.event_date)} · {entry.victim} · {entry.municipality}</li>)}</ul></div>}
    </>}
  </section>
}
