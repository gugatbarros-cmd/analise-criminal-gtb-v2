import { useMemo, useState } from 'react'
import {
  knoxSpace, knoxTest, knoxTime, leadingSignals, nearRepeatAlerts, REINFORCEMENT_HOURS, reinforcementText, operationImpact, riskTargets, riskTerrain,
  type Operation, type RiskTarget,
} from '../services/advanced-analysis'
import { bpmCities } from '../services/report-model'
import { dateLabel, fmt, indicatorLabel, indicatorRows, insightIndicators, signedPercent, type InsightsDataset } from '../services/insights-model'
import { AnalysisChart } from './AnalysisChart'

type Props = { data: InsightsDataset; reference: string; municipality?: string }
const tone = (value: number | null) => value === null ? '' : value < 0 ? 'down' : value > 0 ? 'up' : ''
const pValue = (p: number) => p < 0.001 ? '< 0,001' : fmt(p, 3)

// ------------------------------------------------------- Efeito de operações

const STORAGE = 'gtb-operacoes'
const loadOperations = (): Operation[] => { try { return JSON.parse(localStorage.getItem(STORAGE) || '[]') } catch { return [] } }

export function OperationsTab({ data, reference, municipality }: Props) {
  const [operations, setOperations] = useState<Operation[]>(loadOperations)
  const blank: Operation = { id: '', name: '', indicator: 'cvp', city: municipality || bpmCities[0], neighborhood: '', start: '', end: '' }
  const [form, setForm] = useState<Operation>(blank)
  const [selected, setSelected] = useState<string>(() => loadOperations()[0]?.id || '')
  const save = (next: Operation[]) => { setOperations(next); localStorage.setItem(STORAGE, JSON.stringify(next)) }
  const current = operations.find(item => item.id === selected) || (form.start ? form : null)
  const impact = useMemo(() => current ? operationImpact(data.rows, current, reference) : null, [data, current, reference])
  const neighborhoods = useMemo(() => [...new Set(indicatorRows(data.rows, form.indicator, form.city).map(row => row.neighborhood).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [data, form.indicator, form.city])
  return <>
    <p className="muted">Mede se o crime caiu na área da operação mais do que no restante do batalhão, no mesmo intervalo (diferença-em-diferenças). O período anterior tem a mesma duração da operação. Com bairro escolhido, mostra se o crime migrou para o restante do município (quociente de deslocamento ponderado, WDQ). As operações ficam salvas neste navegador.</p>
    <form className="filters goal-form" onSubmit={event => { event.preventDefault(); if (!form.name || !form.start) return; const item = { ...form, id: String(Date.now()) }; save([item, ...operations]); setSelected(item.id); setForm(blank) }}>
      <label>Operação<input value={form.name} placeholder="Nome" onChange={event => setForm({ ...form, name: event.target.value })} /></label>
      <label>Indicador<select value={form.indicator} onChange={event => setForm({ ...form, indicator: event.target.value })}>{insightIndicators.filter(item => item.crime).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label>Município<select value={form.city} onChange={event => setForm({ ...form, city: event.target.value, neighborhood: '' })}>{bpmCities.map(city => <option key={city}>{city}</option>)}</select></label>
      <label>Bairro (opcional)<select value={form.neighborhood} onChange={event => setForm({ ...form, neighborhood: event.target.value })}><option value="">Município inteiro</option>{neighborhoods.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Início<input type="date" value={form.start} onChange={event => { setForm({ ...form, start: event.target.value }); setSelected('') }} /></label>
      <label>Fim<input type="date" value={form.end} onChange={event => setForm({ ...form, end: event.target.value })} /></label>
      <button type="submit" className="primary" disabled={!form.name || !form.start}>Salvar operação</button>
    </form>
    {operations.length > 0 && <div className="filters"><label>Operações salvas<select value={selected} onChange={event => setSelected(event.target.value)}><option value="">— prévia do formulário —</option>{operations.map(item => <option key={item.id} value={item.id}>{item.name} · {dateLabel(item.start)}</option>)}</select></label>
      {selected && <button type="button" onClick={() => { save(operations.filter(item => item.id !== selected)); setSelected('') }}>Excluir</button>}</div>}
    {!current && <p className="empty">Cadastre uma operação (ou informe o início no formulário) para ver o efeito.</p>}
    {current && !impact && <p className="empty">Datas inválidas ou fora da base.</p>}
    {current && impact && <>
      <h3>{current.name || 'Prévia'} · {indicatorLabel(current.indicator)} · {current.neighborhood ? `${current.neighborhood}, ` : ''}{current.city}</h3>
      <div className="seized-kpis insight-kpis">
        <article><span>Área · antes → durante</span><strong>{impact.treated.pre} → {impact.treated.post}</strong><small className={tone(impact.treated.change)}>{signedPercent(impact.treated.change)}</small></article>
        <article><span>Controle · {impact.control.label}</span><strong>{impact.control.pre} → {impact.control.post}</strong><small className={tone(impact.control.change)}>{signedPercent(impact.control.change)}</small></article>
        <article><span>Efeito líquido estimado</span><strong className={tone(impact.effect)}>{impact.effect === null ? '—' : signedPercent(impact.effect)}</strong><small>{impact.low === null ? 'sem base suficiente' : `IC 95% ${signedPercent(impact.low)} a ${signedPercent(impact.high)} · p ${pValue(impact.p!)}`}</small></article>
        <article><span>Mesmo período do ano anterior</span><strong>{impact.lastYear.post}</strong><small className={tone(impact.lastYear.change)}>{signedPercent(impact.lastYear.change)} até agora</small></article>
      </div>
      <p><strong>{impact.verdict}</strong> Antes: {dateLabel(impact.pre.start)} a {dateLabel(impact.pre.end)}; durante: {dateLabel(impact.post.start)} a {dateLabel(impact.post.end)} ({impact.days} dias).</p>
      {impact.displacement && <p>Deslocamento · {impact.displacement.label}: {impact.displacement.pre} → {impact.displacement.post}{impact.displacement.wdq !== null && <> · WDQ {fmt(impact.displacement.wdq, 2)}</>}. {impact.displacement.reading}</p>}
      <AnalysisChart title="Registros por semana na área" kind="line" items={impact.weekly.map(item => ({ name: `${dateLabel(item.week).slice(0, 5)}${item.phase === 'durante' ? '*' : ''}`, total: item.treated }))} />
      <p className="muted">* semanas durante a operação. Com poucos registros, o efeito precisa de mais tempo para ser confirmado; a comparação com o controle desconta mudanças gerais (sazonalidade, eventos regionais).</p>
    </>}
  </>
}

// -------------------------------------------------------- Risco do terreno

export function TerrainTab({ data, reference, municipality }: Props) {
  const [target, setTarget] = useState<RiskTarget>('letal')
  const model = useMemo(() => riskTerrain(data.rows, target, reference), [data, target, reference])
  const cells = model ? model.cells.filter(cell => !municipality || cell.city === municipality) : []
  return <>
    <p className="muted">Modelagem do risco do terreno (RTM): em vez de olhar só onde já houve crime, identifica quais condições do lugar aumentam o risco, em células de cerca de 550 m nos últimos 24 meses. Cada fator vale para a célula onde ocorre e as oito vizinhas. Os fatores entram juntos numa regressão de Poisson; ficam no mapa os que aumentam o risco com significância de 5%.</p>
    <div className="filters"><label>Crime analisado<select value={target} onChange={event => setTarget(event.target.value as RiskTarget)}>{Object.entries(riskTargets).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}</select></label></div>
    {!model && <p className="empty">Sem fatos com coordenadas suficientes.</p>}
    {model && <>
      <div className="table-scroll"><table className="report-table"><thead><tr><th>Fator de risco</th><th>Risco relativo ajustado</th><th>p</th><th>Células influenciadas</th><th>No modelo</th></tr></thead><tbody>
        {model.factors.map(item => <tr key={item.id}><td>{item.label}</td><td>{fmt(item.rr, 2)}×</td><td>{pValue(item.p)}</td><td>{item.exposed}</td><td>{item.used ? 'Sim' : 'Não'}</td></tr>)}
      </tbody></table></div>
      {model.validation && <p>Validação: com o modelo ajustado até {dateLabel(model.validation.trainEnd)}, os 10% de células de maior risco concentraram <strong>{fmt(model.validation.rtmHit ?? 0, 1)}%</strong> dos {model.validation.testEvents} fatos seguintes; os 10% de células com mais fatos passados (pontos quentes) concentraram {fmt(model.validation.hotspotHit ?? 0, 1)}%.</p>}
      <h3>Células de maior risco{municipality ? ` · ${municipality}` : ''}</h3>
      {!cells.length ? <p className="empty">Nenhuma célula com fator significativo neste recorte.</p> :
        <div className="table-scroll"><table className="report-table"><thead><tr><th>Local de referência</th><th>Município</th><th>Risco</th><th>Fatos no período</th><th>Fatores presentes</th></tr></thead><tbody>
          {cells.map(cell => <tr key={cell.key}><td>{cell.place}</td><td>{cell.city}</td><td>{fmt(cell.score, 1)}×</td><td>{cell.past}</td><td>{cell.factors.join(', ')}</td></tr>)}
        </tbody></table></div>}
      <p className="muted">Risco 1× é o de uma célula sem nenhum fator. Células com risco alto e poucos fatos passados são candidatas a patrulha preventiva antes que o crime apareça. Fatores vêm da própria base (ocorrências geolocalizadas); locais sem coordenadas não entram.</p>
    </>}
  </>
}

// ------------------------------------------------------ Repetição próxima

export function NearRepeatTab({ data, reference, municipality }: Props) {
  const [target, setTarget] = useState('letal')
  const result = useMemo(() => knoxTest(data.rows, target === 'letal' ? ['mvi-cad', 'tentativas'] : [target], reference, { city: municipality }), [data, target, reference, municipality])
  const reinforcement = useMemo(() => target === 'letal' ? nearRepeatAlerts(data.rows, new Date(), { city: municipality }) : null, [data, target, municipality])
  return <>
    <p className="muted">Teste de Knox: verifica se, depois de um fato, outros acontecem perto (no espaço e no tempo) com mais frequência do que o acaso explicaria. As datas são embaralhadas 99 vezes para obter o esperado. Quando há padrão significativo, fatos recentes geram uma zona de atenção pelo prazo encontrado e, para homicídios e tentativas das últimas 48 horas, um alerta de reforço no raio comprovado, também exibido no dashboard.</p>
    <div className="filters"><label>Crime analisado<select value={target} onChange={event => setTarget(event.target.value)}>
      <option value="letal">Violência letal e tentativas</option><option value="cvp">Roubos (CVP)</option><option value="domestica">Violência doméstica</option></select></label></div>
    {!result && <p className="empty">Menos de 10 fatos com coordenadas nos últimos 24 meses.</p>}
    {result && <>
      <div className="table-scroll"><table className="report-table"><thead><tr><th>Distância</th>{knoxTime.map(days => <th key={days}>até {days} dias</th>)}</tr></thead><tbody>
        {knoxSpace.map(space => <tr key={space}><th>até {space} m</th>{knoxTime.map(days => { const cell = result.cells.find(item => item.space === space && item.time === days)!; const hit = cell.p <= 0.05 && (cell.ratio ?? 0) >= 1.2 && cell.observed >= 3
          return <td key={days} className={hit ? 'up' : ''} title={`observado ${cell.observed}, esperado ${fmt(cell.expected, 1)}, p ${pValue(cell.p)}`}>{cell.ratio === null ? '—' : `${fmt(cell.ratio, 2)}×`}{hit ? ' *' : ''}</td> })}</tr>)}
      </tbody></table></div>
      <p className="muted">Razão observado/esperado de pares de fatos; * significativo (p ≤ 0,05, ao menos 3 pares e 20% acima do acaso). Base: {result.events} fatos com coordenadas{municipality ? ` em ${municipality}` : ''}.</p>
      {!result.significant.length ? <p>Sem padrão de repetição próxima além do acaso neste recorte.</p> : <>
        <p><strong>Padrão encontrado:</strong> {result.significant.map(cell => `até ${cell.space} m em até ${cell.time} dias (${fmt(cell.ratio!, 1)}× o acaso)`).join('; ')}.</p>
        {reinforcement && <>
          <h3>Reforço nas próximas {REINFORCEMENT_HOURS} horas</h3>
          {!reinforcement.pattern ? <p className="muted">Até hoje, a base não mostra repetição próxima significativa para violência letal e tentativas{municipality ? ` em ${municipality}` : ''}: nenhum reforço automático.</p>
            : !reinforcement.alerts.length ? <p className="muted">Nenhum homicídio ou tentativa com coordenadas nas últimas {REINFORCEMENT_HOURS} horas. Quando houver, o reforço aparece aqui e no dashboard, no raio de {reinforcement.pattern.space} m.</p>
            : <div className="alert-list">{reinforcement.alerts.map(alert => <article key={alert.latitude + ':' + alert.longitude} className="insight-alert alta"><span className="alert-badge">Reforço {REINFORCEMENT_HOURS} h</span><p>{reinforcementText(alert, reinforcement.pattern!)}</p></article>)}</div>}
        </>}
        <h3>Zonas de atenção ativas</h3>
        {!result.active.length ? <p className="muted">Nenhum fato recente dentro da janela encontrada.</p> :
          <div className="table-scroll"><table className="report-table"><thead><tr><th>Fato em</th><th>Local</th><th>Município</th><th>Atenção até</th></tr></thead><tbody>
            {result.active.map((item, index) => <tr key={index}><td>{dateLabel(item.date)}</td><td>{item.place}</td><td>{item.city}</td><td>{dateLabel(item.until)}</td></tr>)}
          </tbody></table></div>}
      </>}
    </>}
  </>
}

// ---------------------------------------------------- Sinais antecedentes

export function SignalsTab({ data, reference, municipality }: Props) {
  const [target, setTarget] = useState<'mvi-neac' | 'mvi-cad'>('mvi-cad')
  const result = useMemo(() => leadingSignals(data.rows, target, reference, municipality || ''), [data, target, reference, municipality])
  return <>
    <p className="muted">Procura indicadores que sobem semanas antes das MVI. Para cada um, testa defasagens de 1 a 8 semanas numa regressão de Poisson que desconta a tendência, nas últimas 156 semanas. “Forte” exige significância corrigida para as oito defasagens testadas. A coluna “agora” compara as últimas quatro semanas com o habitual.</p>
    <div className="filters"><label>MVI de referência<select value={target} onChange={event => setTarget(event.target.value as 'mvi-neac' | 'mvi-cad')}><option value="mvi-cad">MVI CAD (mais atual)</option><option value="mvi-neac">MVI NEAC</option></select></label></div>
    {!result && <p className="empty">Menos de 10 MVI no recorte: sem base para procurar sinais.</p>}
    {result && <>
      <div className="table-scroll"><table className="report-table"><thead><tr><th>Indicador</th><th>Antecede em</th><th>Efeito de +1 desvio</th><th>p</th><th>Leitura</th><th>Agora (4 semanas)</th></tr></thead><tbody>
        {result.signals.map(item => <tr key={item.id}><td>{item.label}</td><td>{item.lag} sem.</td><td>{item.rr > 1 ? '+' : ''}{fmt((item.rr - 1) * 100, 0)}% nas MVI <small>({fmt(item.low, 2)}–{fmt(item.high, 2)})</small></td><td>{pValue(item.p)}</td>
          <td>{item.strong ? <strong>Sinal forte</strong> : item.rr > 1 && item.p < 0.05 ? 'Sinal fraco' : 'Sem sinal'}</td>
          <td className={item.elevated ? 'up' : ''}>{item.recent} <small>(habitual {fmt(item.usual, 1)})</small>{item.elevated ? ' · elevado' : ''}</td></tr>)}
      </tbody></table></div>
      {result.signals.some(item => item.strong && item.elevated) && <p className="error" role="alert">Atenção: indicador com sinal forte está elevado agora. Reforce a prevenção de MVI nas próximas semanas.</p>}
      <p className="muted">{result.targetTotal} MVI em {result.weeks} semanas. Associação estatística não prova causa: o sinal serve para antecipar atenção, e deve ser reavaliado a cada atualização.</p>
    </>}
  </>
}
