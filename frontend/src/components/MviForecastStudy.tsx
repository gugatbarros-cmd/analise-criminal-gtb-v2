import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset, logActivity } from '../services/api'
import { fmt } from '../services/insights-model'
import { dayLabel, mviForecastStudy, percent, signed } from '../services/mvi-forecast-model'
import { mviForecastHtml, recommendations } from '../services/mvi-forecast-report'
import { printReport } from '../services/report-document'
import { APP_VERSION } from '../services/version-update'
import { AnalysisChart } from './AnalysisChart'

const tone = (value: number | null) => value === null ? '' : value < 0 ? 'down' : value > 0 ? 'up' : ''

/** Estudo dos últimos cinco anos e projeção do MVI NEAC, com relatório imprimível. */
export function MviForecastStudy({ municipality }: { municipality?: string }) {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const [error, setError] = useState('')
  const study = useMemo(() => {
    const rows = query.data?.rows
    if (!rows) return null
    const reference = rows.reduce((last, row) => row.source === 'mvi_neac' && row.date > last ? row.date : last, '')
    return mviForecastStudy(rows, reference, municipality || '')
  }, [query.data, municipality])
  const print = () => {
    if (!study) return
    logActivity('report_printed', `Estudo e projeção MVI NEAC · ${study.city || '10º BPM'}`)
    void printReport(mviForecastHtml(study, APP_VERSION)).catch(failure => setError(String((failure as Error).message)))
  }
  const last = study ? study.years[study.years.length - 1] : 0
  const partial = !!study && study.current.year > last
  return <section className="panel mvi-forecast" aria-label="Estudo e projeção MVI NEAC">
    <div className="section-head"><div><p className="eyebrow">Análise criminal · previsão</p><h2>Estudo e projeção · MVI NEAC (5 anos)</h2></div>
      <div className="report-toolbar"><button type="button" className="primary" disabled={!study} onClick={print}>Gerar relatório (imprimir ou PDF)</button></div></div>
    <p className="muted">Compara os cinco últimos anos completos, o ano corrente no mesmo período e o quinquênio anterior. As projeções combinam regressão de Poisson, suavização de Holt e média recente, ponderadas pelo erro na validação retroativa. Filtro mestre de município aplicado; o filtro de ano não se aplica a este estudo.</p>
    {query.isLoading && <p role="status">Carregando fatos para análise…</p>}
    {query.error && <p className="error" role="alert">{String((query.error as Error).message)}</p>}
    {query.data && !study && <p className="empty">Sem vítimas NEAC elegíveis no recorte.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {study && <>
      <div className="seized-kpis insight-kpis">
        <article><span>Variação {study.years[0]} → {last}</span><strong className={tone(study.fiveYearChange)}>{signed(study.fiveYearChange)}</strong><small>{study.lines[0].total} → {study.lines[study.lines.length - 1].total} vítimas</small></article>
        {study.rate.mean !== null && <article><span>Taxa média por 100 mil</span><strong>{fmt(study.rate.mean, 1)}</strong><small>Brasil 2025 (homicídios): {fmt(study.rate.national.rate, 1)}</small></article>}
        {study.quinquennium.change !== null && <article><span>Quinquênio × anterior</span><strong className={tone(study.quinquennium.change)}>{signed(study.quinquennium.change)}</strong><small>{study.quinquennium.previous} → {study.quinquennium.current}</small></article>}
        {partial && <article><span>{study.current.year} até {dayLabel(study.reference)}</span><strong>{study.current.total}</strong><small className={tone(study.current.change)}>{signed(study.current.change)} sobre {study.current.year - 1}</small></article>}
        {partial && <article><span>Fechamento {study.current.year}</span><strong>{fmt(study.closing.value, 0)}</strong><small>faixa {fmt(study.closing.low, 0)}–{fmt(study.closing.high, 0)}</small></article>}
        {study.next && <article><span>Projeção {study.next.year}</span><strong>{fmt(study.next.value, 0)}</strong><small>faixa {fmt(study.next.low, 0)}–{fmt(study.next.high, 0)}</small></article>}
        {study.trend && <article><span>Tendência mensal</span><strong className={tone(study.trend.annualChange)}>{signed(study.trend.annualChange)}/ano</strong><small>{study.trend.significant ? 'significativa' : 'não significativa'} (p {fmt(study.trend.p, 3)})</small></article>}
      </div>
      <AnalysisChart title="Vítimas por ano e projeções" items={[
        ...study.lines.map(line => ({ name: String(line.year), total: line.total })),
        ...(partial ? [{ name: `${study.current.year} (proj.)`, total: study.closing.value }] : []),
        ...(study.next ? [{ name: `${study.next.year} (proj.)`, total: study.next.value }] : []),
      ]} />
      <h3>Síntese</h3>
      <ol className="mvi-forecast-findings">{study.findings.map(item => <li key={item}>{item}</li>)}</ol>
      <div className="table-scroll"><table className="report-table"><thead><tr><th>Ano</th><th>Vítimas</th><th>Taxa/100 mil</th><th>Variação a/a</th><th>Até {dayLabel(study.reference).slice(0, 5)}</th><th>{study.current.year} × mesmo período</th></tr></thead><tbody>
        {study.lines.map(line => { const change = percent(line.samePeriod, study.current.total); return <tr key={line.year}><td>{line.year}</td><td>{line.total}</td><td>{line.rate === null ? '—' : fmt(line.rate, 1)}</td><td className={tone(line.change)}>{signed(line.change)}</td><td>{line.samePeriod}</td><td className={tone(change)}>{partial ? signed(change) : '—'}</td></tr> })}
        {partial && <tr><th>{study.current.year}</th><th>{study.current.total}</th><th>{study.rate.closing === null ? '—' : `${fmt(study.rate.closing, 1)} (proj.)`}</th><th className={tone(study.current.change)}>{signed(study.current.change)}</th><th>{study.current.total}</th><th>—</th></tr>}
      </tbody></table></div>
      {study.next && <div className="table-scroll"><table className="report-table"><thead><tr><th>Método · projeção {study.next.year}</th><th>Valor</th><th>Erro retroativo</th><th>Peso</th></tr></thead><tbody>
        {study.next.methods.map(item => { const score = study.scores.find(entry => entry.id === item.id); return <tr key={item.id}><td>{item.label}</td><td>{fmt(item.value, 1)}</td><td>{score ? `${fmt(score.error, 1)}%` : '—'}</td><td>{score ? `${fmt(score.weight, 0)}%` : '—'}</td></tr> })}
        <tr><th>Combinação</th><th>{fmt(study.next.value, 1)} ({fmt(study.next.low, 0)}–{fmt(study.next.high, 0)})</th><th>{study.backtestError === null ? '—' : `${fmt(study.backtestError, 1)}%`}</th><th>100%</th></tr>
      </tbody></table></div>}
      {!study.city && <div className="table-scroll"><table className="report-table"><thead><tr><th>Município</th>{study.years.map(year => <th key={year}>{year}</th>)}<th>Taxa média/100 mil</th><th>{study.years[0]}→{last}</th>{partial && <th>Mesmo período {study.current.year - 1}→{study.current.year}</th>}<th>Projeção {study.next?.year}</th></tr></thead><tbody>
        {study.cities.map(item => <tr key={item.city}><td>{item.city}</td>{item.years.map((value, index) => <td key={index}>{value}</td>)}<td>{item.rate === null ? '—' : fmt(item.rate, 1)}</td><td className={tone(item.fiveYearChange)}>{signed(item.fiveYearChange, 0)}</td>{partial && <td className={tone(item.ytd - item.ytdPrevious)}>{item.ytdPrevious} → {item.ytd}</td>}<td>{fmt(item.next, 1)}</td></tr>)}
      </tbody></table></div>}
      <h3>Recomendações</h3>
      <ul>{recommendations(study).map(item => <li key={item}>{item}</li>)}</ul>
      <p className="muted">Estimativas estatísticas sobre poucas dezenas de vítimas por ano: leia sempre a faixa provável. O relatório completo traz ferramentas de tendência, validação retroativa, sazonalidade, horário, classificações e limitações.</p>
    </>}
  </section>
}
