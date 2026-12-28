import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { confirmMviWithoutNeac, getImlCase, reviewMviCad, type ImlCaseDetail, type ImlCheckItem } from '../services/api'

const categories = ['Homicídio doloso', 'Feminicídio', 'Latrocínio', 'Lesão corporal seguida de morte']
const br = (value?: string | null) => value ? value.slice(0, 10).split('-').reverse().join('/') : ''
type Decision = 'confirmed' | 'rejected' | 'pending'
type Answer = { decision: Decision; category?: string; note?: string; deathDate?: string }

/** Tentativa (ou relato já revisado) usa a revisão que altera o MVI; MVI já contado recebe só a conferência. */
export function changesMvi(item: ImlCheckItem): boolean {
  return item.kind === 'tentativa' || item.manual?.origin === 'revisao'
}

export function CaseData({ detail }: { detail: ImlCaseDetail }) {
  return <>
    {detail.narratives.length ? detail.narratives.map((entry, index) => <div key={index}>
      <strong>Relato · {entry.source}</strong>
      {entry.death_signal && <p className="cad-review-signal">Este relato menciona morte; confira se é afirmativo e se se refere a esta vítima.</p>}
      <p className="cad-review-narrative">{entry.text}</p>
    </div>) : <p className="muted">Nenhum relato no MVI CAD, na ocorrência de mesmo número nem no NEAC. Consulte o complemento da ocorrência ou outra fonte oficial antes de confirmar.</p>}
    {detail.reason && <p className="muted">Situação na regra: {detail.reason}</p>}
    {detail.highlights.length > 0 && <dl className="iml-case-data">{detail.highlights.map(field =>
      <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>}
    {detail.people.length > 0 && <><strong>Outras pessoas na ocorrência</strong><ul>{detail.people.map((person, index) =>
      <li key={index}>{[person.name || 'Sem nome', person.role, person.age != null ? `${person.age} anos` : '', person.death ? `óbito: ${person.death}` : ''].filter(Boolean).join(' · ')}</li>)}</ul></>}
    {detail.fields.length > 0 && <details><summary>Todos os dados da linha do CAD ({detail.fields.length})</summary>
      <dl className="iml-case-data">{detail.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl></details>}
  </>
}

export function DecisionForm({ item, initialNote, initialDeathDate, busy, onDecide }: {
  item: ImlCheckItem; initialNote: string; initialDeathDate: string; busy: boolean; onDecide: (answer: Answer) => void
}) {
  const [note, setNote] = useState(item.manual?.note || initialNote)
  const [deathDate, setDeathDate] = useState(item.manual?.death_date || initialDeathDate)
  const [category, setCategory] = useState(categories.includes(item.category) ? item.category : categories[0])
  const official = changesMvi(item)
  if (item.manual) return <div className="cad-review-actions">
    <p>{item.manual.decision === 'confirmed' ? 'Óbito confirmado' : 'Descartado'} por {item.manual.reviewer} em {br(item.manual.reviewed_at)}
      {item.manual.death_date ? ` · óbito em ${br(item.manual.death_date)}` : ''}{item.manual.note ? ` · referência: ${item.manual.note}` : ''}</p>
    <button type="button" disabled={busy} onClick={() => onDecide({ decision: 'pending' })}>Reabrir conferência</button>
  </div>
  const missing = official && note.trim().length < 12
  return <>
    <div className="cad-review-evidence">
      <label>Referência da confirmação ou motivo do descarte<textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)}
        placeholder="Ex.: relato do CAD, boletim complementar, hospital ou laudo do IML" /></label>
      <label>Data do óbito, se conhecida<input type="date" min={item.event_date} value={deathDate} onChange={event => setDeathDate(event.target.value)} /></label>
      <small>{official ? 'Confirmar inclui a vítima na contagem do MVI CAD. Informe uma referência com pelo menos 12 caracteres.'
        : 'Este caso já está contado no MVI CAD. Confirmar ou descartar aqui registra a sua conferência e não altera a contagem.'}</small>
    </div>
    <div className="cad-review-actions">
      {official && <label>Classificação<select value={category} onChange={event => setCategory(event.target.value)}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>}
      <button type="button" className="primary" disabled={busy || missing} onClick={() => onDecide({ decision: 'confirmed', category, note, deathDate })}>Confirmar óbito</button>
      <button type="button" disabled={busy} onClick={() => onDecide({ decision: 'rejected', note })}>Descartar</button>
    </div>
  </>
}

/** Relato e dados da vítima com a decisão manual, mesmo sem registro no NEAC. Só no GTB local. */
export function ImlCaseReview({ item, initialNote, initialDeathDate, onSaved }: { item: ImlCheckItem; initialNote: string; initialDeathDate: string; onSaved: (item: ImlCheckItem) => void }) {
  const client = useQueryClient()
  const detail = useQuery({ queryKey: ['iml-case', item.natural_key, item.row_hash], queryFn: () => getImlCase(item.natural_key) })
  const decide = useMutation({
    mutationFn: async ({ decision, category, note, deathDate }: Answer): Promise<void> => {
      if (changesMvi(item)) await reviewMviCad(item.natural_key, item.row_hash, decision, decision === 'confirmed' ? category : undefined, note, deathDate || undefined)
      else await confirmMviWithoutNeac(item.natural_key, decision === 'pending' ? null : decision === 'confirmed' ? 'confirmado' : 'descartado', note, deathDate)
    },
    onSuccess: () => { void client.invalidateQueries(); onSaved(item) },
  })
  return <div className="iml-case" role="group" aria-label={`Conferência de ${item.victim}`}>
    {detail.isPending && <p role="status">Carregando relato e dados…</p>}
    {detail.isError && <p className="error" role="alert">{detail.error.message}</p>}
    {detail.data && <CaseData detail={detail.data} />}
    {detail.data && <DecisionForm item={item} initialNote={initialNote} initialDeathDate={initialDeathDate} busy={decide.isPending} onDecide={answer => decide.mutate(answer)} />}
    {decide.isError && <p className="error" role="alert">{decide.error.message}</p>}
  </div>
}
