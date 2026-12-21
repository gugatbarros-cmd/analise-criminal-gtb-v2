import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getDomesticRisk, getLinkAnalysis } from '../services/api'
import { dateLabel } from '../services/insights-model'

const privacy = 'Contém nomes, telefones e endereços: disponível só no GTB local, para administradores, e não entra na consulta online.'

/** Histórico de contatos das vítimas de MVI e endereços recorrentes. */
export function LinksPanel({ municipality }: { municipality?: string }) {
  const [open, setOpen] = useState(false)
  const query = useQuery({ queryKey: ['links', municipality], queryFn: () => getLinkAnalysis(municipality), enabled: open, staleTime: 300000 })
  const data = query.data
  return <section className="panel" aria-label="Vínculos">
    <div className="section-head"><div><p className="eyebrow">Análise de vínculos · local</p><h2>Vítimas com contato anterior e endereços recorrentes</h2></div>
      {!open && <button type="button" className="primary" onClick={() => setOpen(true)}>Carregar vínculos</button>}</div>
    <p className="muted">Procura, nas ocorrências anteriores, as vítimas de MVI como solicitantes ou citadas pelo nome completo no relato (até dois anos antes), e reúne endereços ou ocorrências vinculadas com fatos violentos, drogas ou armas repetidos nos últimos 24 meses. Serve para a estratégia de dissuasão focada: quem e onde concentram a violência. Coincidência de nome não é prova de identidade: confira antes de agir. {privacy}</p>
    {query.isFetching && <p role="status">Cruzando registros…</p>}
    {query.isError && <p className="error" role="alert">{String((query.error as Error).message)}</p>}
    {data && <>
      <h3>Vítimas de MVI com contato policial anterior ({data.prior_contacts.length})</h3>
      <p className="muted">Ocorrências desde {data.coverage.occurrences_from ? dateLabel(data.coverage.occurrences_from) : '—'}; {data.coverage.victims} vítimas no mesmo período.</p>
      {!data.prior_contacts.length ? <p className="empty">Nenhuma vítima encontrada em ocorrências anteriores.</p> :
        <div className="table-scroll"><table className="report-table"><thead><tr><th>Vítima</th><th>Morte</th><th>Município</th><th>Contatos anteriores</th></tr></thead><tbody>
          {data.prior_contacts.map(item => <tr key={`${item.source}-${item.victim}-${item.date}`}><td>{item.victim}<br /><small>{item.source === 'mvi_cad' ? 'MVI CAD' : 'MVI NEAC'} · {item.category}</small></td><td>{dateLabel(item.date)}</td><td>{item.city}</td>
            <td>{item.contacts.map(contact => <div key={contact.occurrence + contact.role}>{dateLabel(contact.date)} · {contact.occurrence} · {contact.nature} <small>({contact.role}, {contact.days_before} dias antes)</small></div>)}</td></tr>)}
        </tbody></table></div>}
      <h3>Endereços recorrentes ({data.places.length})</h3>
      {!data.places.length ? <p className="empty">Nenhum endereço com três ou mais fatos.</p> :
        <div className="table-scroll"><table className="report-table"><thead><tr><th>Endereço</th><th>Município</th><th>Fatos</th><th>Período</th><th>Naturezas</th></tr></thead><tbody>
          {data.places.map(item => <tr key={item.address + item.city + item.first_date}><td>{item.address}</td><td>{item.city}</td><td>{item.occurrences}</td><td>{dateLabel(item.first_date)} a {dateLabel(item.last_date)}</td>
            <td>{item.natures.slice(0, 4).map(nature => `${nature.name} (${nature.total})`).join('; ')}</td></tr>)}
        </tbody></table></div>}
      <p className="muted">Endereços de delegacia, hospital ou unidade policial podem aparecer por concentrarem registros; desconsidere-os na leitura.</p>
    </>}
  </section>
}

/** Triagem de risco em violência doméstica: reincidência, escalada e fatores de risco. */
export function DomesticRiskPanel({ municipality }: { municipality?: string }) {
  const [open, setOpen] = useState(false)
  const [level, setLevel] = useState('alto')
  const query = useQuery({ queryKey: ['domestic-risk', municipality], queryFn: () => getDomesticRisk(municipality), enabled: open, staleTime: 300000 })
  const data = query.data
  const cases = data?.cases.filter(item => level === 'todos' || item.level === level) || []
  return <section className="panel" aria-label="Risco em violência doméstica">
    <div className="section-head"><div><p className="eyebrow">Prevenção ao feminicídio · local</p><h2>Risco em violência doméstica</h2></div>
      {!open && <button type="button" className="primary" onClick={() => setOpen(true)}>Calcular risco</button>}</div>
    <p className="muted">Agrupa as ocorrências domésticas e de medida protetiva pelo mesmo endereço, solicitante ou telefone e pontua: reincidência, escalada da gravidade, fato nos últimos 90 dias, medida protetiva e fatores de risco no relato inspirados no Formulário Nacional de Avaliação de Risco (arma, ameaça de morte, estrangulamento, descumprimento de medida, gestação, separação, ciúme, álcool e drogas, crianças presentes). É triagem para priorizar visitas e fiscalização, não substitui a avaliação da rede de proteção. {privacy}</p>
    {query.isFetching && <p role="status">Calculando…</p>}
    {query.isError && <p className="error" role="alert">{String((query.error as Error).message)}</p>}
    {data && <>
      <div className="seized-kpis insight-kpis">
        <article><span>Risco alto</span><strong className="up">{data.summary.alto}</strong></article>
        <article><span>Risco médio</span><strong>{data.summary['médio']}</strong></article>
        <article><span>Baixo, com reincidência</span><strong>{data.summary.baixo}</strong></article>
        <article><span>Base até</span><strong>{dateLabel(data.reference)}</strong></article>
      </div>
      <div className="filters"><label>Exibir<select value={level} onChange={event => setLevel(event.target.value)}><option value="alto">Risco alto</option><option value="médio">Risco médio</option><option value="baixo">Risco baixo</option><option value="todos">Todos</option></select></label></div>
      {!cases.length ? <p className="empty">Nenhum caso neste nível.</p> :
        <div className="table-scroll"><table className="report-table"><thead><tr><th>Pontos</th><th>Solicitante · endereço</th><th>Ocorrências</th><th>Último fato</th><th>Sinais</th><th>Histórico</th></tr></thead><tbody>
          {cases.map((item, index) => <tr key={index}><td><strong>{item.score}</strong><br /><small>{item.level}</small></td><td>{item.requester || 'Sem solicitante'}<br /><small>{item.address || 'Endereço não informado'} · {item.city}</small></td>
            <td>{item.occurrences}</td><td>{dateLabel(item.last_date)}{item.recent ? ' · recente' : ''}</td>
            <td>{[item.escalation && 'Escalada', item.protective && 'Medida protetiva', ...item.factors].filter(Boolean).join(', ') || '—'}</td>
            <td><details><summary>{item.history.length} registro(s)</summary>{item.history.map(entry => <div key={entry.occurrence + entry.date}>{dateLabel(entry.date)} · {entry.occurrence} · {entry.nature}</div>)}</details></td></tr>)}
        </tbody></table></div>}
      <p className="muted">Pontuação: até 6 pela reincidência, pesos de 1 a 3 por fator de risco, +2 escalada, +2 fato recente, +1 medida protetiva. Alto a partir de 9; médio a partir de 5.</p>
    </>}
  </section>
}
