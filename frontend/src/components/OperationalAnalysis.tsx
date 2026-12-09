import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getOperationalAnalysis, getRecords, type OperationalAnalysis as OperationalAnalysisData, type OperationalKind } from '../services/api'
import { Ranking } from './Ranking'
import '../warrants.css'

const EXECUTED = new Set(['cumprido_conducao', 'cumprido'])
const FAILED = new Set(['nao_localizado', 'fuga'])

/** Desfechos dos mandados citados; clicar num desfecho filtra a relação abaixo. */
function WarrantOutcomes({ analysis, selected, onSelect }: {
  analysis: OperationalAnalysisData; selected: string; onSelect: (status: string) => void
}) {
  const outcomes = analysis.outcomes || []
  const executed = outcomes.filter(item => EXECUTED.has(item.status)).reduce((sum, item) => sum + item.total, 0)
  const failed = outcomes.filter(item => FAILED.has(item.status)).reduce((sum, item) => sum + item.total, 0)
  const tone = (status: string) => EXECUTED.has(status) ? 'done' : FAILED.has(status) ? 'failed' : status === 'descartado' ? 'discarded' : 'waiting'
  return <div className="warrant-outcomes">
    <div className="warrant-summary">
      <article className="done"><span>CUMPRIDOS</span><strong>{executed}</strong></article>
      <article className="failed"><span>NÃO CUMPRIDOS</span><strong>{failed}</strong></article>
      <article><span>TAXA DE CUMPRIMENTO</span><strong>{analysis.success_rate == null ? '—' : `${analysis.success_rate.toLocaleString('pt-BR')}%`}</strong>
        <small>cumpridos ÷ tentativas ({analysis.attempts ?? 0})</small></article>
    </div>
    <div className="warrant-statuses" role="group" aria-label="Filtrar a relação por desfecho">
      {outcomes.map(item => <button type="button" key={item.status} className={tone(item.status)}
        aria-pressed={selected === item.status}
        onClick={() => onSelect(selected === item.status ? '' : item.status)}>
        <b>{item.total}</b><span>{item.label}</span></button>)}
    </div>
    {!!analysis.kinds?.length && <div className="table-scroll"><table className="warrant-kinds"><thead><tr><th>Tipo de mandado</th><th>Cumpridos</th><th>Tentativas</th><th>Taxa</th></tr></thead>
      <tbody>{analysis.kinds.map(item => <tr key={item.name}><td>{item.name}</td><td>{item.total}</td><td>{item.attempts}</td>
        <td>{item.attempts ? `${Math.round(item.total / item.attempts * 100)}%` : '—'}</td></tr>)}</tbody></table></div>}
  </div>
}

export function OperationalAnalysis({ kind, year, municipality }: {
  kind: OperationalKind; year?: number; municipality?: string
}) {
  const [page, setPage] = useState(1)
  // Mandados: a relação pode mostrar só um desfecho (ex.: Mandado:nao_localizado); vazio = os cumpridos.
  const [outcome, setOutcome] = useState('')
  useEffect(() => setPage(1), [year, municipality, outcome])
  useEffect(() => setOutcome(''), [kind])
  const listIndicator = kind === 'Mandados' && outcome ? `Mandado:${outcome}` : kind
  const analysis = useQuery({
    queryKey: ['operational-analysis', kind, year, municipality],
    queryFn: () => getOperationalAnalysis(kind, year, municipality),
  })
  const records = useQuery({
    queryKey: ['records', 'ocorrencias', listIndicator, page, year, municipality],
    queryFn: () => getRecords('ocorrencias', page, year, municipality, undefined, undefined, listIndicator),
  })
  const title = kind === 'Mandados' ? 'Cumprimentos de mandados' : kind === 'Visitas' ? 'Visitas orientativas' : 'Perturbação do sossego'
  const description = kind === 'Mandados'
    ? 'Conta os mandados cumpridos, com ou sem prisão ou condução. Cada ocorrência que cita mandado recebe um desfecho: cumprido, não cumprido (alvo não localizado ou fuga), pendente, sem confirmação ou descartado (cancelado, duplicado ou trote). A solução do CAD prevalece sobre o relato.'
    : kind === 'Visitas'
      ? 'Conta modalidades explícitas de visita orientativa, preventiva, comunitária, tranquilizadora ou de acompanhamento, quando realizadas.'
      : 'Conta perturbação do sossego, tranquilidade, trabalho ou descanso na natureza ou tipificação. Exclui ocorrências descartadas pela solução.'
  const months = analysis.data?.monthly.map(item => ({
    name: `${item.period.slice(5)}/${item.period.slice(0, 4)}`, total: item.total,
  })) || []
  return <section className="panel" aria-label={title}>
    <div className="section-head"><div><p className="eyebrow">{kind === 'Sossego' ? 'Ocorrências · base geral' : 'Ações operacionais · base geral'}</p><h2>{title}</h2></div><span>Uma ocorrência por CAD/BO e ano</span></div>
    <p className="muted">{description} A evidência textual aparece na relação individual.</p>
    {analysis.isError && <p className="error" role="alert">Não foi possível carregar a análise de {title.toLowerCase()}.</p>}
    {kind === 'Mandados' && analysis.data?.outcomes && <WarrantOutcomes analysis={analysis.data} selected={outcome} onSelect={setOutcome} />}
    {analysis.data && <><p className="analysis-total">{kind === 'Mandados' ? 'Mandados cumpridos no recorte' : 'Casos no recorte'} <strong>{analysis.data.total}</strong></p><div className="analysis-grid"><Ranking title="Evolução mensal" items={months} /><Ranking title="Municípios" items={analysis.data.municipalities} /><Ranking title="Naturezas" items={analysis.data.natures} /></div></>}
    {records.isPending && <p className="empty">Carregando ocorrências…</p>}
    {records.isError && <p className="error" role="alert">Não foi possível carregar as ocorrências.</p>}
    {kind === 'Mandados' && <p className="muted">Relação: {outcome ? analysis.data?.outcomes?.find(item => item.status === outcome)?.label : 'mandados cumpridos'}.</p>}
    {records.data?.total === 0 && <p className="empty">Nenhum caso reconhecido neste recorte.</p>}
    {!!records.data?.total && <><div className="table-scroll"><table><thead><tr><th>Data</th><th>CAD/BO</th><th>Município</th><th>Natureza</th><th>Solução</th><th>Evidência</th></tr></thead><tbody>{records.data.items.map(item => <tr key={item.natural_key}><td>{item.event_date}</td><td>{item.occurrence}</td><td>{item.municipality}</td><td>{item.nature || 'Não informada'}</td><td>{item.solution || 'Não informada'}</td><td>{item.action_evidence}</td></tr>)}</tbody></table></div><div className="pagination"><span>{records.data.total} caso(s) · página {page}</span><div><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Anterior</button><button type="button" disabled={page * 20 >= records.data.total} onClick={() => setPage(value => value + 1)}>Próxima</button></div></div></>}
  </section>
}
