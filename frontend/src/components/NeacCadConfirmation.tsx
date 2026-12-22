import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getNeacCadConfirmation, type NeacCadConfirmation as Result, type NeacCadItem, type NeacCadStatus } from '../services/api'
import { dateLabel } from '../services/insights-model'

const ORDER: NeacCadStatus[] = ['tentativa_evoluiu', 'fora_mvi_cad', 'provavel_sem_nome', 'outra_natureza', 'nao_localizado', 'confirmado']
const SHORT: Record<NeacCadStatus, string> = {
  confirmado: 'Confirmado no MVI CAD',
  tentativa_evoluiu: 'Tentativa evoluiu',
  fora_mvi_cad: 'Fora do MVI CAD',
  outra_natureza: 'Outra natureza',
  provavel_sem_nome: 'Provável (nome difere)',
  nao_localizado: 'Não localizado',
}
const TONE: Record<NeacCadStatus, string> = {
  confirmado: 'ok', tentativa_evoluiu: 'alta', fora_mvi_cad: 'alta', provavel_sem_nome: 'media', outra_natureza: 'media', nao_localizado: 'media',
}

/** Texto da coluna CAD: registro encontrado pelo nome ou ocorrências do mesmo dia e município. */
function CadCell({ item }: { item: NeacCadItem }) {
  if (item.cad) {
    const cad = item.cad
    const otherName = cad.victim && cad.victim.toLocaleUpperCase('pt-BR') !== item.neac.victim.toLocaleUpperCase('pt-BR')
    const when = cad.days_before > 0 ? `${cad.days_before} dia${cad.days_before > 1 ? 's' : ''} antes do óbito` : cad.days_before < 0 ? `${-cad.days_before} dia${cad.days_before < -1 ? 's' : ''} depois` : 'mesmo dia'
    return <>
      <strong>Ocorrência {cad.occurrence}</strong> · {cad.nature} · {dateLabel(cad.event_date)} ({when}){!cad.same_city && <> · {cad.municipality}</>}
      {otherName && <><br /><small>Nome no CAD: {cad.victim}{cad.fuzzy_name ? ' (grafia aproximada)' : ''}</small></>}
      {item.status !== 'confirmado' && cad.reason && <><br /><small>Motivo de estar fora do MVI CAD: {cad.reason}</small></>}
    </>
  }
  if (item.candidates.length) return <>{item.candidates.map((candidate, index) => <div key={index}>
    <strong>Ocorrência {candidate.occurrence}</strong> · {candidate.nature} · {dateLabel(candidate.event_date)}
    {candidate.victim ? <small> · vítima no CAD: {candidate.victim}</small> : <small> · sem nome da vítima no CAD</small>}
    {candidate.linked_to && <small> · já ligada a {candidate.linked_to} (pode ser mais de uma vítima)</small>}
  </div>)}</>
  return <span className="muted">Nenhum registro do CAD com o nome, nem ocorrência letal no mesmo dia e município.</span>
}

/** Procura no CAD cada vítima de MVI do NEAC: só no GTB local, porque usa nomes e dados do CAD. */
export function NeacCadConfirmation({ year, municipality }: { year?: number; municipality?: string }) {
  const query = useQuery({ queryKey: ['neac-cad', year, municipality], queryFn: () => getNeacCadConfirmation(year, municipality) })
  const [filter, setFilter] = useState<'pendencias' | NeacCadStatus | 'todos'>('pendencias')
  return <section className="panel" aria-label="Confirmação das MVI do NEAC no CAD">
    <div className="section-head"><div><p className="eyebrow">Conferência entre fontes · só neste computador</p><h2>MVI do NEAC procuradas no CAD</h2></div></div>
    <p className="muted">O NEAC não traz o número da ocorrência. Por isso, cada vítima do NEAC é procurada no CAD pelo nome, pela data e pelo município, nas pessoas de todas as naturezas (até 30 dias antes do óbito, ou 180 dias quando é tentativa). Quando o nome não aparece, a conferência mostra a ocorrência letal do mesmo município, do dia anterior ao seguinte. O resultado aponta onde conferir e não altera nenhuma das bases.</p>
    {query.isPending && <p className="empty">Procurando as vítimas do NEAC no CAD…</p>}
    {query.isError && <p className="error" role="alert">Não foi possível cruzar o NEAC com o CAD.</p>}
    {query.data && <Body data={query.data} filter={filter} setFilter={setFilter} />}
  </section>
}

export function Body({ data, filter, setFilter }: { data: Result; filter: 'pendencias' | NeacCadStatus | 'todos'; setFilter: (value: 'pendencias' | NeacCadStatus | 'todos') => void }) {
  const items = useMemo(() => data.items
    .filter(item => filter === 'todos' || (filter === 'pendencias' ? item.status !== 'confirmado' : item.status === filter))
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.neac.event_date.localeCompare(a.neac.event_date)), [data, filter])
  if (!data.coverage_start) return <p className="empty">Importe as pessoas do CAD (MVI CAD) para procurar as vítimas do NEAC.</p>
  const pending = data.checked - data.counts.confirmado
  return <>
    <div className="metrics five" aria-label="Resumo da confirmação">
      <article><span>NEAC no período do CAD</span><strong>{data.checked}</strong><small>desde {dateLabel(data.coverage_start)}</small></article>
      <article><span>Confirmadas no MVI CAD</span><strong>{data.counts.confirmado}</strong><small>{data.checked ? Math.round(data.counts.confirmado / data.checked * 100) : 0}% das vítimas</small></article>
      <article><span>No CAD fora do MVI</span><strong>{data.counts.tentativa_evoluiu + data.counts.fora_mvi_cad}</strong><small>tentativa ou natureza letal: avaliar inclusão</small></article>
      <article><span>Para conferir</span><strong>{data.counts.provavel_sem_nome + data.counts.outra_natureza}</strong><small>nome diferente ou outra natureza</small></article>
      <article><span>Não localizadas</span><strong>{data.counts.nao_localizado}</strong><small>{data.cad_without_neac.length} MVI CAD sem NEAC</small></article>
    </div>
    {data.before_coverage > 0 && <p className="muted">{data.before_coverage} vítima{data.before_coverage > 1 ? 's' : ''} do NEAC anterior{data.before_coverage > 1 ? 'es' : ''} a {dateLabel(data.coverage_start)} fica{data.before_coverage > 1 ? 'm' : ''} fora da busca, porque o CAD importado começa nessa data.</p>}
    <div className="filters"><label>Mostrar<select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
      <option value="pendencias">Pendências ({pending})</option>
      {ORDER.map(status => <option key={status} value={status}>{SHORT[status]} ({data.counts[status]})</option>)}
      <option value="todos">Todas ({data.checked})</option>
    </select></label></div>
    {!items.length ? <p className="empty">Nenhuma vítima nesta situação.</p> :
      <div className="source-table-wrap"><table className="source-table"><thead><tr><th>Óbito (NEAC)</th><th>Vítima no NEAC</th><th>Município</th><th>Situação</th><th>No CAD</th></tr></thead><tbody>
        {items.map(item => <tr key={item.neac.natural_key}>
          <td>{dateLabel(item.neac.event_date)}</td><td>{item.neac.victim}{item.neac.instrument && <><br /><small>{item.neac.instrument}</small></>}</td><td>{item.neac.municipality}</td>
          <td><span className={`neac-cad-status ${TONE[item.status]}`} title={item.label}>{SHORT[item.status]}</span></td>
          <td><CadCell item={item} /></td>
        </tr>)}
      </tbody></table></div>}
    {data.cad_without_neac.length > 0 && <>
      <h3>MVI do CAD sem vítima correspondente no NEAC</h3>
      <p className="muted">O NEAC pode levar alguns dias para lançar os casos recentes. Quando há uma vítima do NEAC no mesmo dia e município, o par provável aparece ao lado.</p>
      <div className="source-table-wrap"><table className="source-table"><thead><tr><th>Data</th><th>Ocorrência</th><th>Vítima no CAD</th><th>Município</th><th>Natureza</th><th>Par provável no NEAC</th></tr></thead><tbody>
        {data.cad_without_neac.map(item => <tr key={item.occurrence + item.victim}><td>{dateLabel(item.event_date)}</td><td>{item.occurrence}</td><td>{item.victim}</td><td>{item.municipality}</td><td>{item.nature}</td><td>{item.possible_neac || <span className="muted">—</span>}</td></tr>)}
      </tbody></table></div>
    </>}
  </>
}
