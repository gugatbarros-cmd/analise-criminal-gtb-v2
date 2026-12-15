import type { EsajExport, EsajListName, EsajProcess } from './api'
import { esajStateLabels, requestLabel } from './esaj'
import { escapeHtml } from './report-document'

export type Count = [string, number]
export type EsajReport = {
  total: number; consultados: number; pendentes: number; comPedido: number; incineracao: number; destruicao: number
  drogas: number; armas: number; folhas: number; naoEncontrados: number; restritos: number; foraTjal: number; falhas: number
  porSituacao: Count[]; porEstado: Count[]; porVara: Count[]; porAno: Count[]; pedidos: EsajProcess[]
}

export const listTitles: Record<EsajListName, string> = {
  principal: 'Processos com pedido de incineração ou destruição',
  tco: 'Situação dos processos de TCO da unidade',
  acompanhamento: 'Acompanhamento dos processos do 10º BPM (TCO, drogas e materiais apreendidos)',
}

function countBy(items: EsajProcess[], key: (item: EsajProcess) => string): Count[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    const label = key(item) || 'Não informado'
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
}

/** Números da lista depois da análise no eSAJ. */
export function esajReport(items: EsajProcess[]): EsajReport {
  const consulted = items.filter(item => item.estado === 'consultado')
  const pedidos = items.filter(item => item.pedido_destruicao)
  return {
    total: items.length,
    consultados: consulted.length,
    pendentes: items.filter(item => item.estado === 'pendente').length,
    comPedido: pedidos.length,
    incineracao: pedidos.filter(item => item.tipos.includes('incineracao')).length,
    destruicao: pedidos.filter(item => item.tipos.includes('destruicao')).length,
    drogas: pedidos.filter(item => item.materiais.includes('drogas')).length,
    armas: pedidos.filter(item => item.materiais.includes('armas')).length,
    folhas: pedidos.filter(item => (item.documentos || []).length > 0).length,
    naoEncontrados: items.filter(item => item.estado === 'nao_encontrado').length,
    restritos: items.filter(item => item.estado === 'restrito').length,
    foraTjal: items.filter(item => item.estado === 'fora_tjal').length,
    falhas: items.filter(item => item.estado === 'erro').length,
    porSituacao: countBy(consulted, item => item.situacao),
    porEstado: countBy(items, item => esajStateLabels[item.estado]),
    porVara: countBy(consulted, item => item.vara),
    porAno: countBy(items, item => item.numero.split('.')[1] || '').sort((a, b) => b[0].localeCompare(a[0])),
    pedidos,
  }
}

export function folhaLabel(item: Pick<EsajProcess, 'pedido_destruicao' | 'documentos'>): string {
  if (!item.pedido_destruicao) return ''
  const docs = item.documentos || []
  if (!docs.length) return 'Sem folha vinculada'
  return docs.map(doc => `${doc.data || 's/ data'}${doc.origem === 'captura' ? ' (captura da página)' : ''}`).join('; ')
}

export const resultColumns = ['Situação no eSAJ', 'Classe', 'Vara', 'Pedido de incineração/destruição', 'Data do pedido',
  'Movimentação do pedido', 'Folha salva', 'Última movimentação', 'Data da última movimentação', 'Consultado em']

export function resultValues(item?: EsajProcess): string[] {
  if (!item) return resultColumns.map(() => '')
  const hit = item.movimentos_destruicao[0]
  return [
    item.estado === 'consultado' ? item.situacao : esajStateLabels[item.estado],
    item.classe, item.vara,
    item.pedido_destruicao ? requestLabel(item) : item.estado === 'consultado' ? 'Não identificado' : '',
    hit?.data || '', hit?.descricao || '', folhaLabel(item),
    item.ultima_movimentacao?.descricao || '', item.ultima_movimentacao?.data || '',
    item.consultado_em ? new Date(item.consultado_em).toLocaleString('pt-BR') : '',
  ]
}

/** Linhas da planilha importada, na mesma ordem e com as mesmas colunas, mais o resultado do eSAJ. */
export function structuredRows(data: EsajExport, onlyRequests = false): string[][] {
  return data.linhas
    .filter(row => !onlyRequests || data.processos[row.numero]?.pedido_destruicao)
    .map(row => [...data.colunas.map(column => row.valores[column] ?? ''), ...resultValues(data.processos[row.numero])])
}

export type EsajDocumentOptions = { list: EsajListName; author: string; unit: string; onlyRequests: boolean; version: string }

const summaryRows = (report: EsajReport): [string, number][] => [
  ['Processos na lista', report.total], ['Consultados no eSAJ', report.consultados], ['Aguardando consulta', report.pendentes],
  ['Com pedido de incineração ou destruição', report.comPedido], ['Pedidos de incineração', report.incineracao],
  ['Pedidos de destruição', report.destruicao], ['Pedidos que citam drogas', report.drogas], ['Pedidos que citam armas', report.armas],
  ['Pedidos com folha salva', report.folhas], ['Não encontrados', report.naoEncontrados], ['Acesso restrito', report.restritos],
  ['Fora do TJAL', report.foraTjal], ['Falha na consulta', report.falhas],
]

/** Planilha Excel: lista com a estrutura importada, pedidos, resumo e memória. */
export function esajWorkbookSheets(data: EsajExport, options: EsajDocumentOptions): [string, unknown[][]][] {
  const report = esajReport(Object.values(data.processos))
  const header = [...data.colunas, ...resultColumns]
  const emitted = new Date().toLocaleString('pt-BR')
  const title = [[`POLÍCIA MILITAR DE ALAGOAS · ${options.unit}`], [listTitles[options.list]], [`Emissão: ${emitted} · Responsável: ${options.author || 'Não informado'}`], []]
  const sheets: [string, unknown[][]][] = [
    ['Lista com situação', [...title, header, ...structuredRows(data, options.onlyRequests)]],
    ['Com pedido', [...title, header, ...structuredRows(data, true)]],
    ['Resumo', [...title, ['Indicador', 'Total'], ...summaryRows(report), [], ['Situação do processo', 'Processos'], ...report.porSituacao,
      [], ['Vara', 'Processos'], ...report.porVara, [], ['Ano do processo', 'Processos'], ...report.porAno]],
    ['Memória', [['Campo', 'Valor'], ['Lista', options.list === 'tco' ? 'Processos de TCO' : 'Lista principal'], ['Arquivo importado', data.file_name || ''],
      ['Importado em', data.imported_at ? new Date(data.imported_at).toLocaleString('pt-BR') : ''], ['Importado por', data.imported_by || ''],
      ['Emissão', emitted], ['Responsável', options.author || 'Não informado'], ['Sistema', `GTB 2.0 v${options.version}`],
      ['Regra', 'Pedido identificado quando uma movimentação do eSAJ cita incineração ou destruição. A folha é o documento vinculado a essa movimentação.'],
      ['Dados', 'Consulta local; os processos não são enviados à sincronização online.']]],
  ]
  return sheets
}

const reportAsset = (name: string) =>
  new URL(`${import.meta.env.BASE_URL}assets/reports/${name}`, globalThis.location?.origin || 'http://127.0.0.1:8000').href
const htmlTable = (headers: string[], rows: unknown[][], wide = false) => rows.length
  ? `<table class="${wide ? 'wide' : ''}"><thead><tr>${headers.map(value => `<th>${escapeHtml(value)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : '<p class="empty">Sem registros.</p>'

/** Relatório para imprimir ou salvar em PDF, com cabeçalho institucional e a lista na estrutura importada. */
export function esajReportHtml(data: EsajExport, options: EsajDocumentOptions): string {
  const report = esajReport(Object.values(data.processos))
  const title = listTitles[options.list]
  const emitted = new Date().toLocaleString('pt-BR')
  const header = `<header class="letterhead"><img src="${reportAsset('logo-10bpm-3d-estatistica.png')}" alt="Brasão do 10º BPM"><div><strong>POLÍCIA MILITAR DE ALAGOAS</strong><span>${escapeHtml(options.unit)}</span><small>Análise Criminal · Palmeira dos Índios · AL</small></div><div class="doc-id"><span>Emissão</span><strong>${escapeHtml(emitted)}</strong></div></header>`
  const meta = `<table class="meta"><tbody>
    <tr><th>Lista</th><td>${options.list === 'tco' ? 'Processos de TCO' : 'Lista principal'}${options.onlyRequests ? ' · somente processos com pedido' : ''}</td><th>Arquivo</th><td>${escapeHtml(data.file_name || '—')}</td></tr>
    <tr><th>Importação</th><td>${escapeHtml(data.imported_at ? new Date(data.imported_at).toLocaleString('pt-BR') : '—')} · ${escapeHtml(data.imported_by || '')}</td><th>Responsável</th><td>${escapeHtml(options.author || 'Não informado')}</td></tr>
  </tbody></table>`
  const kpis = `<div class="kpis">${summaryRows(report).slice(0, 8).map(([label, value]) => `<article><span>${escapeHtml(label)}</span><strong>${value}</strong></article>`).join('')}</div>`
  const pedidos = htmlTable(['Processo', 'Situação', 'Vara', 'Pedido', 'Data', 'Movimentação do pedido', 'Folha'],
    report.pedidos.map(item => [item.numero, item.situacao, item.vara, requestLabel(item), item.movimentos_destruicao[0]?.data || '', item.movimentos_destruicao[0]?.descricao || '', folhaLabel(item)]))
  const columns = [...data.colunas, 'Situação no eSAJ', 'Pedido', 'Data do pedido', 'Folha salva']
  const full = data.linhas
    .filter(row => !options.onlyRequests || data.processos[row.numero]?.pedido_destruicao)
    .map(row => {
      const values = resultValues(data.processos[row.numero])
      return [...data.colunas.map(column => row.valores[column] ?? ''), values[0], values[3], values[4], values[6]]
    })
  const section = (number: number, heading: string, body: string, cls = '') => `<section class="report-page ${cls}"><h2><span>${number}</span>${escapeHtml(heading)}</h2>${body}</section>`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#edf2f8;color:#17324d;font:12px/1.5 Segoe UI,Arial,sans-serif}
.report-page,.cover{max-width:1100px;margin:16px auto;background:#fff;padding:28px 32px;box-shadow:0 4px 24px #1232}
.cover{border-top:8px solid #d5a83e}.letterhead{display:flex;align-items:center;gap:16px;border-bottom:2px solid #0b335e;padding-bottom:12px}
.letterhead img{width:70px;height:80px;object-fit:contain}.letterhead span,.letterhead small{display:block}.letterhead strong{font-size:15px;color:#0b335e}
.doc-id{margin-left:auto;text-align:right}.doc-id span{font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:#637789}
.eyebrow{text-transform:uppercase;letter-spacing:.15em;color:#ad7c16;font-size:11px;margin:18px 0 0}h1{font-size:26px;color:#0b335e;margin:4px 0 12px}
h2{font-size:17px;color:#0b335e;border-bottom:3px solid #d5a83e;padding-bottom:6px;display:flex;gap:10px;align-items:center}
h2 span{background:#0b335e;color:#fff;border-radius:50%;width:24px;height:24px;display:inline-grid;place-items:center;font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}.kpis article{border:1px solid #dbe4ee;border-radius:10px;padding:10px 12px;background:#f7faff}
.kpis span{display:block;font-size:10px;color:#425b73}.kpis strong{display:block;font-size:22px;color:#15467a}
table{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:10px;overflow-wrap:anywhere}th,td{padding:5px 6px;border:1px solid #d7e0eb;text-align:left;vertical-align:top}
th{background:#eaf0f8;color:#123d72}thead{display:table-header-group}tr{break-inside:avoid}table.meta th{width:12%}table.wide{font-size:9px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}.empty,.note{color:#637789;font-size:10px}
footer{max-width:1100px;margin:0 auto 20px;color:#637789;font-size:10px;text-align:center}
@media print{body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.report-page,.cover{margin:0;padding:0 0 8mm;max-width:none;box-shadow:none}.report-page{break-before:page}footer{position:fixed;bottom:0;left:0;right:0}}
</style></head><body>
<section class="cover">${header}<p class="eyebrow">Módulo eSAJ · Tribunal de Justiça de Alagoas</p><h1>${escapeHtml(title)}</h1>${meta}${kpis}
<p class="note">Pedido identificado quando uma movimentação do processo no eSAJ cita incineração ou destruição; a folha é o documento vinculado a essa movimentação, guardado no computador do GTB.</p></section>
${section(1, 'Situação dos processos', `<div class="two">${htmlTable(['Situação no eSAJ', 'Processos'], report.porSituacao)}${htmlTable(['Andamento da consulta', 'Processos'], report.porEstado)}</div><div class="two">${htmlTable(['Vara', 'Processos'], report.porVara.slice(0, 20))}${htmlTable(['Ano do processo', 'Processos'], report.porAno)}</div>`)}
${section(2, `Processos com pedido de incineração ou destruição (${report.comPedido})`, pedidos)}
${section(3, 'Lista na estrutura da planilha importada', htmlTable(columns, full, true))}
<footer>GTB 2.0 v${escapeHtml(options.version)} · ${escapeHtml(options.unit)} · documento de uso interno</footer>
</body></html>`
}
