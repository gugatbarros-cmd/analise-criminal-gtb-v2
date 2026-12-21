import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { draftText, getAssistantStatus, getInsightsDataset, logActivity, saveGoal } from '../services/api'
import { isCloud } from '../services/cloud'
import { escapeHtml, printReport } from '../services/report-document'
import { whatsappShareUrl } from '../services/mvi-neac-share'
import { bpmCities } from '../services/report-model'
import {
  addDays, alertFacts, alertText, buildBulletin, bulletinSummary, bulletinWhatsapp, crimeIndicators, crimeSeries, dateLabel, dayHourMatrix, detectAlerts, explainAlert, fmt,
  goalStatus, hotspots, inRange, indicatorLabel, indicatorRows, insightIndicators, lastClosedWeek, peakWindows, policingCoverage,
  previousRange, projectYear, rangeLabel, referenceDay, signedPercent, tagDistribution, total, weekdayNames,
  type Alert, type Bulletin, type HotspotLevel, type IndicatorId, type InsightsDataset, type Range,
} from '../services/insights-model'
import { APP_VERSION } from '../services/version-update'
import { AnalysisChart } from './AnalysisChart'
import { NearRepeatTab, OperationsTab, SignalsTab, TerrainTab } from './AdvancedAnalysis'

export const intelligenceTabs = [
  { id: 'alertas', label: 'Alertas' },
  { id: 'dia-hora', label: 'Dia × hora' },
  { id: 'pontos-quentes', label: 'Pontos quentes' },
  { id: 'series', label: 'Possíveis séries' },
  { id: 'relatos', label: 'Leitura dos relatos' },
  { id: 'tendencia', label: 'Tendência e metas' },
  { id: 'operacoes', label: 'Efeito de operações' },
  { id: 'risco-terreno', label: 'Risco do terreno' },
  { id: 'repeticao', label: 'Repetição próxima' },
  { id: 'sinais', label: 'Sinais antecedentes' },
  { id: 'policiamento', label: 'Policiamento × crime' },
  { id: 'boletim', label: 'Boletim semanal' },
] as const
export type IntelligenceTab = typeof intelligenceTabs[number]['id']

type Props = { municipality?: string; year?: number; canEditGoals: boolean; tab: IntelligenceTab; onTab: (tab: IntelligenceTab) => void; onOpenTv: () => void; aiAllowed?: boolean }

export function IntelligenceCenter({ municipality, year, canEditGoals, tab, onTab, onOpenTv, aiAllowed = false }: Props) {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const data = query.data
  const reference = useMemo(() => data ? referenceDay(data.rows) : '', [data])
  return <section className="panel intelligence" id="inteligencia">
    <div className="section-head"><div><p className="eyebrow">Inteligência · análise local</p><h2>Central de inteligência</h2></div>
      <div className="report-toolbar"><button type="button" onClick={onOpenTv}>Abrir painel para TV</button></div></div>
    <p className="muted">Cálculos estatísticos sobre os fatos processados, sem nomes, documentos ou texto dos relatos. Os resultados indicam onde olhar e dependem da qualidade e da atualização das bases.{reference && <> Base até <strong>{dateLabel(reference)}</strong>{municipality ? <> · recorte: <strong>{municipality}</strong></> : null}.</>}</p>
    <div className="tabs intelligence-tabs" role="tablist" aria-label="Análises da central">
      {intelligenceTabs.map(item => <button type="button" role="tab" key={item.id} aria-selected={tab === item.id} onClick={() => onTab(item.id)}>{item.label}</button>)}
    </div>
    {query.isLoading && <p role="status">Carregando fatos para análise…</p>}
    {query.error && <p className="error" role="alert">{String((query.error as Error).message)}</p>}
    {data && !data.rows.length && <p className="empty">Nenhuma base importada ainda.</p>}
    {data && data.rows.length > 0 && <div role="tabpanel">
      {tab === 'alertas' && <AlertsTab data={data} reference={reference} municipality={municipality} aiAllowed={aiAllowed} />}
      {tab === 'dia-hora' && <DayHourTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'pontos-quentes' && <HotspotsTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'series' && <SeriesTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'relatos' && <NarrativeTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'tendencia' && <TrendTab data={data} reference={reference} municipality={municipality} year={year} canEditGoals={canEditGoals} />}
      {tab === 'operacoes' && <OperationsTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'risco-terreno' && <TerrainTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'repeticao' && <NearRepeatTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'sinais' && <SignalsTab data={data} reference={reference} municipality={municipality} />}
      {tab === 'policiamento' && <PolicingTab data={data} reference={reference} />}
      {tab === 'boletim' && <BulletinTab data={data} reference={reference} aiAllowed={aiAllowed} />}
    </div>}
  </section>
}

type TabProps = { data: InsightsDataset; reference: string; municipality?: string }

/** IA local só no aplicativo local e fora da demonstração; o texto é sempre um rascunho. */
function useLocalAi(allowed: boolean) {
  const status = useQuery({ queryKey: ['assistant-ai'], queryFn: getAssistantStatus, enabled: allowed, staleTime: 60000, retry: false })
  return allowed && status.data?.available ? status.data.model : null
}

function useRange(reference: string, days = 90) {
  const [range, setRange] = useState<Range>({ start: addDays(reference, 1 - days), end: reference })
  return [range, setRange] as const
}
function RangeFields({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  return <>
    <label>De<input type="date" value={range.start} max={range.end} onChange={event => event.target.value && onChange({ ...range, start: event.target.value })} /></label>
    <label>Até<input type="date" value={range.end} min={range.start} onChange={event => event.target.value && onChange({ ...range, end: event.target.value })} /></label>
  </>
}
function IndicatorSelect({ value, onChange, options = crimeIndicators, all = false }: { value: string; onChange: (value: string) => void; options?: readonly string[]; all?: boolean }) {
  return <label>Indicador<select value={value} onChange={event => onChange(event.target.value)}>
    {all && <option value="crimes">Todos os crimes</option>}
    {options.map(id => <option key={id} value={id}>{indicatorLabel(id)}</option>)}
  </select></label>
}
function selectRows(data: InsightsDataset, indicator: string, city?: string) {
  return indicator === 'crimes' ? crimeIndicators.filter(id => id !== 'mvi-neac').flatMap(id => indicatorRows(data.rows, id, city)) : indicatorRows(data.rows, indicator, city)
}

// ----------------------------------------------------------------- Alertas

function AlertCard({ alert, data, windowDays, aiModel }: { alert: Alert; data: InsightsDataset; windowDays: number; aiModel: string | null }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<{ text: string; note: string } | null>(null)
  const explanation = useMemo(() => open ? explainAlert(data.rows, alert, windowDays) : null, [open, data, alert, windowDays])
  const write = useMutation({
    mutationFn: () => draftText('alert', alertFacts(explanation!)),
    onSuccess: result => setDraft({ text: result.text, note: result.note }),
    onError: () => setDraft({ text: '', note: 'A IA local não respondeu agora.' }),
  })
  return <article className={`insight-alert ${alert.severity}`}>
    <span className="alert-badge">{alert.severity === 'alta' ? 'Alta' : 'Moderada'} · {alert.level}</span>
    <strong>{alert.label} · {alert.scope}</strong>
    <p>{alertText(alert, windowDays)}</p>
    <small>{rangeLabel(alert.range)} · {fmt(alert.z, 1)} desvios acima da média</small>
    <button type="button" className="alert-why" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Ocultar explicação' : 'Por que este alerta?'}</button>
    {explanation && <div className="alert-explanation">
      <p className="muted">Comparação com a média das 12 janelas anteriores ({rangeLabel(explanation.history)}). Aparece o que subiu pelo menos 1 registro acima da média e tem 2 ou mais registros agora.</p>
      {explanation.groups.length ? <dl>{explanation.groups.map(group => <div key={group.title}><dt>{group.title}</dt>
        <dd>{group.items.map(item => `${item.name}: ${fmt(item.current)} agora (média ${fmt(item.baseline, 1)})`).join(' · ')}</dd></div>)}</dl>
        : <p className="muted">O aumento está espalhado: nenhum bairro, natureza, dia ou horário se destaca sozinho.</p>}
      {aiModel && <button type="button" disabled={write.isPending} onClick={() => write.mutate()}>{write.isPending ? 'Redigindo com a IA local… pode levar alguns minutos' : 'Explicar em texto (IA)'}</button>}
      {draft?.text && <blockquote className="ai-draft">{draft.text}<small>Rascunho da IA local ({aiModel}) a partir dos números acima; os números foram conferidos. Não indica causa.</small></blockquote>}
      {draft?.note && <p className="muted" role="status">{draft.note}</p>}
    </div>}
  </article>
}

export function AlertsTab({ data, reference, municipality, aiAllowed = false }: TabProps & { aiAllowed?: boolean }) {
  const aiModel = useLocalAi(aiAllowed)
  const [windowDays, setWindowDays] = useState(14)
  const alerts = useMemo(() => detectAlerts(data.rows, { reference, windowDays })
    .filter(alert => !municipality || alert.scope === municipality || alert.scope.endsWith(`· ${municipality}`)), [data, reference, windowDays, municipality])
  return <>
    <div className="filters"><label>Janela recente<select value={windowDays} onChange={event => setWindowDays(Number(event.target.value))}>
      <option value={7}>7 dias</option><option value={14}>14 dias</option><option value={28}>28 dias</option></select></label></div>
    <p className="muted">Cada indicador criminal é comparado, no batalhão, em cada município e em cada bairro, com as 12 janelas anteriores de mesmo tamanho. O alerta aparece com pelo menos 3 registros, 1,5 vez a média e 2 desvios acima dela (3 desvios = alta).</p>
    {!alerts.length ? <p className="empty">Nenhum aumento fora do padrão na janela de {rangeLabel({ start: addDays(reference, 1 - windowDays), end: reference })}.</p>
      : <div className="alert-list">{alerts.map(alert => <AlertCard key={alert.indicator + alert.scope + windowDays} alert={alert} data={data} windowDays={windowDays} aiModel={aiModel} />)}</div>}
  </>
}

// ---------------------------------------------------------------- Dia × hora

function DayHourTab({ data, reference, municipality }: TabProps) {
  const [indicator, setIndicator] = useState('crimes')
  const [range, setRange] = useRange(reference, 365)
  const matrix = useMemo(() => dayHourMatrix(inRange(selectRows(data, indicator, municipality), range)), [data, indicator, municipality, range])
  const windows = peakWindows(matrix)
  return <>
    <div className="filters"><IndicatorSelect value={indicator} onChange={setIndicator} all /><RangeFields range={range} onChange={setRange} /></div>
    <p className="muted">{fmt(matrix.total)} registros no recorte; {fmt(matrix.unknownHour)} sem hora informada ficam fora do quadro. A hora nunca é deduzida da data.</p>
    <div className="table-scroll"><table className="heat-grid" aria-label="Registros por dia da semana e hora">
      <thead><tr><th>Dia</th>{Array.from({ length: 24 }, (_, hour) => <th key={hour}>{String(hour).padStart(2, '0')}</th>)}<th>Total</th></tr></thead>
      <tbody>{weekdayNames.map((name, day) => <tr key={name}><th>{name.replace('-feira', '')}</th>
        {matrix.cells[day].map((value, hour) => <td key={hour} title={`${name}, ${hour}h: ${value}`} style={{ background: value ? `rgba(193, 18, 31, ${0.12 + 0.88 * value / Math.max(1, matrix.max)})` : undefined, color: value / Math.max(1, matrix.max) > 0.55 ? 'white' : undefined }}>{value || ''}</td>)}
        <td><strong>{matrix.cells[day].reduce((a, b) => a + b, 0)}</strong></td></tr>)}</tbody>
    </table></div>
    {windows.length > 0 && <><h3>Faixas de 4 horas mais críticas</h3><ol className="peak-list">{windows.map(item => <li key={`${item.day}-${item.start}`}>{weekdayNames[item.day]}, {String(item.start).padStart(2, '0')}h–{String((item.start + 4) % 24).padStart(2, '0')}h: <strong>{item.total}</strong> registros</li>)}</ol>
      <p className="muted">Use estas faixas para orientar a escala e os horários de patrulhamento preventivo.</p></>}
  </>
}

// ------------------------------------------------------------- Pontos quentes

function HotspotsTab({ data, reference, municipality }: TabProps) {
  const [indicator, setIndicator] = useState('crimes')
  const [level, setLevel] = useState<HotspotLevel>('neighborhood')
  const [range, setRange] = useRange(reference, 90)
  const previous = previousRange(range)
  const items = useMemo(() => hotspots(selectRows(data, indicator, municipality), range, previous, level), [data, indicator, municipality, range, previous.start, level])
  const rising = items.filter(item => item.difference > 0).sort((a, b) => b.difference - a.difference).slice(0, 5)
  const falling = items.filter(item => item.difference < 0).sort((a, b) => a.difference - b.difference).slice(0, 5)
  return <>
    <div className="filters"><IndicatorSelect value={indicator} onChange={setIndicator} all />
      <label>Agrupar por<select value={level} onChange={event => setLevel(event.target.value as HotspotLevel)}><option value="neighborhood">Bairro</option><option value="street">Rua</option><option value="area">Área de ~550 m (coordenadas)</option></select></label>
      <RangeFields range={range} onChange={setRange} /></div>
    <p className="muted">Comparado com o período anterior de mesmo tamanho: {rangeLabel(previous)}.</p>
    <div className="hotspot-summary">
      <article><h3>Mais aquecidos</h3>{rising.length ? <ul>{rising.map(item => <li key={item.key}>{item.place} ({item.city}): <strong>+{item.difference}</strong></li>)}</ul> : <p className="empty">Sem aumento.</p>}</article>
      <article><h3>Mais esfriados</h3>{falling.length ? <ul>{falling.map(item => <li key={item.key}>{item.place} ({item.city}): <strong>{item.difference}</strong></li>)}</ul> : <p className="empty">Sem redução.</p>}</article>
    </div>
    <h3>Locais com mais registros no período</h3>
    {!items.length ? <p className="empty">Nenhum registro com {level === 'area' ? 'coordenadas' : level === 'street' ? 'rua' : 'bairro'} informado no recorte.</p>
      : <div className="table-scroll"><table className="report-table"><thead><tr><th>#</th><th>Local</th><th>Município</th><th>Período</th><th>Anterior</th><th>Variação</th>{level === 'area' && <th>Coordenada</th>}</tr></thead>
        <tbody>{items.filter(item => item.current).slice(0, 20).map((item, index) => <tr key={item.key}><td>{index + 1}</td><td>{item.place}</td><td>{item.city}</td><td><strong>{item.current}</strong></td><td>{item.previous}</td><td>{item.difference > 0 ? '+' : ''}{item.difference} ({signedPercent(item.percent)})</td>
          {level === 'area' && <td>{item.latitude !== null && item.longitude !== null ? `${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}` : '—'}</td>}</tr>)}</tbody></table></div>}
  </>
}

// ------------------------------------------------------------ Possíveis séries

function SeriesTab({ data, reference, municipality }: TabProps) {
  const [range, setRange] = useRange(reference, 90)
  const [gapDays, setGapDays] = useState(21)
  const series = useMemo(() => crimeSeries(data.rows, range, { gapDays }).filter(item => !municipality || item.city === municipality), [data, range, gapDays, municipality])
  return <>
    <div className="filters"><RangeFields range={range} onChange={setRange} />
      <label>Intervalo máximo entre casos<select value={gapDays} onChange={event => setGapDays(Number(event.target.value))}><option value={7}>7 dias</option><option value={14}>14 dias</option><option value={21}>21 dias</option><option value={30}>30 dias</option></select></label></div>
    <p className="muted">Reúne 3 ou mais casos do mesmo indicador no mesmo bairro (ou na mesma área de ~550 m), com horários próximos (até 4 horas) e intervalo curto entre eles. É um indício para análise: confirme nos registros antes de qualquer conclusão.</p>
    {!series.length ? <p className="empty">Nenhuma concentração de casos semelhantes no recorte.</p>
      : <div className="alert-list">{series.slice(0, 30).map(item => <article key={`${item.indicator}-${item.city}-${item.place}-${item.start}`} className="insight-alert series">
        <span className="alert-badge">{item.cases} casos · {item.label}</span>
        <strong>{item.place} · {item.city}</strong>
        <p>{dateLabel(item.start)} a {dateLabel(item.end)} · {item.hours}{item.nature ? ` · predominante: ${item.nature}` : ''}</p>
        {item.tags.length > 0 && <small>Em comum nos relatos: {item.tags.join(', ')}</small>}
      </article>)}</div>}
  </>
}

// -------------------------------------------------------- Leitura dos relatos

function NarrativeTab({ data, reference, municipality }: TabProps) {
  const [indicator, setIndicator] = useState('crimes')
  const [range, setRange] = useRange(reference, 365)
  const rows = useMemo(() => inRange(selectRows(data, indicator, municipality), range), [data, indicator, municipality, range])
  const tags = tagDistribution(rows)
  const read = rows.filter(row => row.tags.length).reduce((sum, row) => sum + row.records, 0)
  return <>
    <div className="filters"><IndicatorSelect value={indicator} onChange={setIndicator} all /><RangeFields range={range} onChange={setRange} /></div>
    <p className="muted">O sistema procura termos explícitos nos relatos e no meio empregado (arma, motocicleta, local, número de autores, embriaguez). O texto não sai do computador: só o marcador é usado. {fmt(read)} de {fmt(total(rows))} registros tiveram ao menos um marcador.</p>
    {tags.length ? <AnalysisChart title="Circunstâncias identificadas nos relatos" items={tags} /> : <p className="empty">Nenhum marcador encontrado. Bases sem relato não geram marcadores.</p>}
  </>
}

// --------------------------------------------------------- Tendência e metas

function TrendTab({ data, reference, municipality, year, canEditGoals }: TabProps & { year?: number; canEditGoals: boolean }) {
  const queryClient = useQueryClient()
  const selectedYear = year || Number(reference.slice(0, 4))
  const [indicator, setIndicator] = useState<IndicatorId>('cvp')
  const projection = useMemo(() => projectYear(indicatorRows(data.rows, indicator, municipality), selectedYear, reference), [data, indicator, municipality, selectedYear, reference])
  const goals = useMemo(() => data.goals.filter(goal => goal.year === selectedYear).map(goal => goalStatus(data.rows, goal, reference)), [data, selectedYear, reference])
  const [form, setForm] = useState({ indicator: 'cvp', city: '', change: '-10' })
  const [error, setError] = useState('')
  const mutation = useMutation({
    mutationFn: (value: { indicator: string; city: string; change: number | null }) => saveGoal(value.indicator, selectedYear, value.city, value.change),
    onSuccess: () => { setError(''); void queryClient.invalidateQueries({ queryKey: ['insights-dataset'] }) },
    onError: failure => setError(String((failure as Error).message)),
  })
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
  return <>
    <div className="filters"><IndicatorSelect value={indicator} onChange={value => setIndicator(value as IndicatorId)} options={insightIndicators.map(item => item.id)} /></div>
    <div className="seized-kpis insight-kpis">
      <article><span>Até {dateLabel(reference.slice(0, 4) === String(selectedYear) ? reference : `${selectedYear}-12-31`)}</span><strong>{fmt(projection.actual)}</strong></article>
      <article><span>Mesmo período de {selectedYear - 1}</span><strong>{fmt(projection.previousSamePeriod)}</strong><small>{signedPercent(projection.previousSamePeriod ? (projection.actual - projection.previousSamePeriod) / projection.previousSamePeriod * 100 : null)}</small></article>
      <article><span>Projeção {selectedYear}</span><strong>{fmt(projection.projected)}</strong><small>faixa provável {fmt(projection.low)}–{fmt(projection.high)}</small></article>
      <article><span>Total de {selectedYear - 1}</span><strong>{fmt(projection.previousYear)}</strong></article>
    </div>
    <p className="muted">Método: {projection.method}. A faixa considera a variação natural de contagens (95%). É uma estimativa, não uma previsão garantida.</p>
    <div className="table-scroll"><table className="report-table"><thead><tr><th>Mês</th>{months.map(month => <th key={month}>{month}</th>)}</tr></thead><tbody>
      <tr><th>{selectedYear} realizado</th>{projection.monthly.map(item => <td key={item.month}>{item.actual ?? '—'}</td>)}</tr>
      <tr><th>{selectedYear} projetado</th>{projection.monthly.map(item => <td key={item.month}>{item.actual !== null && item.projected === item.actual ? '' : fmt(item.projected, 0)}</td>)}</tr>
      <tr><th>{selectedYear - 1}</th>{projection.monthly.map(item => <td key={item.month}>{item.previous}</td>)}</tr>
    </tbody></table></div>

    <h3>Metas de {selectedYear}</h3>
    <p className="muted">A meta é uma variação percentual sobre o total do ano anterior: negativa para reduzir crimes, positiva para aumentar ações (mandados, apreensões). O status compara a projeção do ano com a meta.</p>
    {!goals.length ? <p className="empty">Nenhuma meta definida para {selectedYear}.</p>
      : <div className="table-scroll"><table className="report-table"><thead><tr><th>Indicador</th><th>Recorte</th><th>Meta</th><th>Limite do ano</th><th>Esperado até hoje</th><th>Realizado</th><th>Projeção</th><th>Status</th>{canEditGoals && !isCloud && <th />}</tr></thead>
        <tbody>{goals.map(item => <tr key={item.goal.indicator + item.goal.city}><td>{item.label}</td><td>{item.goal.city || '10º BPM'}</td><td>{item.goal.change_percent > 0 ? '+' : ''}{fmt(item.goal.change_percent, 1)}%</td>
          <td>{fmt(item.target, 0)}</td><td>{fmt(item.expectedToDate, 0)}</td><td>{fmt(item.projection.actual)}</td><td>{fmt(item.projection.projected, 0)}</td>
          <td><span className={`goal-status ${item.status.replace(/\s/g, '-')}`}>{item.status}</span></td>
          {canEditGoals && !isCloud && <td><button type="button" onClick={() => mutation.mutate({ indicator: item.goal.indicator, city: item.goal.city, change: null })}>Remover</button></td>}</tr>)}</tbody></table></div>}
    {canEditGoals && !isCloud && <form className="filters goal-form" onSubmit={event => { event.preventDefault(); const change = Number(form.change.replace(',', '.')); if (!Number.isFinite(change)) { setError('Informe a meta em percentual.'); return } mutation.mutate({ indicator: form.indicator, city: form.city, change }) }}>
      <label>Indicador<select value={form.indicator} onChange={event => setForm({ ...form, indicator: event.target.value })}>{insightIndicators.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label>Recorte<select value={form.city} onChange={event => setForm({ ...form, city: event.target.value })}><option value="">10º BPM</option>{bpmCities.map(city => <option key={city}>{city}</option>)}</select></label>
      <label>Variação (%)<input inputMode="decimal" value={form.change} onChange={event => setForm({ ...form, change: event.target.value })} /></label>
      <button type="submit" className="primary" disabled={mutation.isPending}>Salvar meta</button>
    </form>}
    {!canEditGoals && <p className="muted">As metas são definidas pelo administrador no aplicativo local.</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </>
}

// ---------------------------------------------------- Policiamento × crime

function PolicingTab({ data, reference }: Omit<TabProps, 'municipality'>) {
  const [range, setRange] = useRange(reference, 90)
  const [by, setBy] = useState<'city' | 'hour'>('city')
  const rows = useMemo(() => policingCoverage(data.rows, range, by), [data, range, by])
  return <>
    <div className="filters"><RangeFields range={range} onChange={setRange} />
      <label>Comparar por<select value={by} onChange={event => setBy(event.target.value as 'city' | 'hour')}><option value="city">Município</option><option value="hour">Faixa de 4 horas</option></select></label></div>
    <p className="muted">Compara a parcela de crimes (CVP, tentativas e MVI CAD) com a parcela de ocorrências atendidas pelas guarnições da escala. Diferença positiva: há mais crime do que atendimento proporcional naquele {by === 'city' ? 'município' : 'horário'}. Atendimento depende do acionamento: não mede patrulhamento preventivo.</p>
    {!rows.length ? <p className="empty">Sem crimes ou atendimentos no recorte.</p>
      : <div className="table-scroll"><table className="report-table"><thead><tr><th>{by === 'city' ? 'Município' : 'Horário'}</th><th>Crimes</th><th>% dos crimes</th><th>Atendimentos da escala</th><th>% dos atendimentos</th><th>Diferença</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.name}><td>{row.name}</td><td>{row.crimes}</td><td>{fmt(row.crimeShare, 1)}%</td><td>{row.policing}</td><td>{fmt(row.policingShare, 1)}%</td>
          <td><span className={row.gap >= 10 ? 'gap-high' : row.gap <= -10 ? 'gap-low' : ''}>{row.gap > 0 ? '+' : ''}{fmt(row.gap, 1)} p.p.</span></td></tr>)}</tbody></table></div>}
  </>
}

// --------------------------------------------------------- Boletim semanal

export function bulletinHtml(bulletin: Bulletin, version: string, analysis = ''): string {
  const line = (cells: (string | number)[]) => `<tr>${cells.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Boletim semanal ${escapeHtml(rangeLabel(bulletin.week))}</title><style>
@page{size:A4;margin:14mm}body{font:13px/1.5 Segoe UI,Arial,sans-serif;color:#17324d;margin:0;background:#edf2f8}main{max-width:850px;margin:20px auto;background:white;padding:36px;border-top:8px solid #d5a83e}h1{color:#0b335e;margin:0 0 4px;font-size:28px}h2{color:#0b335e;border-bottom:3px solid #d5a83e;padding-bottom:6px;font-size:18px;margin-top:26px}.eyebrow{text-transform:uppercase;letter-spacing:.15em;color:#ad7c16;font-size:11px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #d7e0eb;padding:6px 8px;text-align:left}th{background:#eaf0f8}.up{color:#b00020;font-weight:600}.down{color:#1b7a3c;font-weight:600}.note{color:#637789;font-size:11px}ul{padding-left:18px}@media print{body{background:white}main{margin:0;padding:0;border:0}}
</style></head><body><main><p class="eyebrow">10º BPM · PMAL · GTB 2.0 ${escapeHtml(version)}</p><h1>Boletim semanal de indicadores</h1><p>Semana de <strong>${escapeHtml(rangeLabel(bulletin.week))}</strong>, comparada com ${escapeHtml(rangeLabel(bulletin.previous))}. Emitido em ${escapeHtml(new Date().toLocaleDateString('pt-BR'))}.</p>
${analysis.trim() ? `<h2>Análise</h2><p>${escapeHtml(analysis.trim())}</p>` : ''}<h2>Indicadores</h2><table><thead><tr><th>Indicador</th><th>Semana</th><th>Semana anterior</th><th>Média de 4 semanas</th><th>Variação</th></tr></thead><tbody>${bulletin.lines.map(item => `<tr><td>${escapeHtml(item.label)}</td><td><strong>${item.current}</strong></td><td>${item.previous}</td><td>${fmt(item.average, 1)}</td><td class="${item.change !== null && item.change > 0 ? 'up' : item.change !== null && item.change < 0 ? 'down' : ''}">${escapeHtml(signedPercent(item.change))}</td></tr>`).join('')}</tbody></table>
<h2>Onde</h2><table><thead><tr><th>Municípios com mais crimes</th><th>Total</th></tr></thead><tbody>${bulletin.cities.map(item => line([item.name, item.total])).join('') || line(['Sem registros', 0])}</tbody></table>
${bulletin.neighborhoods.length ? `<table><thead><tr><th>Bairros com mais crimes</th><th>Total</th></tr></thead><tbody>${bulletin.neighborhoods.map(item => line([item.name, item.total])).join('')}</tbody></table>` : ''}
<h2>Quando</h2><p>${bulletin.peak ? `Faixa de 4 horas com mais crimes: <strong>${escapeHtml(bulletin.peak)}</strong>.` : 'Sem hora informada suficiente na semana.'}</p>
<h2>Alertas de aumento</h2>${bulletin.alerts.length ? `<ul>${bulletin.alerts.map(alert => `<li>${escapeHtml(alertText(alert, 7))}</li>`).join('')}</ul>` : '<p>Nenhum aumento fora do padrão na semana.</p>'}
<p class="note">Crimes: CVP, tentativas de homicídio, MVI CAD, violência doméstica, TCO e perturbação do sossego. Dados agregados, sem identificação de pessoas, sujeitos à conferência das bases oficiais.</p></main></body></html>`
}

/** Insere a análise antes do rodapé da mensagem (as duas últimas linhas). */
export function withAnalysis(message: string, analysis: string): string {
  if (!analysis.trim()) return message
  const lines = message.split('\n')
  lines.splice(lines.length - 2, 0, '--------------------', '\u{1F9ED} *Análise*', analysis.trim())
  return lines.join('\n')
}

function BulletinTab({ data, reference, aiAllowed = false }: Omit<TabProps, 'municipality'> & { aiAllowed?: boolean }) {
  const [week, setWeek] = useState<Range>(() => lastClosedWeek(reference))
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [analysis, setAnalysis] = useState('')
  const [note, setNote] = useState('')
  const aiModel = useLocalAi(aiAllowed)
  const bulletin = useMemo(() => buildBulletin(data.rows, week), [data, week])
  useEffect(() => { setAnalysis(''); setNote('') }, [week])
  const write = useMutation({
    mutationFn: () => draftText('bulletin', bulletinSummary(bulletin)),
    onSuccess: result => { if (result.text) setAnalysis(result.text); setNote(result.drafted ? 'Rascunho da IA local a partir do resumo automático; os números foram conferidos. Revise antes de enviar: a IA pode trocar o sentido de uma frase.' : result.note) },
    onError: () => setNote('A IA local não respondeu agora.'),
  })
  const message = useMemo(() => withAnalysis(bulletinWhatsapp(bulletin), analysis), [bulletin, analysis])
  return <>
    <div className="filters"><label>Semana iniciando na segunda-feira<input type="date" value={week.start} onChange={event => { const value = event.target.value; if (value) { const start = addDays(value, -((new Date(value + 'T12:00:00Z').getUTCDay() + 6) % 7)); setWeek({ start, end: addDays(start, 6) }) } }} /></label>
      <button type="button" onClick={() => setWeek(lastClosedWeek(reference))}>Última semana fechada</button></div>
    <p className="muted">Toda segunda-feira o boletim da semana anterior fica pronto aqui. Semana selecionada: {rangeLabel(week)}.</p>
    <div className="table-scroll"><table className="report-table"><thead><tr><th>Indicador</th><th>Semana</th><th>Anterior</th><th>Média 4 semanas</th><th>Variação</th></tr></thead>
      <tbody>{bulletin.lines.map(item => <tr key={item.indicator}><td>{item.label}</td><td><strong>{item.current}</strong></td><td>{item.previous}</td><td>{fmt(item.average, 1)}</td><td>{signedPercent(item.change)}</td></tr>)}</tbody></table></div>
    <label className="bulletin-analysis">Análise do boletim (opcional, entra no PDF e na mensagem)
      <textarea value={analysis} maxLength={1500} rows={4} placeholder="Escreva a análise da semana ou gere o resumo automático." onChange={event => setAnalysis(event.target.value)} /></label>
    <div className="report-toolbar"><button type="button" onClick={() => { setAnalysis(bulletinSummary(bulletin)); setNote('Resumo automático calculado pelas regras do GTB.') }}>Gerar resumo automático</button>
      {aiModel && <button type="button" disabled={write.isPending} onClick={() => write.mutate()}>{write.isPending ? 'Redigindo com a IA local… pode levar alguns minutos' : 'Reescrever o resumo em texto corrido (IA)'}</button>}</div>
    {note && <p className="muted" role="status">{note}</p>}
    <div className="report-toolbar">
      <button type="button" className="primary" onClick={() => { logActivity('report_printed', `Boletim semanal · ${rangeLabel(week)}`); void printReport(bulletinHtml(bulletin, APP_VERSION, analysis)).catch(failure => setError(String(failure.message))) }}>Imprimir ou salvar PDF</button>
      <a className="whatsapp-share" href={whatsappShareUrl(message)} target="_blank" rel="noopener noreferrer" onClick={() => logActivity('whatsapp_shared', `Boletim semanal · ${rangeLabel(week)}`)}>Abrir no WhatsApp</a>
      <button type="button" onClick={() => { void navigator.clipboard?.writeText(message).then(() => setCopied(true), () => setError('Não foi possível copiar. Selecione o texto abaixo.')) }}>Copiar mensagem</button>
    </div>
    {copied && <p className="success" role="status">Mensagem copiada.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <pre className="whatsapp-preview bulletin-text">{message}</pre>
  </>
}

// ------------------------------------------------------------- Painel TV

/** Tela cheia que alterna indicadores e alertas para a sala de situação. */
export function TvPanel({ onClose }: { onClose: () => void }) {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, refetchInterval: 300000 })
  const [slide, setSlide] = useState(0)
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => { setSlide(value => value + 1); setClock(new Date()) }, 15000)
    const tick = window.setInterval(() => setClock(new Date()), 1000)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
    return () => { window.clearInterval(timer); window.clearInterval(tick); window.removeEventListener('keydown', key); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined) }
  }, [onClose])
  const data = query.data
  const reference = data ? referenceDay(data.rows) : ''
  const content = useMemo(() => {
    if (!data || !reference) return null
    const year = Number(reference.slice(0, 4))
    const cards = (['mvi-cad', 'cvp', 'tentativas', 'domestica', 'armas', 'drogas'] as IndicatorId[]).map(id => {
      const projection = projectYear(indicatorRows(data.rows, id), year, reference)
      return { id, label: indicatorLabel(id), value: projection.actual, change: projection.previousSamePeriod ? (projection.actual - projection.previousSamePeriod) / projection.previousSamePeriod * 100 : null }
    })
    const alerts = detectAlerts(data.rows, { reference }).slice(0, 6)
    const crimes = crimeIndicators.filter(id => id !== 'mvi-neac').flatMap(id => indicatorRows(data.rows, id))
    const last30 = inRange(crimes, { start: addDays(reference, -29), end: reference })
    const cities = new Map<string, number>()
    for (const row of last30) cities.set(row.city, (cities.get(row.city) || 0) + row.records)
    const windows = peakWindows(dayHourMatrix(last30), 4)
    return { year, cards, alerts, cities: [...cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8), windows }
  }, [data, reference])
  const slides = content ? ['indicadores', 'alertas', 'onde'] : []
  const current = slides.length ? slides[slide % slides.length] : ''
  return createPortal(<div className="tv-panel" role="dialog" aria-label="Painel para TV">
    <header><div><p>10º BPM · GTB 2.0</p><h1>Sala de situação</h1></div><div className="tv-clock"><strong>{clock.toLocaleTimeString('pt-BR', { timeZone: 'America/Maceio' })}</strong><span>{clock.toLocaleDateString('pt-BR', { timeZone: 'America/Maceio', weekday: 'long', day: '2-digit', month: 'long' })}</span></div>
      <button type="button" onClick={onClose}>Sair (Esc)</button></header>
    {!content ? <p className="tv-loading">{query.error ? 'Não foi possível carregar os dados.' : 'Carregando…'}</p> : <main>
      {current === 'indicadores' && <section><h2>Acumulado de {content.year} até {dateLabel(reference)} · comparado ao mesmo período de {content.year - 1}</h2>
        <div className="tv-cards">{content.cards.map(card => <article key={card.id}><span>{card.label}</span><strong>{fmt(card.value)}</strong><small className={card.change === null || card.change === 0 ? '' : card.change > 0 ? 'up' : 'down'}>{signedPercent(card.change)}</small></article>)}</div></section>}
      {current === 'alertas' && <section><h2>Alertas de aumento · últimos 14 dias</h2>{content.alerts.length ? <ul className="tv-alerts">{content.alerts.map(alert => <li key={alert.indicator + alert.scope} className={alert.severity}>{alertText(alert)}</li>)}</ul> : <p className="tv-calm">Nenhum aumento fora do padrão.</p>}</section>}
      {current === 'onde' && <section><h2>Crimes nos últimos 30 dias</h2><div className="tv-split"><ol>{content.cities.map(([city, value]) => <li key={city}>{city}<strong>{value}</strong></li>)}</ol>
        <div><h3>Horários mais críticos</h3><ol>{content.windows.map(item => <li key={`${item.day}-${item.start}`}>{weekdayNames[item.day]} {String(item.start).padStart(2, '0')}h–{String((item.start + 4) % 24).padStart(2, '0')}h<strong>{item.total}</strong></li>)}</ol></div></div></section>}
      <footer>{slides.map((name, index) => <span key={name} className={index === slide % slides.length ? 'active' : ''} />)}<small>Troca a cada 15 s · atualiza a cada 5 min · sem dados pessoais</small></footer>
    </main>}
  </div>, document.body)
}
