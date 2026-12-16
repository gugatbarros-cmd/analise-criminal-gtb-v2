import type { EsajMilestones, EsajSpans, EsajTracked } from './api'
import { brDate, materialLabels, sourceLabels } from './esaj-tracking'
import { escapeHtml } from './report-document'

/**
 * Relatório de prazos do eSAJ: data do fato, do peticionamento (entrada no Judiciário), da audiência,
 * do julgamento, da destinação do material e do arquivamento, com a linha do tempo de cada processo.
 */

type SpanCode = keyof EsajSpans
export type StageStats = { code: SpanCode; label: string; n: number; median: number | null; mean: number | null; min: number | null; max: number | null }
export type TimelineOptions = { author: string; unit: string; version: string; filterLabel: string; demo?: boolean }
const DEMO_MARK = 'DEMONSTRAÇÃO · DADOS FICTÍCIOS · NENHUM PROCESSO É REAL'

/** Etapas em sequência, na ordem da linha do tempo, cada uma com a sua cor (paleta categórica validada). */
export const sequenceStages: { code: SpanCode; label: string; short: string; color: string; from: keyof EsajMilestones; to: keyof EsajMilestones }[] = [
  { code: 'fato_entrada', label: 'Do fato ao peticionamento', short: 'Fato → peticionado', color: '#257de0', from: 'fato', to: 'entrada' },
  { code: 'entrada_audiencia', label: 'Do peticionamento à audiência', short: 'Peticionado → audiência', color: '#f47230', from: 'entrada', to: 'audiencia' },
  { code: 'audiencia_julgamento', label: 'Da audiência ao julgamento', short: 'Audiência → julgado', color: '#00b894', from: 'audiencia', to: 'julgamento' },
  { code: 'julgamento_arquivamento', label: 'Do julgamento ao arquivamento', short: 'Julgado → arquivado', color: '#f2a600', from: 'julgamento', to: 'arquivamento' },
]
/** Tempos acumulados, contados a partir do peticionamento. */
export const totalStages: { code: SpanCode; label: string }[] = [
  { code: 'entrada_julgamento', label: 'Do peticionamento ao julgamento' },
  { code: 'entrada_destinacao', label: 'Do peticionamento à destinação do material' },
  { code: 'entrada_arquivamento', label: 'Do peticionamento ao arquivamento (processo concluído)' },
  { code: 'em_aberto', label: 'Processos ainda em curso: tempo desde o peticionamento' },
]

const read = (items: EsajTracked[]) => items.filter(item => item.estado === 'consultado' && item.marcos)

export function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

export function stageStats(items: EsajTracked[], code: SpanCode, label: string): StageStats {
  const values = read(items).map(item => item.prazos[code]).filter((value): value is number => value !== null && value !== undefined)
  return {
    code, label, n: values.length, median: median(values),
    mean: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
    min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null,
  }
}

export const daysLabel = (days: number | null | undefined) => days === null || days === undefined ? '—'
  : days < 60 ? `${days} ${days === 1 ? 'dia' : 'dias'}` : `${days} dias (${(days / 30.4).toFixed(1).replace('.', ',')} meses)`

export type TimelineSummary = {
  lidos: number; pendentes: number; comAudiencia: number; julgados: number; comDestinacao: number; arquivados: number; emCurso: number
  sequence: StageStats[]; totals: StageStats[]
}

export function timelineSummary(items: EsajTracked[]): TimelineSummary {
  const done = read(items)
  return {
    lidos: done.length, pendentes: items.length - done.length,
    comAudiencia: done.filter(item => item.marcos.audiencia).length,
    julgados: done.filter(item => item.marcos.julgamento).length,
    comDestinacao: done.filter(item => item.marcos.destinacao).length,
    arquivados: done.filter(item => item.marcos.arquivamento || item.marcos.transito).length,
    emCurso: done.filter(item => item.prazos.em_aberto !== null).length,
    sequence: sequenceStages.map(stage => stageStats(items, stage.code, stage.label)),
    totals: totalStages.map(stage => stageStats(items, stage.code, stage.label)),
  }
}

/** Processos lidos, do peticionamento mais recente para o mais antigo. */
export function timelineRows(items: EsajTracked[]): EsajTracked[] {
  return read(items).sort((a, b) => (b.marcos.entrada || '').localeCompare(a.marcos.entrada || '') || a.numero.localeCompare(b.numero))
}

const originLabel = (item: EsajTracked) => [...new Set(item.fontes.map(source => sourceLabels[source] || source))].join(', ')
const materialLabel = (item: EsajTracked) => item.materiais_origem.filter(name => name !== 'outros').map(name => materialLabels[name] || name).join(', ')
const hearingLabel = (marks: EsajMilestones) => marks.audiencia ? brDate(marks.audiencia)
  : marks.audiencia_designada_para ? `designada p/ ${brDate(marks.audiencia_designada_para)}` : ''

export const timelineColumns = ['Processo', 'Origem', 'Material', 'Data do fato', 'Data do peticionamento', 'Data da audiência',
  'Data do julgamento', 'Decisão', 'Data da destinação do material', 'Destinação', 'Trânsito em julgado', 'Data do arquivamento',
  'Dias: fato → peticionado', 'Dias: peticionado → audiência', 'Dias: audiência → julgado', 'Dias: peticionado → julgado',
  'Dias: peticionado → destinação', 'Dias: peticionado → arquivado', 'Situação', 'Tempo total (dias)', 'Status real']

export function timelineValues(item: EsajTracked): (string | number)[] {
  const marks = item.marcos
  const spans = item.prazos
  const value = (days: number | null) => days ?? ''
  return [item.numero, originLabel(item), materialLabel(item), brDate(marks.fato), brDate(marks.entrada), hearingLabel(marks),
    brDate(marks.julgamento), marks.julgamento_tipo, brDate(marks.destinacao), marks.destinacao_tipo, brDate(marks.transito),
    brDate(marks.arquivamento), value(spans.fato_entrada), value(spans.entrada_audiencia), value(spans.audiencia_julgamento),
    value(spans.entrada_julgamento), value(spans.entrada_destinacao), value(spans.entrada_arquivamento),
    spans.em_aberto !== null ? 'Em curso' : 'Concluído', value(spans.total), item.status_real.rotulo]
}

const statsRow = (stats: StageStats) => [stats.label, stats.n, stats.median ?? '', stats.mean ?? '', stats.min ?? '', stats.max ?? '']
const statsHeader = ['Etapa', 'Processos com as duas datas', 'Mediana (dias)', 'Média (dias)', 'Menor (dias)', 'Maior (dias)']

/** Planilha Excel: linha do tempo de cada processo, prazos por etapa e memória do cálculo. */
export function timelineSheets(items: EsajTracked[], options: TimelineOptions): [string, unknown[][]][] {
  const summary = timelineSummary(items)
  const emitted = new Date().toLocaleString('pt-BR')
  const title = [...(options.demo ? [[DEMO_MARK]] : []), [`POLÍCIA MILITAR DE ALAGOAS · ${options.unit}`], ['Prazos dos processos do eSAJ: do fato à destinação do material'],
    [`Emissão: ${emitted} · Responsável: ${options.author || 'Não informado'} · Recorte: ${options.filterLabel}`], []]
  return [
    ['Linha do tempo', [...title, timelineColumns, ...timelineRows(items).map(timelineValues)]],
    ['Prazos por etapa', [...title, statsHeader, ...summary.sequence.map(statsRow), [], statsHeader, ...summary.totals.map(statsRow)]],
    ['Memória', [['Campo', 'Valor'], ['Emissão', emitted], ['Responsável', options.author || 'Não informado'], ['Recorte', options.filterLabel],
      ['Sistema', `GTB 2.0 v${options.version}`], ...methodNotes.map(([name, text]) => [name, text])]],
  ]
}

export const methodNotes: [string, string][] = [
  ['Data do fato', 'Data da ocorrência no CAD ou na planilha de materiais apreendidos.'],
  ['Peticionamento', 'Entrada do TCO no Judiciário: movimentação “Distribuído” (ou recebimento dos autos); sem ela, a primeira movimentação do processo.'],
  ['Audiência', 'Primeira “Audiência Realizada”. Transação homologada na abertura da audiência conta como audiência no mesmo dia. Sem audiência realizada, mostra a data para a qual foi designada.'],
  ['Julgamento', 'Primeira decisão que encerra o mérito: homologação de transação penal, julgado procedente ou improcedente, extinção do processo ou da punibilidade, composição civil, suspensão condicional ou sentença.'],
  ['Destinação do material', 'Primeira movimentação que cita incineração ou destruição do material apreendido.'],
  ['Arquivamento', '“Arquivado Definitivamente” ou “Baixa Definitiva”. Processo sem arquivamento nem trânsito em julgado conta como em curso até hoje.'],
  ['Prazos', 'Dias corridos entre as datas. Etapas fora de ordem (decisão antes da audiência) ficam fora da conta. A mediana é o tempo do processo do meio: metade leva menos, metade leva mais.'],
  ['Dados', 'Lidos do eSAJ neste computador; os processos não são enviados à sincronização online.'],
]

const reportAsset = (name: string) =>
  new URL(`${import.meta.env.BASE_URL}assets/reports/${name}`, globalThis.location?.origin || 'http://127.0.0.1:8000').href

/** Barra empilhada com a mediana de cada etapa em sequência, rotulada (dias) dentro ou abaixo de cada trecho. */
export function medianStrip(stats: StageStats[]): string {
  const parts = sequenceStages.map((stage, index) => ({ ...stage, days: stats[index]?.median ?? 0, n: stats[index]?.n ?? 0 }))
  const total = parts.reduce((sum, part) => sum + part.days, 0)
  if (!total) return '<p class="empty">Ainda sem processos lidos com as datas das etapas.</p>'
  const bar = parts.filter(part => part.days > 0).map(part => `<span class="seg" style="flex:${part.days};background:${part.color}" title="${escapeHtml(`${part.label}: mediana de ${part.days} dias (${part.n} processos)`)}"></span>`).join('')
  const legend = parts.map(part => `<li><i style="background:${part.color}"></i><span>${escapeHtml(part.label)}</span><b>${escapeHtml(daysLabel(part.days))}</b><small>${part.n} processos</small></li>`).join('')
  return `<div class="strip" role="img" aria-label="Linha do tempo mediana: ${escapeHtml(parts.map(part => `${part.label} ${part.days} dias`).join('; '))}">${bar}</div>
<div class="strip-scale"><span>Fato</span><span>${escapeHtml(`≈ ${total} dias do fato ao arquivamento (soma das medianas)`)}</span></div><ul class="strip-legend">${legend}</ul>`
}

/** Linha do tempo de um processo: trechos de cada etapa em escala comum, trecho em curso e marca da destinação. */
export function processBar(item: EsajTracked, scaleDays: number, today = new Date()): string {
  const marks = item.marcos
  const start = marks.fato || marks.entrada
  if (!start || !scaleDays) return ''
  const day = (iso: string) => (Date.parse(iso) - Date.parse(start)) / 86400000
  const pct = (days: number) => Math.max(0, Math.min(100, (days / scaleDays) * 100))
  const pieces: string[] = []
  // Liga cada etapa alcançada à anterior que existe (sem audiência: do peticionamento direto ao julgamento),
  // na cor da etapa de chegada.
  let last = 0
  let previous = marks.fato ? 'fato' : 'entrada'
  for (const stage of sequenceStages) {
    const reached = stage.to === 'arquivamento' ? marks.arquivamento || marks.transito : marks[stage.to]
    if (!reached) continue
    const a = day(marks[previous as keyof EsajMilestones])
    const b = day(reached)
    if (b < a) continue
    pieces.push(`<span class="seg" style="left:${pct(a)}%;width:max(${pct(b) - pct(a)}%,2px);background:${stage.color}"></span>`)
    last = Math.max(last, b)
    previous = stage.to === 'arquivamento' && !marks.arquivamento ? 'transito' : stage.to
  }
  if (item.prazos.em_aberto !== null) {
    const now = (today.getTime() - Date.parse(start)) / 86400000
    pieces.push(`<span class="seg open" style="left:${pct(last)}%;width:${Math.max(0, pct(now) - pct(last))}%"></span>`)
  }
  if (marks.destinacao) pieces.push(`<span class="mark" style="left:${pct(day(marks.destinacao))}%" title="Destinação do material"></span>`)
  return `<div class="pbar">${pieces.join('')}</div>`
}

/** Relatório para imprimir ou salvar em PDF. */
export function timelineReportHtml(items: EsajTracked[], options: TimelineOptions): string {
  const summary = timelineSummary(items)
  const rows = timelineRows(items)
  const emitted = new Date().toLocaleString('pt-BR')
  // Escala comum das barras: o processo mais longo, limitado a 3 anos para não achatar os demais.
  const longest = Math.max(0, ...rows.map(item => {
    const start = item.marcos.fato || item.marcos.entrada
    const end = item.marcos.arquivamento || item.marcos.transito
    return start ? ((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 86400000 : 0
  }))
  const scale = Math.min(Math.max(longest, 30), 1095)
  const header = `<header class="letterhead"><img src="${reportAsset('logo-10bpm-3d-estatistica.png')}" alt="Brasão do 10º BPM"><div><strong>POLÍCIA MILITAR DE ALAGOAS</strong><span>${escapeHtml(options.unit)}</span><small>Análise Criminal · Palmeira dos Índios · AL</small></div><div class="doc-id"><span>Emissão</span><strong>${escapeHtml(emitted)}</strong></div></header>`
  const pick = (code: SpanCode) => summary.totals.find(stats => stats.code === code)
  const kpi = (label: string, value: string, note = '') => `<article><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ''}</article>`
  const kpis = `<div class="kpis">
    ${kpi('Processos lidos no eSAJ', String(summary.lidos), summary.pendentes ? `${summary.pendentes} aguardando leitura` : '')}
    ${kpi('Peticionado → julgado', daysLabel(pick('entrada_julgamento')?.median), `mediana · ${summary.julgados} julgados`)}
    ${kpi('Peticionado → destinação', daysLabel(pick('entrada_destinacao')?.median), `mediana · ${summary.comDestinacao} com destinação`)}
    ${kpi('Peticionado → arquivado', daysLabel(pick('entrada_arquivamento')?.median), `mediana · ${summary.arquivados} concluídos`)}
    ${kpi('Em curso há', daysLabel(pick('em_aberto')?.median), `mediana · ${summary.emCurso} processos em curso`)}
    ${kpi('Do fato ao peticionamento', daysLabel(summary.sequence[0].median), 'mediana')}
  </div>`
  const statsTable = (stats: StageStats[]) => `<table><thead><tr>${statsHeader.map(value => `<th>${escapeHtml(value)}</th>`).join('')}</tr></thead><tbody>${stats.map(row => `<tr>${statsRow(row).map((value, index) => `<td${index ? ' class="num"' : ''}>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  const meta = `<table class="meta"><tbody><tr><th>Recorte</th><td>${escapeHtml(options.filterLabel)}</td><th>Responsável</th><td>${escapeHtml(options.author || 'Não informado')}</td></tr></tbody></table>`
  const legend = `<ul class="strip-legend inline">${sequenceStages.map(stage => `<li><i style="background:${stage.color}"></i><span>${escapeHtml(stage.short)}</span></li>`).join('')}<li><i class="open"></i><span>Em curso até hoje</span></li><li><i class="markkey"></i><span>Destinação do material</span></li></ul>`
  const processTable = rows.length ? `<table class="wide timeline"><thead><tr><th>Processo</th><th>Origem · material</th><th>Fato</th><th>Peticionado</th><th>Audiência</th><th>Julgado</th><th>Destinação do material</th><th>Arquivado</th><th>Tempo total</th><th class="barcol">Linha do tempo (escala: ${Math.round(scale)} dias)</th></tr></thead><tbody>${rows.map(item => {
    const marks = item.marcos
    const total = item.prazos.total
    return `<tr><td class="proc"><strong>${escapeHtml(item.numero)}</strong><small>${escapeHtml(item.status_real.rotulo)}</small></td>
<td>${escapeHtml(originLabel(item))}${materialLabel(item) ? `<small>${escapeHtml(materialLabel(item))}</small>` : ''}</td>
<td class="d">${escapeHtml(brDate(marks.fato))}</td><td class="d">${escapeHtml(brDate(marks.entrada))}</td><td class="d">${escapeHtml(hearingLabel(marks))}</td>
<td class="d">${escapeHtml(brDate(marks.julgamento))}${marks.julgamento_tipo ? `<small>${escapeHtml(marks.julgamento_tipo.slice(0, 48))}</small>` : ''}</td>
<td class="d">${escapeHtml(brDate(marks.destinacao))}${marks.destinacao_tipo ? `<small>${escapeHtml(marks.destinacao_tipo)}</small>` : ''}</td>
<td class="d">${escapeHtml(brDate(marks.arquivamento || marks.transito))}${!marks.arquivamento && marks.transito ? '<small>trânsito em julgado</small>' : ''}</td>
<td class="num">${total === null ? '—' : `${total} dias`}${item.prazos.em_aberto !== null ? '<small>em curso</small>' : ''}</td>
<td class="barcol">${processBar(item, scale)}</td></tr>`
  }).join('')}</tbody></table>` : '<p class="empty">Nenhum processo lido no eSAJ neste recorte.</p>'
  const section = (number: number, heading: string, body: string) => `<section class="report-page"><h2><span>${number}</span>${escapeHtml(heading)}</h2>${body}</section>`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Prazos dos processos do eSAJ</title><style>
@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#edf2f8;color:#17324d;font:12px/1.5 Segoe UI,Arial,sans-serif}
.report-page,.cover{max-width:1100px;margin:16px auto;background:#fff;padding:28px 32px;box-shadow:0 4px 24px #1232}
.cover{border-top:8px solid #d5a83e}.letterhead{display:flex;align-items:center;gap:16px;border-bottom:2px solid #0b335e;padding-bottom:12px}
.letterhead img{width:70px;height:80px;object-fit:contain}.letterhead span,.letterhead small{display:block}.letterhead strong{font-size:15px;color:#0b335e}
.doc-id{margin-left:auto;text-align:right}.doc-id span{font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:#637789}
.eyebrow{text-transform:uppercase;letter-spacing:.15em;color:#ad7c16;font-size:11px;margin:18px 0 0}h1{font-size:26px;color:#0b335e;margin:4px 0 12px}
h2{font-size:17px;color:#0b335e;border-bottom:3px solid #d5a83e;padding-bottom:6px;display:flex;gap:10px;align-items:center}
h2 span{background:#0b335e;color:#fff;border-radius:50%;width:24px;height:24px;display:inline-grid;place-items:center;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0}.kpis article{border:1px solid #dbe4ee;border-radius:10px;padding:10px 12px;background:#f7faff}
.kpis span{display:block;font-size:10px;color:#425b73}.kpis strong{display:block;font-size:19px;color:#15467a}.kpis small{display:block;font-size:10px;color:#637789}
.strip{display:flex;gap:2px;height:26px;margin:14px 0 4px}.strip .seg{border-radius:4px;min-width:4px}
.strip-scale{display:flex;justify-content:space-between;font-size:10px;color:#637789}
.strip-legend{list-style:none;padding:0;margin:12px 0;display:grid;grid-template-columns:repeat(2,1fr);gap:6px 18px}
.strip-legend li{display:flex;align-items:center;gap:8px}.strip-legend i{width:12px;height:12px;border-radius:3px;flex:none}
.strip-legend b{margin-left:auto;color:#17324d}.strip-legend small{color:#637789;width:90px;text-align:right}
.strip-legend.inline{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:10px}.strip-legend i.open{background:repeating-linear-gradient(45deg,#c9d3de 0 3px,#eef2f6 3px 6px)}
.strip-legend i.markkey{width:3px;height:14px;border-radius:1px;background:#17324d}
table{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:10px;overflow-wrap:anywhere}th,td{padding:5px 6px;border:1px solid #d7e0eb;text-align:left;vertical-align:top}
th{background:#eaf0f8;color:#123d72}thead{display:table-header-group}tr{break-inside:avoid}td.num{text-align:right;white-space:nowrap}
table.meta th{width:12%}table.wide{font-size:9px}td small{display:block;color:#637789;font-size:8.5px}
table.timeline td{vertical-align:middle}table.timeline td.d,table.timeline td.proc strong{white-space:nowrap}table.timeline td.d small{white-space:normal}th.barcol{width:20%}td.barcol{padding:4px 8px}
.pbar{position:relative;height:12px;background:#f3f6fa;border-radius:4px}.pbar .seg{position:absolute;top:2px;height:8px;border-radius:3px}
.pbar .seg.open{background:repeating-linear-gradient(45deg,#c9d3de 0 3px,#eef2f6 3px 6px)}.pbar .mark{position:absolute;top:-1px;width:3px;height:14px;margin-left:-1px;border-radius:1px;background:#17324d;box-shadow:0 0 0 1px #fff}
.demo-mark{margin:0 0 14px;padding:6px 10px;border:2px dashed #b7791f;color:#7a4d00;background:#fff8e6;font-weight:700;letter-spacing:.06em;text-align:center}
.empty,.note{color:#637789;font-size:10px}.notes{columns:2;column-gap:24px;font-size:10px}.notes p{margin:0 0 8px;break-inside:avoid}
footer{max-width:1100px;margin:0 auto 20px;color:#637789;font-size:10px;text-align:center}
@media print{body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.report-page,.cover{margin:0;padding:0 0 8mm;max-width:none;box-shadow:none}.report-page{break-before:page}footer{position:fixed;bottom:0;left:0;right:0}}
</style></head><body>
<section class="cover">${options.demo ? `<p class="demo-mark">${DEMO_MARK}</p>` : ''}${header}<p class="eyebrow">Módulo eSAJ · Tribunal de Justiça de Alagoas</p><h1>Prazos dos processos: do fato à destinação do material</h1>${meta}${kpis}
<h3>Linha do tempo mediana de um processo</h3>${medianStrip(summary.sequence)}
<p class="note">Cada trecho é a mediana da etapa entre os processos que já têm as duas datas; por isso o total é uma aproximação, não a soma de um processo real.</p></section>
${section(1, 'Tempo de cada etapa', `<h3>Etapas em sequência</h3>${statsTable(summary.sequence)}<h3>Tempos acumulados desde o peticionamento</h3>${statsTable(summary.totals)}`)}
${section(2, `Linha do tempo de cada processo (${rows.length})`, `${legend}${processTable}`)}
${section(3, 'Como as datas foram identificadas', `<div class="notes">${methodNotes.map(([name, text]) => `<p><strong>${escapeHtml(name)}.</strong> ${escapeHtml(text)}</p>`).join('')}</div>`)}
<footer>${options.demo ? `${DEMO_MARK} · ` : ''}GTB 2.0 v${escapeHtml(options.version)} · ${escapeHtml(options.unit)} · documento de uso interno</footer>
</body></html>`
}
