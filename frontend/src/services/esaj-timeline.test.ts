import { describe, expect, it } from 'vitest'
import type { EsajMilestones, EsajSpans, EsajTracked } from './api'
import { daysLabel, median, processBar, timelineReportHtml, timelineRows, timelineSheets, timelineSummary, timelineValues } from './esaj-timeline'

const noMarks: EsajMilestones = { fato: '', entrada: '', audiencia: '', audiencia_designada: '', audiencia_designada_para: '', julgamento: '',
  julgamento_tipo: '', transito: '', destinacao: '', destinacao_tipo: '', arquivamento: '' }
const noSpans: EsajSpans = { fato_entrada: null, entrada_audiencia: null, audiencia_julgamento: null, julgamento_arquivamento: null,
  entrada_julgamento: null, entrada_destinacao: null, entrada_arquivamento: null, em_aberto: null, total: null }

const item = (numero: string, marcos: Partial<EsajMilestones>, prazos: Partial<EsajSpans>, estado: EsajTracked['estado'] = 'consultado'): EsajTracked => ({
  numero, estado, situacao: '', classe: 'Termo Circunstanciado', assunto: '', foro: '', vara: 'Juizado Sintético', ultima_movimentacao: null,
  pedido_destruicao: Boolean(marcos.destinacao), tipos: [], materiais: [], movimentos_destruicao: [], consultado_em: null, erro: '',
  total_movimentos: 3, movimentos_termo: [], origens: [], fontes: ['tco_cad'], materiais_origem: ['drogas'], novidades: [], novidades_em: null,
  status_real: { codigo: 'arquivado', rotulo: 'Arquivado', data: '', detalhe: '' }, data_referencia: marcos.fato || '', data_ultima_movimentacao: '',
  dias_sem_movimentacao: null, marcos: { ...noMarks, ...marcos }, prazos: { ...noSpans, ...prazos },
})

const closed = item('0000001-00.2025.8.02.0026',
  { fato: '2025-01-10', entrada: '2025-01-23', audiencia: '2025-03-15', julgamento: '2025-03-15', julgamento_tipo: 'Homologação de Transação Penal',
    destinacao: '2025-04-10', destinacao_tipo: 'Incineração', arquivamento: '2025-06-20' },
  { fato_entrada: 13, entrada_audiencia: 51, audiencia_julgamento: 0, julgamento_arquivamento: 97, entrada_julgamento: 51, entrada_destinacao: 77,
    entrada_arquivamento: 148, total: 148 })
const open = item('0000002-00.2025.8.02.0026', { fato: '2025-05-01', entrada: '2025-05-20', audiencia_designada_para: '2025-08-01' },
  { fato_entrada: 19, em_aberto: 90, total: 90 })
const pending = item('0000003-00.2025.8.02.0026', { fato: '2025-06-01' }, {}, 'pendente')

describe('prazos dos processos do eSAJ', () => {
  it('calcula mediana e rótulos de dias', () => {
    expect(median([])).toBeNull()
    expect(median([5, 1, 3])).toBe(3)
    expect(median([1, 2, 3, 10])).toBe(3)
    expect(daysLabel(null)).toBe('—')
    expect(daysLabel(1)).toBe('1 dia')
    expect(daysLabel(91)).toBe('91 dias (3,0 meses)')
  })

  it('resume as etapas só com os processos lidos', () => {
    const summary = timelineSummary([closed, open, pending])
    expect(summary).toMatchObject({ lidos: 2, pendentes: 1, comAudiencia: 1, julgados: 1, comDestinacao: 1, arquivados: 1, emCurso: 1 })
    expect(summary.sequence[0]).toMatchObject({ code: 'fato_entrada', n: 2, median: 16, mean: 16, min: 13, max: 19 })
    expect(summary.totals.find(stats => stats.code === 'entrada_destinacao')).toMatchObject({ n: 1, median: 77 })
    expect(summary.totals.find(stats => stats.code === 'em_aberto')).toMatchObject({ n: 1, median: 90 })
  })

  it('lista do peticionamento mais recente para o mais antigo, com as datas no formato brasileiro', () => {
    expect(timelineRows([closed, pending, open]).map(row => row.numero)).toEqual([open.numero, closed.numero])
    const values = timelineValues(closed)
    expect(values.slice(3, 10)).toEqual(['10/01/2025', '23/01/2025', '15/03/2025', '15/03/2025', 'Homologação de Transação Penal', '10/04/2025', 'Incineração'])
    expect(timelineValues(open)[5]).toBe('designada p/ 01/08/2025')
    expect(timelineValues(open)[18]).toBe('Em curso')
  })

  it('desenha a linha do tempo do processo com trecho em curso e marca da destinação', () => {
    const bar = processBar(closed, 200)
    expect(bar.match(/class="seg"/g)).toHaveLength(4)
    expect(bar).toContain('class="mark"')
    expect(processBar(open, 200, new Date('2025-08-18T12:00:00'))).toContain('seg open')
    expect(processBar(item('x', {}, {}), 200)).toBe('')
    // Julgado sem audiência realizada: o trecho vai do peticionamento direto ao julgamento.
    const noHearing = processBar(item('y', { fato: '2025-01-01', entrada: '2025-01-11', julgamento: '2025-03-01', transito: '2025-04-01' }, { total: 80 }), 100)
    expect(noHearing.match(/class="seg"/g)).toHaveLength(3)
    expect(noHearing).toContain('left:10%;width:max(49%,2px);background:#00b894')
  })

  it('gera o relatório e a planilha com o recorte, sem HTML injetado', () => {
    const options = { author: 'Analista <b>', unit: '10º BPM', version: '9.9.9', filterLabel: 'Todos os processos' }
    const html = timelineReportHtml([closed, open, pending], options)
    expect(html).toContain('Prazos dos processos: do fato à destinação do material')
    expect(html).toContain('Linha do tempo de cada processo (2)')
    expect(html).toContain('Analista &lt;b&gt;')
    expect(html).not.toContain('Analista <b>')
    const sheets = timelineSheets([closed, open, pending], options)
    expect(sheets.map(([name]) => name)).toEqual(['Linha do tempo', 'Prazos por etapa', 'Memória'])
    expect(sheets[0][1]).toHaveLength(4 + 1 + 2)
  })
})
