/** Relatório imprimível do estudo criminal e de projeção do MVI NEAC. */
import { fmt } from './insights-model'
import { populationSource } from './population'
import { dayLabel, monthLabel, percent, signed, type MviForecastStudy } from './mvi-forecast-model'

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const tone = (value: number | null) => value === null ? '' : value < 0 ? 'down' : value > 0 ? 'up' : ''
const cell = (value: unknown, className = '') => `<td${className ? ` class="${className}"` : ''}>${esc(value)}</td>`
const table = (headers: string[], rows: string[]) => `<table><thead><tr>${headers.map(item => `<th>${esc(item)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`

/** Direções práticas derivadas do perfil; sempre sujeitas à leitura do analista. */
export function recommendations(study: MviForecastStudy): string[] {
  const out: string[] = []
  const weekdays = [...study.weekdays].sort((a, b) => b.total - a.total).slice(0, 2).filter(item => item.total)
  const bands = [...study.bands].sort((a, b) => b.total - a.total).slice(0, 2)
  const months = [...study.seasonality].sort((a, b) => b.index - a.index).slice(0, 3)
  const cities = study.cities.slice(0, 3)
  if (weekdays.length && bands.length)
    out.push(`Concentrar o policiamento ostensivo e as abordagens em ${weekdays.map(item => item.name.toLowerCase()).join(' e ')}, entre ${bands.map(item => item.name).join(' e ')}, faixas com maior número de vítimas nos cinco anos.`)
  if (!study.city && cities.length)
    out.push(`Priorizar ${cities.map(item => item.city).join(', ')}, que somam ${fmt(cities.reduce((sum, item) => sum + item.years.reduce((a, b) => a + b, 0), 0) / Math.max(1, study.total) * 100, 1)}% das vítimas do período.`)
  if (months.length)
    out.push(`Planejar reforço sazonal para ${months.map(item => monthLabel(item.month)).join(', ')}, meses com índice sazonal mais alto.`)
  const firearm = study.tags.find(item => item.name === 'Arma de fogo')
  if (firearm && firearm.share >= 40) out.push(`Manter a retirada de armas de fogo como eixo: o marcador aparece em ${fmt(firearm.share, 1)}% das vítimas.`)
  const moto = study.tags.find(item => item.name === 'Motocicleta')
  if (moto && moto.share >= 10) out.push(`Incluir fiscalização de motocicletas (garupa, placa, condutor) nas faixas críticas: o marcador aparece em ${fmt(moto.share, 1)}% das vítimas.`)
  const rising = study.cities.filter(item => item.ytd > item.ytdPrevious && item.ytd >= 2)
  if (rising.length) out.push(`Acompanhar de perto ${rising.map(item => `${item.city} (${item.ytdPrevious}→${item.ytd} no mesmo período)`).join(', ')}, onde o ano corrente supera o anterior.`)
  if (study.next) out.push(`Adotar como referência de meta para ${study.next.year} não ultrapassar ${fmt(study.next.value, 0)} vítimas (projeção central) e usar o limite superior (${fmt(study.next.high, 0)}) como sinal de alerta na revisão trimestral.`)
  return out
}

/** Barras anuais com o realizado e a projeção (faixa provável como linha de erro). */
function annualChart(study: MviForecastStudy): string {
  const bars = [
    ...study.lines.map(line => ({ label: String(line.year), value: line.total, low: null as number | null, high: null as number | null, kind: 'real' })),
    ...(study.current.year > study.years[study.years.length - 1] ? [{ label: `${study.current.year}*`, value: study.closing.value, low: study.closing.low, high: study.closing.high, kind: 'closing' }] : []),
    ...(study.next ? [{ label: `${study.next.year}*`, value: study.next.value, low: study.next.low, high: study.next.high, kind: 'next' }] : []),
  ]
  const width = 720, height = 230, left = 36, bottom = 28, top = 14
  const max = Math.max(1, ...bars.map(bar => bar.high ?? bar.value)) * 1.08
  const step = (width - left) / bars.length, barWidth = step * 0.56
  const y = (value: number) => top + (height - top - bottom) * (1 - value / max)
  const meanY = y(study.mean)
  const colors: Record<string, string> = { real: '#215b98', closing: '#d5a83e', next: '#8f9db0' }
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Vítimas por ano e projeções">
<line x1="${left}" x2="${width}" y1="${meanY}" y2="${meanY}" stroke="#b00020" stroke-dasharray="5 4"/>
${bars.map((bar, index) => {
    const x = left + index * step + (step - barWidth) / 2
    const errorBar = bar.low !== null && bar.high !== null ? `<line x1="${x + barWidth / 2}" x2="${x + barWidth / 2}" y1="${y(bar.high)}" y2="${y(bar.low)}" stroke="#17324d"/><line x1="${x + barWidth / 2 - 6}" x2="${x + barWidth / 2 + 6}" y1="${y(bar.high)}" y2="${y(bar.high)}" stroke="#17324d"/><line x1="${x + barWidth / 2 - 6}" x2="${x + barWidth / 2 + 6}" y1="${y(bar.low)}" y2="${y(bar.low)}" stroke="#17324d"/>` : ''
    return `<rect x="${x}" y="${y(bar.value)}" width="${barWidth}" height="${y(0) - y(bar.value)}" rx="3" fill="${colors[bar.kind]}"/>${errorBar}<text x="${x + barWidth / 2}" y="${y(bar.high ?? bar.value) - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#17324d">${fmt(bar.value, 0)}</text><text x="${x + barWidth / 2}" y="${height - 10}" text-anchor="middle" font-size="11" fill="#17324d">${esc(bar.label)}</text>`
  }).join('')}
</svg><p class="note">Azul: realizado. Dourado: fechamento projetado do ano corrente. Cinza: projeção do próximo ano. Linhas verticais: faixa provável (95%). Tracejado vermelho: média de ${study.years[0]}–${study.years[study.years.length - 1]} (${fmt(study.mean, 1)}).</p>`
}

export function mviForecastHtml(study: MviForecastStudy, version: string): string {
  const { years, lines, current } = study
  const first = years[0], last = years[years.length - 1]
  const partial = current.year > last
  const scope = study.city || '10º BPM (todos os municípios)'
  const annualRows = lines.map(line => `<tr>${cell(line.year)}${cell(line.total)}${cell(line.rate === null ? '—' : fmt(line.rate, 1))}${cell(signed(line.change), tone(line.change))}${cell(line.index === null ? '—' : fmt(line.index, 1))}${cell(line.samePeriod)}${cell(signed(percent(line.samePeriod, current.total)), tone(percent(line.samePeriod, current.total)))}</tr>`)
  if (partial) annualRows.push(`<tr class="highlight">${cell(`${current.year} (até ${dayLabel(study.reference)})`)}${cell(current.total)}${cell(study.rate.closing === null ? '—' : `${fmt(study.rate.closing, 1)} (proj.)`)}${cell(signed(current.change), tone(current.change))}${cell('—')}${cell(current.total)}${cell('—')}</tr>`)
  const tools = [
    ['Variação ' + first + ' → ' + last, signed(study.fiveYearChange), 'Diferença entre o primeiro e o último ano completo.'],
    ['Taxa média anual composta', signed(study.cagr), 'Ritmo anual equivalente entre os extremos.'],
    ['Média e desvio-padrão anual', `${fmt(study.mean, 1)} ± ${fmt(study.deviation, 1)}`, 'Faixa típica de vítimas por ano.'],
    ['Regressão linear (MQO)', `${study.ols.slope > 0 ? '+' : ''}${fmt(study.ols.slope, 1)} vítimas/ano · R² ${fmt(study.ols.r2, 2)}`, 'R² baixo indica que a reta explica pouco da oscilação.'],
    ['Inclinação de Theil-Sen', `${study.theilSen > 0 ? '+' : ''}${fmt(study.theilSen, 1)} vítimas/ano`, 'Robusta a um ano atípico.'],
    ...(study.trend ? [['Regressão de Poisson (mensal)', `${signed(study.trend.annualChange)} ao ano · IC 95% ${signed(study.trend.low)} a ${signed(study.trend.high)} · p = ${fmt(study.trend.p, 3)}`, `${study.trend.significant ? 'Significativa' : 'Não significativa'} a 5%. Dispersão ${fmt(study.trend.dispersion, 2)} (erros corrigidos por quase-Poisson).`]] : []),
    ...(study.mannKendall ? [['Teste de Mann-Kendall (mensal)', `Z = ${fmt(study.mannKendall.z, 2)} · p = ${fmt(study.mannKendall.p, 3)}`, study.mannKendall.direction === 'sem tendência' ? 'Sem tendência monotônica confirmada a 5%.' : `Tendência de ${study.mannKendall.direction} confirmada a 5%.`]] : []),
  ].map(([name, value, note]) => `<tr>${cell(name)}<td><strong>${esc(value)}</strong></td>${cell(note)}</tr>`)
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
  const cityRows = study.cities.map(item => `<tr>${cell(item.city)}${item.years.map(value => cell(value)).join('')}${cell(item.rate === null ? '—' : fmt(item.rate, 1))}${cell(signed(item.fiveYearChange, 0), tone(item.fiveYearChange))}${partial ? cell(`${item.ytdPrevious} → ${item.ytd}`, tone(item.ytd - item.ytdPrevious)) : ''}${cell(item.trend === null ? '—' : signed(item.trend))}${cell(fmt(item.next, 1))}</tr>`)
  const distribution = (items: MviForecastStudy['tags']) => items.map(item => `<tr>${cell(item.name)}${cell(item.first)}${cell(item.last)}${cell(signed(percent(item.first, item.last), 0), tone(percent(item.first, item.last)))}${cell(item.window)}${cell(`${fmt(item.share, 1)}%`)}</tr>`)
  const peakBands = [...study.bands].sort((a, b) => b.total - a.total)
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Estudo e projeção MVI NEAC ${first}–${study.next?.year || last}</title><style>
@page{size:A4;margin:14mm}body{font:12.5px/1.5 Segoe UI,Arial,sans-serif;color:#17324d;margin:0;background:#edf2f8}main{max-width:880px;margin:20px auto;background:white;padding:36px;border-top:8px solid #d5a83e}h1{color:#0b335e;margin:0 0 4px;font-size:26px}h2{color:#0b335e;border-bottom:3px solid #d5a83e;padding-bottom:6px;font-size:17px;margin-top:26px;break-after:avoid}h3{font-size:14px;margin:16px 0 6px;color:#0b335e;break-after:avoid}.eyebrow{text-transform:uppercase;letter-spacing:.15em;color:#ad7c16;font-size:11px}table{width:100%;border-collapse:collapse;font-size:11.5px;margin:6px 0 10px;break-inside:avoid}th,td{border:1px solid #d7e0eb;padding:5px 7px;text-align:left}th{background:#eaf0f8}.up{color:#b00020;font-weight:600}.down{color:#1b7a3c;font-weight:600}.highlight td{background:#fff7e3;font-weight:600}.note{color:#637789;font-size:11px}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}.kpis article{border:1px solid #d7e0eb;border-radius:8px;padding:8px 10px}.kpis span{display:block;font-size:10.5px;color:#637789}.kpis strong{font-size:20px;color:#0b335e}.kpis small{display:block;font-size:10.5px}.chart{width:100%;height:auto}ol,ul{padding-left:20px}li{margin:3px 0}@media print{body{background:white}main{margin:0;padding:0;border:0}}
</style></head><body><main>
<p class="eyebrow">10º BPM · PMAL · Análise criminal · GTB 2.0 ${esc(version)}</p>
<h1>Estudo criminal e projeção de MVI</h1>
<p>Fonte: <strong>NEAC</strong> (vítimas elegíveis). Recorte: <strong>${esc(scope)}</strong>. Período de estudo: <strong>${first} a ${last}</strong>${partial ? ` e ${current.year} até <strong>${dayLabel(study.reference)}</strong>` : ''}. Emitido em ${esc(new Date().toLocaleDateString('pt-BR'))}.</p>
<div class="kpis">
<article><span>Vítimas ${first}–${last}</span><strong>${study.total}</strong><small>média ${fmt(study.mean, 1)}/ano</small></article>
${study.rate.mean !== null ? `<article><span>Taxa média por 100 mil</span><strong>${fmt(study.rate.mean, 1)}</strong><small>Brasil 2025 (homicídios): ${fmt(study.rate.national.rate, 1)}</small></article>` : ''}
<article><span>Variação ${first} → ${last}</span><strong class="${tone(study.fiveYearChange)}">${esc(signed(study.fiveYearChange))}</strong><small>${lines[0].total} → ${lines[lines.length - 1].total}</small></article>
${partial ? `<article><span>${current.year} × mesmo período ${current.year - 1}</span><strong class="${tone(current.change)}">${esc(signed(current.change))}</strong><small>${lines[lines.length - 1].samePeriod} → ${current.total}</small></article>
<article><span>Fechamento projetado ${current.year}</span><strong>${fmt(study.closing.value, 0)}</strong><small>faixa ${fmt(study.closing.low, 0)}–${fmt(study.closing.high, 0)}</small></article>` : ''}
${study.next ? `<article><span>Projeção ${study.next.year}</span><strong>${fmt(study.next.value, 0)}</strong><small>faixa ${fmt(study.next.low, 0)}–${fmt(study.next.high, 0)}</small></article>` : ''}
${study.trend ? `<article><span>Tendência (Poisson)</span><strong class="${tone(study.trend.annualChange)}">${esc(signed(study.trend.annualChange))}/ano</strong><small>${study.trend.significant ? 'significativa' : 'não significativa'} · p ${fmt(study.trend.p, 3)}</small></article>` : ''}
${study.quinquennium.change !== null ? `<article><span>Quinquênio × anterior</span><strong class="${tone(study.quinquennium.change)}">${esc(signed(study.quinquennium.change))}</strong><small>${study.quinquennium.previous} → ${study.quinquennium.current}</small></article>` : ''}
</div>
<h2>1. Síntese</h2><ol>${study.findings.map(item => `<li>${esc(item)}</li>`).join('')}</ol>
<h2>2. Evolução dos últimos cinco anos</h2>${annualChart(study)}
${table(['Ano', 'Vítimas', 'Taxa/100 mil', 'Variação a/a', `Índice (${first} = 100)`, `Até ${dayLabel(study.reference).slice(0, 5)}`, `${current.year} × mesmo período`], annualRows)}
<p class="note">Taxa por 100 mil habitantes com a população do ${esc(populationSource)}. Referência: ${esc(study.rate.national.label)} = ${fmt(study.rate.national.rate, 1)} (${esc(study.rate.national.source)}); o MVI inclui também latrocínio e lesão corporal seguida de morte. A coluna “Até ${dayLabel(study.reference).slice(0, 5)}” conta cada ano de 1º de janeiro até o mesmo dia e mês da última data da base, para comparar períodos equivalentes.</p>
${study.quinquennium.change !== null ? `<h3>Quinquênio atual × anterior</h3>${table(['Período', 'Vítimas', 'Média anual'], [`<tr>${cell(`${study.quinquennium.previousYears[0]}–${study.quinquennium.previousYears[1]}`)}${cell(study.quinquennium.previous)}${cell(fmt(study.quinquennium.previous / years.length, 1))}</tr>`, `<tr>${cell(`${first}–${last}`)}${cell(study.quinquennium.current)}${cell(fmt(study.quinquennium.current / years.length, 1))}</tr>`, `<tr class="highlight">${cell('Variação')}${cell(signed(study.quinquennium.change), tone(study.quinquennium.change))}${cell('')}</tr>`])}` : ''}
<h2>3. Ferramentas de tendência</h2>${table(['Ferramenta', 'Resultado', 'Leitura'], tools)}
<p class="note">Regressão de Poisson com exposição em dias sobre ${years.length * 12}+ meses: modela contagens pequenas melhor que a reta comum. O teste de Mann-Kendall não depende de distribuição e confirma ou não uma tendência monotônica. Quando as duas ferramentas divergem, a tendência deve ser lida como indicativa.</p>
<h2>4. Projeções</h2>
${partial ? `<h3>Fechamento de ${current.year}</h3>${table(['Método', 'Projeção'], study.closing.methods.map(item => `<tr>${cell(item.label)}${cell(fmt(item.value, 1))}</tr>`).concat(`<tr class="highlight">${cell('Combinação (média)')}${cell(`${fmt(study.closing.value, 1)} · faixa ${fmt(study.closing.low, 0)}–${fmt(study.closing.high, 0)}`)}</tr>`))}` : ''}
${study.next ? `<h3>Projeção para ${study.next.year}</h3>${table(['Método', 'Projeção', 'Erro médio retroativo', 'Peso na combinação'], study.next.methods.map(item => { const score = study.scores.find(entry => entry.id === item.id); return `<tr>${cell(item.label)}${cell(fmt(item.value, 1))}${cell(score ? `${fmt(score.error, 1)}%` : '—')}${cell(score ? `${fmt(score.weight, 0)}%` : '—')}</tr>` }).concat(`<tr class="highlight">${cell('Combinação ponderada')}${cell(`${fmt(study.next.value, 1)} · faixa ${fmt(study.next.low, 0)}–${fmt(study.next.high, 0)}`)}${cell(study.backtestError === null ? '—' : `${fmt(study.backtestError, 1)}%`)}${cell('100%')}</tr>`))}
<h3>Distribuição mensal esperada em ${study.next.year}</h3>${table(months, [`<tr>${study.next.monthly.map(item => cell(fmt(item.value, 1))).join('')}</tr>`])}` : ''}
${study.backtests.length ? `<h3>Validação retroativa</h3>${table(['Ano previsto', 'Realizado', 'Previsto (combinação simples)', 'Erro', ...study.backtests[0].methods.map(item => item.label)], study.backtests.map(item => `<tr>${cell(item.year)}${cell(item.actual)}${cell(fmt(item.predicted, 1))}${cell(`${fmt(item.error, 1)}%`)}${item.methods.map(method => cell(fmt(method.value, 1))).join('')}</tr>`))}<p class="note">Cada ano foi previsto usando somente os cinco anos anteriores a ele. O erro retroativo de cada método define o seu peso na projeção final (quanto menor o erro, maior o peso).</p>` : ''}
<h2>5. Sazonalidade e horário</h2>
${table(['', ...months], [`<tr><th>Média/mês</th>${study.seasonality.map(item => cell(fmt(item.mean, 1))).join('')}</tr>`, `<tr><th>Índice</th>${study.seasonality.map(item => cell(fmt(item.index, 2), item.index >= 1.15 ? 'up' : item.index <= 0.85 ? 'down' : '')).join('')}</tr>`])}
<p class="note">Índice sazonal: média do mês ÷ média mensal dos cinco anos. Acima de 1 indica mês acima do normal.</p>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
<div>${table(['Dia da semana', 'Vítimas', '%'], study.weekdays.map(item => `<tr>${cell(item.name)}${cell(item.total)}${cell(`${fmt(item.total / Math.max(1, study.total) * 100, 1)}%`)}</tr>`))}</div>
<div>${table(['Faixa horária', 'Vítimas'], peakBands.slice(0, 7).map(item => `<tr>${cell(item.name)}${cell(item.total)}</tr>`))}<p class="note">Hora informada em ${study.hourCoverage.valid} de ${study.hourCoverage.total} vítimas (${fmt(study.hourCoverage.valid / Math.max(1, study.hourCoverage.total) * 100, 1)}%).</p></div>
</div>
${study.city ? '' : `<h2>6. Municípios</h2>${table(['Município', ...years.map(String), 'Taxa média/100 mil', `${first}→${last}`, ...(partial ? [`${current.year - 1}→${current.year} (mesmo período)`] : []), 'Tendência a.a.', `Projeção ${study.next?.year || ''}`], cityRows)}<p class="note">A taxa média permite comparar municípios de tamanhos diferentes. Em municípios com poucas vítimas por ano, percentuais e tendências oscilam muito: use as contagens absolutas como referência principal.</p>`}
<h2>${study.city ? 6 : 7}. Perfil dos fatos</h2>
${table(['Classificação', first.toString(), last.toString(), 'Variação', `${first}–${last}`, '% do período'], distribution(study.categories))}
${(() => {
  const strip = (prefix: string) => study.tags.filter(item => item.name.startsWith(prefix)).map(item => ({ ...item, name: item.name.slice(prefix.length) }))
  const general = study.tags.filter(item => !item.name.startsWith('Motivação: ') && !item.name.startsWith('Antecedente: '))
  const headers = (title: string) => [title, first.toString(), last.toString(), 'Variação', `${first}–${last}`, '% do período']
  return (general.length ? table(headers('Meio, ambiente e dinâmica'), distribution(general)) : '')
    + (strip('Motivação: ').length ? table(headers('Motivação provável'), distribution(strip('Motivação: '))) : '')
    + (strip('Antecedente: ').length ? table(headers('Antecedente da vítima (NEAC)'), distribution(strip('Antecedente: '))) : '')
    + (study.tags.length ? '<p class="note">Meio e ambiente vêm das colunas do NEAC ou de termos explícitos do relato. A motivação segue a decisão do analista, a leitura da IA local comprovada por trecho do relato ou termos explícitos; “Não identificada” indica falta de informação, não ausência de motivo. O antecedente é o registrado pelo NEAC. Uma vítima pode ter mais de um marcador.</p>' : '')
})()}
<h2>${study.city ? 7 : 8}. Recomendações para o planejamento</h2><ul>${recommendations(study).map(item => `<li>${esc(item)}</li>`).join('')}</ul>
<h2>${study.city ? 8 : 9}. Limitações</h2><ul>
<li>Contagem por vítima elegível da planilha NEAC; o total não deve ser somado ao MVI CAD.</li>
<li>Os últimos registros podem ainda não ter sido lançados no NEAC: o ano corrente pode subir após a próxima importação.</li>
<li>Com poucas dezenas de vítimas por ano, a variação natural é grande; as faixas prováveis (95%) devem acompanhar qualquer valor central.</li>
<li>Projeções supõem que as condições do período se mantenham. Mudanças de efetivo, operações ou dinâmica criminal alteram o resultado.</li>
<li>Dados agregados, sem identificação de vítimas, sujeitos à conferência das bases oficiais. Uso interno.</li>
</ul></main></body></html>`
}
