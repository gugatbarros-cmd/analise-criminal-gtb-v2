import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  aiMotives, cancelMotiveReading, getMotiveReviews, getMotiveStatus, reviewMotive, startMotiveReading,
  type AiMotive, type MotiveCase,
} from '../services/api'
import { confidenceLabel } from '../services/ai-engine'

const sourceLabel = { mvi_cad: 'MVI CAD', mvi_neac: 'MVI NEAC', ocorrencias: 'Tentativa de homicídio' } as const

function MotiveItem({ item, busy, onDecision }: { item: MotiveCase; busy: boolean; onDecision: (item: MotiveCase, motive: AiMotive | null) => void }) {
  const [choice, setChoice] = useState<AiMotive>(item.decision || item.ai_motive)
  return <article className="cad-review-case">
    <div><strong>{item.occurrence || 'Ocorrência sem número'} · {sourceLabel[item.source]}</strong>
      <small>{item.event_date} · {item.municipality} · {item.category || 'Natureza não informada'}</small></div>
    <div className="ai-compare">
      <p><span>Regras</span><strong>{item.rule_motive}</strong></p>
      <p><span>IA · confiança {confidenceLabel(item.confidence)}</span><strong>{item.ai_motive}</strong>
        <small>Autores: {item.authors}{item.motorcycle ? ' · com motocicleta' : ''}</small></p>
    </div>
    {item.evidence && <blockquote className="ai-evidence">“{item.evidence}”</blockquote>}
    {!item.evidence_found && <p className="cad-review-signal">O trecho citado pela IA não foi encontrado no relato. Leia antes de decidir.</p>}
    {item.decision && <p>Conferido: <strong>{item.decision}</strong> por {item.reviewer}</p>}
    {item.narratives.length > 0 && <details><summary>Ler relato</summary>{item.narratives.map((value, index) =>
      <p key={index} className="cad-review-narrative">{value}</p>)}</details>}
    <div className="cad-review-actions">
      <label>Motivação<select value={choice} onChange={event => setChoice(event.target.value as AiMotive)}>
        {aiMotives.map(value => <option key={value}>{value}</option>)}</select></label>
      <button type="button" className="primary" disabled={busy} onClick={() => onDecision(item, choice)}>Confirmar motivação</button>
      {!item.decision && <button type="button" disabled={busy} onClick={() => onDecision(item, item.rule_motive)}>Manter regra</button>}
      {item.decision && <button type="button" disabled={busy} onClick={() => onDecision(item, null)}>Reabrir</button>}
    </div>
  </article>
}

/** Leitura da motivação provável de MVI e tentativas pela IA local, com conferência humana. */
export function MotiveEngine({ available, model }: { available: boolean; model: string | null }) {
  const client = useQueryClient()
  const [limit, setLimit] = useState('20')
  const [status, setStatus] = useState('pending')
  const [page, setPage] = useState(1)
  const state = useQuery({ queryKey: ['ai-motives'], queryFn: getMotiveStatus,
    refetchInterval: query => query.state.data?.job.state === 'running' ? 2000 : 15000 })
  const reviews = useQuery({ queryKey: ['ai-motive-reviews', status, page], queryFn: () => getMotiveReviews(page, status) })
  const refresh = () => { void client.invalidateQueries({ queryKey: ['ai-motives'] }); void client.invalidateQueries({ queryKey: ['ai-motive-reviews'] }); void client.invalidateQueries({ queryKey: ['insights-dataset'] }) }
  const start = useMutation({ mutationFn: () => startMotiveReading(limit === 'all' ? undefined : Number(limit)), onSuccess: refresh })
  const cancel = useMutation({ mutationFn: cancelMotiveReading, onSuccess: refresh })
  const decision = useMutation({ mutationFn: ({ item, motive }: { item: MotiveCase; motive: AiMotive | null }) => reviewMotive(item, motive), onSuccess: refresh })
  const job = state.data?.job
  const running = job?.state === 'running'
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) refresh()
    wasRunning.current = running
  }, [running])
  const error = [start, cancel, decision].find(item => item.isError)?.error
  const summary = state.data?.summary
  return <div className="ai-motives">
    <h3>Motivação provável e dinâmica</h3>
    <p className="muted">Lê os relatos de MVI e de tentativas de homicídio e sugere a motivação (drogas ou facção, desentendimento, passional, patrimonial, vingança), o número de autores e o uso de motocicleta. Vale na central de inteligência quando a IA cita um trecho literal do relato com confiança de 70% ou mais, ou quando você confirma; sem isso, valem as regras por termos explícitos.</p>
    {available && <div className="ai-controls">
      <label>Quantidade<select value={limit} disabled={running} onChange={event => setLimit(event.target.value)}>
        <option value="20">20 relatos</option><option value="100">100 relatos</option><option value="all">Todos os pendentes</option></select></label>
      {running ? <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Interromper</button>
        : <button type="button" className="primary" disabled={start.isPending || !model} onClick={() => start.mutate()}>Ler motivação com IA</button>}
    </div>}
    {job && job.state !== 'idle' && <div className="ai-job" role="status">
      <div className="ai-bar"><span style={{ width: `${job.total ? Math.round(100 * job.processed / job.total) : 100}%` }} /></div>
      <p>{job.message} {job.total > 0 && `${job.processed} de ${job.total}${job.failures ? ` · ${job.failures} sem resposta válida` : ''}`}</p>
    </div>}
    {summary && <dl className="ai-summary">
      <div><dt>Casos no escopo</dt><dd>{summary.scope}</dd></div>
      <div><dt>Relatos lidos</dt><dd>{summary.classified}</dd></div>
      <div><dt>Com motivação comprovada</dt><dd>{summary.identified}</dd></div>
      <div><dt>Divergem da regra</dt><dd>{summary.pending}</dd></div>
      <div><dt>Conferidos</dt><dd>{summary.reviewed}</dd></div>
    </dl>}
    {error && <p role="alert">{error.message}</p>}
    <div className="cad-review-filters"><label>Exibir <select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}>
      <option value="pending">Pendentes</option><option value="reviewed">Conferidos</option><option value="all">Todos</option></select></label></div>
    {reviews.data?.items.map(item => <MotiveItem key={`${item.source}-${item.natural_key}-${item.decision}`} item={item} busy={decision.isPending}
      onDecision={(selected, motive) => decision.mutate({ item: selected, motive })} />)}
    {reviews.data && !reviews.data.total && <p className="muted">Nenhuma divergência de motivação nesta lista.</p>}
    {!!reviews.data?.total && <div className="pager"><button type="button" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Anterior</button>
      <span>Página {page}</span><button type="button" disabled={page * reviews.data.size >= reviews.data.total} onClick={() => setPage(value => value + 1)}>Próxima</button></div>}
  </div>
}
