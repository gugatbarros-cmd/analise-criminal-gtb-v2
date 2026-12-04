import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelEmbeddingIndex, getSimilarSeries, getSimilarStatus, getSimilarToRecord, saveEmbeddingModel, searchSimilarCases,
  startEmbeddingIndex, type SimilarCase, type SimilarSource,
} from '../services/api'
import { jobPercent, modelLabel, seriesDays, similarityLabel } from '../services/ai-engine'
import { bpmCities } from '../services/report-model'
import '../ai-engine.css'

const sourceLabel: Record<SimilarSource, string> = { ocorrencias: 'Ocorrências', mvi_cad: 'MVI CAD', mvi_neac: 'MVI NEAC' }

function CaseCard({ item, onNeighbours }: { item: SimilarCase; onNeighbours?: (item: SimilarCase) => void }) {
  return <article className="cad-review-case similar-case">
    <div><strong>{item.occurrence || 'Ocorrência sem número'} · {sourceLabel[item.source]}</strong>
      <small>{item.event_date} · {item.municipality} · {item.nature || item.category || 'Natureza não informada'}</small></div>
    {item.similarity !== null && <p className="similar-score">{similarityLabel(item.similarity)}</p>}
    {item.narratives.length > 0 && <details><summary>Ler relato</summary>{item.narratives.map((value, index) =>
      <p key={index} className="cad-review-narrative">{value}</p>)}</details>}
    {onNeighbours && <div className="cad-review-actions"><button type="button" onClick={() => onNeighbours(item)}>Ver casos parecidos com este</button></div>}
  </article>
}

export function SimilarCases() {
  const client = useQueryClient()
  const [text, setText] = useState('')
  const [source, setSource] = useState<SimilarSource | ''>('')
  const [city, setCity] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [days, setDays] = useState(90)
  const [threshold, setThreshold] = useState(0.8)
  const [anchor, setAnchor] = useState<SimilarCase | null>(null)
  const engine = useQuery({ queryKey: ['similar-status'], queryFn: getSimilarStatus,
    refetchInterval: query => query.state.data?.job.state === 'running' ? 2000 : 15000 })
  const refresh = () => { void client.invalidateQueries({ queryKey: ['similar-status'] }); void client.invalidateQueries({ queryKey: ['similar-series'] }) }
  const model = useMutation({ mutationFn: saveEmbeddingModel, onSuccess: refresh })
  const index = useMutation({ mutationFn: () => startEmbeddingIndex(), onSuccess: refresh })
  const cancel = useMutation({ mutationFn: cancelEmbeddingIndex, onSuccess: refresh })
  const search = useMutation({ mutationFn: () => searchSimilarCases({ text, source: source || undefined, city, start, end, limit: 10 }),
    onSuccess: () => setAnchor(null) })
  const neighbours = useMutation({ mutationFn: (item: SimilarCase) => getSimilarToRecord(item), onMutate: item => setAnchor(item) })
  const job = engine.data?.job
  const running = job?.state === 'running'
  const ready = !!engine.data?.available && !!engine.data.model && engine.data.summary.indexed > 0
  const series = useQuery({ queryKey: ['similar-series', days, threshold, engine.data?.model], queryFn: () => getSimilarSeries(days, threshold),
    enabled: ready && !running, retry: false })
  const error = [model, index, cancel, search, neighbours].find(item => item.isError)?.error
  const results = anchor ? neighbours.data?.items : search.data?.items

  return <section className="panel ai-engine similar-cases" aria-labelledby="similar-title">
    <div className="section-head"><div><p className="eyebrow">Soluções IA · Ollama</p><h2 id="similar-title">Casos parecidos e séries</h2></div>
      <span>{engine.data?.available ? `${engine.data.summary.indexed.toLocaleString('pt-BR')} relatos indexados` : 'Ollama indisponível'}</span></div>
    <p className="muted">Transforma os relatos em vetores neste computador para achar ocorrências com o mesmo modo de agir, mesmo quando as palavras são diferentes.
      A semelhança indica onde olhar; confirme sempre lendo os relatos. Os vetores ficam só no banco local e não entram na sincronização online.</p>
    {engine.isPending && <p role="status">Verificando o Ollama…</p>}
    {engine.data && !engine.data.available && <div className="ai-setup" role="status">
      <strong>O Ollama não está respondendo neste computador.</strong>
      <small>Abra o Ollama e volte a esta tela; ela se atualiza sozinha.</small></div>}
    {engine.data?.available && <>
      {!engine.data.models.length && <p className="cad-review-signal">Nenhum modelo de embeddings instalado. No terminal: <code>ollama pull bge-m3</code> (cerca de 1,2 GB, entende português).</p>}
      {!!engine.data.models.length && <div className="ai-controls">
        <label>Modelo de embeddings<select value={engine.data.model || ''} disabled={running || model.isPending}
          onChange={event => model.mutate(event.target.value)}>
          {engine.data.models.map(item => <option key={item.name} value={item.name}>{modelLabel(item)}</option>)}</select></label>
        {running ? <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Interromper</button>
          : <button type="button" className="primary" disabled={index.isPending || !engine.data.model} onClick={() => index.mutate()}>Indexar relatos pendentes</button>}
      </div>}
      <small className="muted">Sem placa de vídeo, o bge-m3 indexa cerca de 4 relatos por segundo. Só entram relatos novos ou alterados; trocar de modelo exige indexar de novo.</small>
    </>}
    {job && job.state !== 'idle' && <div className="ai-job" role="status">
      <div className="ai-bar"><span style={{ width: `${jobPercent(job)}%` }} /></div>
      <p>{job.message} {job.total > 0 && `${job.processed} de ${job.total}${job.failures ? ` · ${job.failures} sem resposta válida` : ''}`}</p>
    </div>}
    {error && <p role="alert">{error.message}</p>}

    {ready && <>
      <h3>Buscar pelo modo de agir</h3>
      <label>Descreva o caso<textarea value={text} maxLength={1000} placeholder="Ex.: dupla em motocicleta aborda vítima a pé e leva o celular"
        onChange={event => setText(event.target.value)} /></label>
      <div className="cad-review-filters similar-filters">
        <label>Base<select value={source} onChange={event => setSource(event.target.value as SimilarSource | '')}>
          <option value="">Todas</option>{Object.entries(sourceLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Município<select value={city} onChange={event => setCity(event.target.value)}>
          <option value="">Todos</option>{bpmCities.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>De<input type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
        <label>Até<input type="date" value={end} onChange={event => setEnd(event.target.value)} /></label>
        <button type="button" className="primary" disabled={text.trim().length < 5 || search.isPending} onClick={() => search.mutate()}>
          {search.isPending ? 'Buscando…' : 'Buscar parecidos'}</button>
      </div>
      {anchor && <p className="muted">Casos parecidos com {anchor.occurrence || 'a ocorrência selecionada'} ({anchor.event_date}, {anchor.municipality}).
        <button type="button" className="link-button" onClick={() => setAnchor(null)}>Voltar à busca</button></p>}
      {neighbours.isPending && <p role="status">Procurando casos parecidos…</p>}
      {results?.map(item => <CaseCard key={`${item.source}-${item.natural_key}`} item={item} onNeighbours={value => neighbours.mutate(value)} />)}
      {results && !results.length && <p className="muted">Nenhum caso indexado nesse recorte.</p>}

      <h3>Possíveis séries de CVP</h3>
      <p className="muted">Grupos de três ou mais CVP no mesmo município, com relatos muito parecidos e até 30 dias entre um caso e o próximo.</p>
      <div className="cad-review-filters">
        <label>Período<select value={days} onChange={event => setDays(Number(event.target.value))}>
          <option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option><option value={180}>Últimos 180 dias</option><option value={365}>Últimos 365 dias</option></select></label>
        <label>Exigência<select value={threshold} onChange={event => setThreshold(Number(event.target.value))}>
          <option value={0.85}>Muito parecidos (85%)</option><option value={0.8}>Parecidos (80%)</option><option value={0.75}>Mais amplo (75%)</option></select></label>
      </div>
      {series.isPending && <p role="status">Procurando séries…</p>}
      {series.isError && <p role="alert">{series.error.message}</p>}
      {series.data?.items.map(group => <details key={`${group.municipality}-${group.start}-${group.cases[0]?.natural_key}`} className="similar-series">
        <summary><strong>{group.municipality}</strong> · {group.cases.length} casos em {seriesDays(group.start, group.end)} dias ({group.start} a {group.end}){group.natures.length ? ` · ${group.natures.join(', ')}` : ''}</summary>
        {group.cases.map(item => <CaseCard key={item.natural_key} item={item} />)}
      </details>)}
      {series.data && !series.data.items.length && <p className="muted">Nenhuma série encontrada com essa exigência.</p>}
    </>}
    {engine.data?.available && !!engine.data.model && !engine.data.summary.indexed && !running &&
      <p className="muted">Indexe os relatos para habilitar a busca e as séries.</p>}
  </section>
}
