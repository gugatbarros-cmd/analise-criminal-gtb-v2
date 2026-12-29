import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getOperationalAnalysis, getRecords } from '../services/api'
import { Ranking } from './Ranking'
import '../warrants.css'

const TRECHO = ' · Trecho: '
const tones: Record<string, string> = { recuperado: 'done', apreendido: 'done', liberado: 'discarded', conferir: 'waiting' }

/** Veículos apreendidos e recuperados, reconhecidos pelo relato da ocorrência. */
export function VehicleAnalysis({ year, municipality }: { year?: number; municipality?: string }) {
  const [page, setPage] = useState(1)
  // Vazio = os casos contados (recuperados e apreendidos).
  const [status, setStatus] = useState('')
  useEffect(() => setPage(1), [year, municipality, status])
  const indicator = status ? `Veiculo:${status}` : 'Veiculos'
  const analysis = useQuery({
    queryKey: ['operational-analysis', 'Veiculos', year, municipality],
    queryFn: () => getOperationalAnalysis('Veiculos', year, municipality),
  })
  const records = useQuery({
    queryKey: ['records', 'ocorrencias', indicator, page, year, municipality],
    queryFn: () => getRecords('ocorrencias', page, year, municipality, undefined, undefined, indicator),
  })
  const data = analysis.data
  const pending = data?.outcomes?.find(item => item.status === 'conferir')?.total ?? 0
  return <section className="panel" aria-label="Veículos apreendidos e recuperados">
    <div className="section-head"><div><p className="eyebrow">Ações operacionais · relatos da base geral</p><h2>Veículos apreendidos e recuperados</h2></div><span>Número aproximado</span></div>
    <p className="muted">O CAD não tem campo próprio para o veículo, por isso a contagem lê o relato da guarnição. Recuperado: veículo de roubo ou furto encontrado, ou com queixa confirmada na consulta. Apreendido: veículo que ficou recolhido, por crime, trânsito, acidente ou ordem judicial. Escapamento ou som apreendido não conta, nem o veículo liberado no local. Bicicletas ficam fora.</p>
    {analysis.isPending && <p className="empty">Carregando análise…</p>}
    {analysis.isError && <p className="error" role="alert">Não foi possível carregar a análise de veículos.</p>}
    {data && !data.vehicles && <p className="empty">Esta cópia ainda não traz os veículos. Sincronize novamente a partir do GTB local atualizado.</p>}
    {data?.vehicles && <div className="warrant-outcomes">
      <div className="warrant-summary">
        <article className="done"><span>RECUPERADOS</span><strong>{data.vehicles.recovered}</strong><small>veículos de roubo ou furto</small></article>
        <article className="done"><span>APREENDIDOS</span><strong>{data.vehicles.seized}</strong><small>veículos que ficaram recolhidos</small></article>
        <article><span>TOTAL DE VEÍCULOS</span><strong>{data.vehicles.total}</strong><small>em {data.total} ocorrência(s)</small></article>
        <article><span>A CONFERIR</span><strong>{pending}</strong><small>ocorrências fora do total</small></article>
      </div>
      <div className="warrant-statuses" role="group" aria-label="Filtrar a relação por desfecho">
        {data.outcomes?.map(item => <button type="button" key={item.status} className={tones[item.status]}
          aria-pressed={status === item.status} onClick={() => setStatus(status === item.status ? '' : item.status)}>
          <b>{item.total}</b><span>{item.label}</span></button>)}
      </div>
      {!!data.vehicle_monthly?.length && <div className="table-scroll"><table className="warrant-kinds">
        <thead><tr><th>Mês</th><th>Recuperados</th><th>Apreendidos</th><th>Total</th></tr></thead>
        <tbody>{data.vehicle_monthly.map(item => <tr key={item.period}><td>{item.period.slice(5)}/{item.period.slice(0, 4)}</td>
          <td>{item.recovered}</td><td>{item.seized}</td><td>{item.recovered + item.seized}</td></tr>)}</tbody></table></div>}
      <div className="analysis-grid">
        <Ranking title="Motivo da apreensão (veículos)" items={data.seizure_reasons || []} />
        <Ranking title="Tipo de veículo" items={data.vehicle_types || []} />
        <Ranking title="Municípios (ocorrências)" items={data.municipalities} />
        <Ranking title="Naturezas (ocorrências)" items={data.natures} />
      </div>
    </div>}
    {records.isPending && <p className="empty">Carregando ocorrências…</p>}
    {records.isError && <p className="error" role="alert">Não foi possível carregar as ocorrências.</p>}
    <p className="muted">Relação: {status ? data?.outcomes?.find(item => item.status === status)?.label : 'recuperados e apreendidos'}. O motivo e o trecho do relato permitem conferir cada caso.</p>
    {records.data?.total === 0 && <p className="empty">Nenhum caso reconhecido neste recorte.</p>}
    {!!records.data?.total && <><div className="table-scroll"><table>
      <thead><tr><th>Data</th><th>CAD/BO</th><th>Município</th><th>Natureza</th><th>Classificação</th><th>Trecho do relato</th></tr></thead>
      <tbody>{records.data.items.map(item => {
        const [summary, text] = (item.action_evidence || '').split(TRECHO)
        return <tr key={item.natural_key}><td>{item.event_date}</td><td>{item.occurrence}</td><td>{item.municipality}</td>
          <td>{item.nature || 'Não informada'}</td><td>{summary}</td><td>{text || 'Disponível só no GTB local ou sem trecho'}</td></tr>
      })}</tbody></table></div>
    <div className="pagination"><span>{records.data.total} caso(s) · página {page}</span><div>
      <button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Anterior</button>
      <button type="button" disabled={page * 20 >= records.data.total} onClick={() => setPage(value => value + 1)}>Próxima</button></div></div></>}
  </section>
}
