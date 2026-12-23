import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelAiClassification, getAiNarrativeReviews, getAiStatus, getAiUnidentifiedCases, reviewAiInstrument,
  reviewAiNarrative, saveAiModel, startAiClassification,
  type AiInstrument, type AiNarrativeCase, type AiUnidentifiedCase,
} from '../services/api'
import { aiInstruments, confidenceLabel, heavyModel, jobPercent, modelLabel } from '../services/ai-engine'
import '../ai-engine.css'
import { MotiveEngine } from './MotiveEngine'

const sourceLabel = { mvi_cad: 'MVI CAD', mvi_neac: 'MVI NEAC', ocorrencias: 'Tentativa de homicídio' } as const

function NarrativeCase({ item, busy, onDecision }: {
  item: AiNarrativeCase; busy: boolean; onDecision: (item: AiNarrativeCase, instrument: AiInstrument | null) => void
}) {
  const [choice, setChoice] = useState<AiInstrument>(item.decision || item.ai_instrument)
  return <article className="cad-review-case">
    <div><strong>{item.occurrence || 'Ocorrência sem número'} · {sourceLabel[item.source]}</strong>
      <small>{item.event_date} · {item.municipality} · {item.category || 'Classificação não informada'}</small></div>
    <div className="ai-compare">
      <p><span>Regras atuais</span><strong>{item.rule_instrument}</strong></p>
      <p><span>Sugestão da IA · confiança {confidenceLabel(item.confidence)}</span><strong>{item.ai_instrument}</strong></p>
    </div>
    {item.evidence && <blockquote className="ai-evidence">“{item.evidence}”</blockquote>}
    {!item.evidence_found && <p className="cad-review-signal">O trecho citado pela IA não foi encontrado no relato. Leia o relato antes de decidir.</p>}
    {item.decision && <p>Conferido: <strong>{item.decision}</strong> por {item.reviewer} em {item.reviewed_at}</p>}
    {item.narratives.length > 0 && <details><summary>Ler relato</summary>{item.narratives.map((value, index) =>
      <p key={index} className="cad-review-narrative">{value}</p>)}</details>}
    <div className="cad-review-actions">
      <label>Meio empregado<select value={choice} onChange={event => setChoice(event.target.value as AiInstrument)}>
        {aiInstruments.map(value => <option key={value}>{value}</option>)}</select></label>
      <button type="button" className="primary" disabled={busy} onClick={() => onDecision(item, choice)}>Confirmar meio</button>
      {!item.decision && <button type="button" disabled={busy} onClick={() => onDecision(item, item.rule_instrument)}>Manter regra atual</button>}
      {item.decision && <button type="button" disabled={busy} onClick={() => onDecision(item, null)}>Reabrir</button>}
    </div>
  </article>
}

function UnidentifiedCase({ item, busy, onDecision }: {
  item: AiUnidentifiedCase; busy: boolean; onDecision: (item: AiUnidentifiedCase, instrument: AiInstrument) => void
}) {
  const [choice, setChoice] = useState<AiInstrument>('Não identificado')
  return <article className="cad-review-case">
    <div><strong>{item.occurrence || 'Ocorrência sem número'} · {sourceLabel[item.source]}</strong>
      <small>{item.event_date} · {item.municipality} · {item.category || 'Classificação não informada'}</small></div>
    <p className="muted">{item.ai_read
      ? 'A IA leu o relato e também não identificou o meio.'
      : 'Ainda não lido pela IA — você pode informar o meio pelo relato ou pelo que já apurou.'}</p>
    {item.narratives.length > 0
      ? <details><summary>Ler relato</summary>{item.narratives.map((value, index) =>
          <p key={index} className="cad-review-narrative">{value}</p>)}</details>
      : <p className="cad-review-signal">Este registro não traz relato. Informe o meio só se já o apurou em outra fonte.</p>}
    <div className="cad-review-actions">
      <label>Meio empregado<select value={choice} onChange={event => setChoice(event.target.value as AiInstrument)}>
        {aiInstruments.map(value => <option key={value}>{value}</option>)}</select></label>
      <button type="button" className="primary" disabled={busy} onClick={() => onDecision(item, choice)}>Informar meio</button>
    </div>
  </article>
}

export function AiEngine() {
  const client = useQueryClient()
  const [limit, setLimit] = useState('20')
  const [status, setStatus] = useState('pending')
  const [page, setPage] = useState(1)
  const [missingPage, setMissingPage] = useState(1)
  const engine = useQuery({ queryKey: ['ai-status'], queryFn: getAiStatus,
    refetchInterval: query => query.state.data?.job.state === 'running' ? 2000 : 15000 })
  const reviews = useQuery({ queryKey: ['ai-reviews', status, page], queryFn: () => getAiNarrativeReviews(page, status) })
  const missing = useQuery({ queryKey: ['ai-unidentified', missingPage], queryFn: () => getAiUnidentifiedCases(missingPage) })
  const refresh = () => { void client.invalidateQueries() }
  const model = useMutation({ mutationFn: saveAiModel, onSuccess: refresh })
  const start = useMutation({ mutationFn: () => startAiClassification(limit === 'all' ? undefined : Number(limit)), onSuccess: refresh })
  const cancel = useMutation({ mutationFn: cancelAiClassification, onSuccess: refresh })
  const decision = useMutation({ mutationFn: ({ item, instrument }: { item: AiNarrativeCase; instrument: AiInstrument | null }) =>
    reviewAiNarrative(item, instrument), onSuccess: refresh })
  const resolve = useMutation({ mutationFn: ({ item, instrument }: { item: AiUnidentifiedCase; instrument: AiInstrument }) =>
    reviewAiInstrument(item, instrument), onSuccess: refresh })
  const job = engine.data?.job
  const running = job?.state === 'running'
  // Quando a leitura termina, a fila de conferência ganha casos novos.
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) {
      void client.invalidateQueries({ queryKey: ['ai-reviews'] })
      void client.invalidateQueries({ queryKey: ['ai-unidentified'] })
    }
    wasRunning.current = running
  }, [running, client])
  const selected = engine.data?.models.find(item => item.name === engine.data?.model)
  const error = [model, start, cancel, decision, resolve].find(item => item.isError)?.error

  return <section className="panel ai-engine" aria-labelledby="ai-engine-title">
    <div className="section-head"><div><p className="eyebrow">Soluções IA · Ollama</p><h2 id="ai-engine-title">Motor de IA local</h2></div>
      <span>{engine.data?.available ? `Ollama ${engine.data.version} ativo` : 'Ollama indisponível'}</span></div>
    <p className="muted">Lê os relatos de MVI neste computador para identificar o meio empregado e compara com as regras atuais.
      Nenhum relato sai da máquina. A sugestão da IA não altera os indicadores: só a sua confirmação altera.</p>
    {engine.isPending && <p role="status">Verificando o Ollama…</p>}
    {engine.data && !engine.data.available && <div className="ai-setup" role="status">
      <strong>O Ollama não está respondendo em {engine.data.host}.</strong>
      <ol><li>Instale o Ollama (gratuito) em ollama.com e deixe-o aberto.</li>
        <li>No terminal, baixe um modelo leve: <code>ollama pull qwen3.5:4b</code></li>
        <li>Volte a esta tela; ela se atualiza sozinha.</li></ol>
      <small>Sem o Ollama, o GTB continua funcionando com as regras atuais.</small></div>}
    {engine.data?.available && <>
      {!engine.data.models.length && <p className="cad-review-signal">Nenhum modelo instalado. No terminal: <code>ollama pull qwen3.5:4b</code></p>}
      <div className="ai-controls">
        <label>Modelo<select value={engine.data.model || ''} disabled={running || model.isPending}
          onChange={event => model.mutate(event.target.value)}>
          {engine.data.models.map(item => <option key={item.name} value={item.name}>{modelLabel(item)}</option>)}</select></label>
        <label>Quantidade<select value={limit} disabled={running} onChange={event => setLimit(event.target.value)}>
          <option value="20">20 relatos</option><option value="100">100 relatos</option><option value="all">Todos os pendentes</option></select></label>
        {running ? <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Interromper</button>
          : <button type="button" className="primary" disabled={start.isPending || !engine.data.model} onClick={() => start.mutate()}>Ler relatos com IA</button>}
      </div>
      {heavyModel(selected) && <p className="cad-review-signal">Este modelo ocupa mais de 6 GB e pode deixar o computador lento. Para 8 GB de RAM, prefira um modelo de até 4B.</p>}
      <small className="muted">Sem placa de vídeo, cada relato leva de 20 a 40 segundos. Você pode continuar usando o GTB enquanto a leitura roda.</small>
    </>}
    {job && job.state !== 'idle' && <div className="ai-job" role="status">
      <div className="ai-bar"><span style={{ width: `${jobPercent(job)}%` }} /></div>
      <p>{job.message} {job.total > 0 && `${job.processed} de ${job.total} · ${job.agreements} concordam · ${job.disagreements} para conferir${job.failures ? ` · ${job.failures} sem resposta válida` : ''}`}</p>
    </div>}
    {engine.data && <dl className="ai-summary">
      <div><dt>Relatos lidos</dt><dd>{engine.data.summary.classified}</dd></div>
      <div><dt>Concordam com as regras</dt><dd>{engine.data.summary.agreements}</dd></div>
      <div><dt>Aguardando conferência</dt><dd>{engine.data.summary.pending}</dd></div>
      <div><dt>Conferidos</dt><dd>{engine.data.summary.reviewed}</dd></div>
    </dl>}
    {error && <p role="alert">{error.message}</p>}

    <h3>Conferir divergências</h3>
    <div className="cad-review-filters"><label>Exibir <select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}>
      <option value="pending">Pendentes</option><option value="reviewed">Conferidos</option><option value="all">Todos</option></select></label></div>
    {reviews.isError && <p role="alert">Não foi possível carregar a fila de conferência.</p>}
    {reviews.data?.items.map(item => <NarrativeCase key={`${item.source}-${item.natural_key}-${item.decision}`} item={item}
      busy={decision.isPending} onDecision={(selectedItem, instrument) => decision.mutate({ item: selectedItem, instrument })} />)}
    {reviews.data && !reviews.data.total && <p className="muted">Nenhuma divergência nesta lista.</p>}
    {!!reviews.data?.total && <div className="pager"><button type="button" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Anterior</button>
      <span>Página {page}</span><button type="button" disabled={page * reviews.data.size >= reviews.data.total} onClick={() => setPage(value => value + 1)}>Próxima</button></div>}

    <h3>Resolver não identificados {!!missing.data?.total && <span className="muted">· {missing.data.total}</span>}</h3>
    <p className="muted">Casos ainda contados como “Não identificado”: a regra não achou o meio e a IA também não — ou o Ollama não rodou.
      Leia o relato e informe o meio; “Não identificado” registra que você conferiu e tira o caso da lista. A contagem só muda com a sua decisão.</p>
    {missing.isError && <p role="alert">Não foi possível carregar os casos não identificados.</p>}
    {missing.data?.items.map(item => <UnidentifiedCase key={`${item.source}-${item.natural_key}`} item={item}
      busy={resolve.isPending} onDecision={(selectedItem, instrument) => resolve.mutate({ item: selectedItem, instrument })} />)}
    {missing.data && !missing.data.total && <p className="muted">Nenhum caso em aberto: todo o MVI e as tentativas têm meio ou conferência.</p>}
    {!!missing.data?.total && <div className="pager"><button type="button" disabled={missingPage === 1} onClick={() => setMissingPage(value => value - 1)}>Anterior</button>
      <span>Página {missingPage}</span><button type="button" disabled={missingPage * missing.data.size >= missing.data.total} onClick={() => setMissingPage(value => value + 1)}>Próxima</button></div>}

    {engine.data && <MotiveEngine available={engine.data.available} model={engine.data.model} />}
  </section>
}
