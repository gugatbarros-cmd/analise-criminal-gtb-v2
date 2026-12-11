import { describe, expect, it } from 'vitest'
import type { EsajExport, EsajProcess } from './api'
import { esajReport, esajReportHtml, esajWorkbookSheets, folhaLabel, resultColumns, structuredRows } from './esaj-report'

const item = (numero: string, values: Partial<EsajProcess> = {}): EsajProcess => ({
  numero, estado: 'consultado', situacao: 'Em andamento', classe: 'Ação Penal', assunto: '', foro: '', vara: '1ª Vara',
  ultima_movimentacao: { data: '02/02/2024', descricao: 'Conclusos' }, pedido_destruicao: false, tipos: [], materiais: [],
  movimentos_destruicao: [], documentos: [], consultado_em: null, erro: '', total_movimentos: 2, movimentos_termo: [], ...values,
})
const A = '0000001-54.2024.8.02.0001'
const B = '0000002-33.2023.8.02.0001'
const data: EsajExport = {
  file_name: 'lista.xlsx', imported_at: null, imported_by: 'operador', total: 2, consultados: 2, pendentes: 0, com_pedido: 1, situacoes: [],
  colunas: ['Ordem', 'Processo', 'Material'],
  linhas: [
    { valores: { Ordem: '1', Processo: A, Material: 'Maconha' }, numero: A },
    { valores: { Ordem: '2', Processo: 'sem número', Material: 'Arma' }, numero: '' },
    { valores: { Ordem: '3', Processo: B, Material: '' }, numero: B },
  ],
  processos: {
    [A]: item(A, { pedido_destruicao: true, tipos: ['incineracao'], materiais: ['drogas'],
      movimentos_destruicao: [{ data: '10/05/2024', descricao: 'Autorizo a incineração' }],
      documentos: [{ id: '1', data: '10/05/2024', descricao: 'Decisão', origem: 'pdf', tamanho: 10 }] }),
    [B]: item(B, { situacao: 'Arquivado' }),
  },
}

describe('relatórios do eSAJ', () => {
  it('conta situação, pedidos, folhas e anos', () => {
    const report = esajReport(Object.values(data.processos))
    expect(report.comPedido).toBe(1)
    expect(report.folhas).toBe(1)
    expect(report.porSituacao).toEqual([['Arquivado', 1], ['Em andamento', 1]])
    expect(report.porAno).toEqual([['2024', 1], ['2023', 1]])
  })
  it('mantém as colunas e a ordem da planilha importada', () => {
    const rows = structuredRows(data)
    expect(rows).toHaveLength(3)
    expect(rows[0].slice(0, 3)).toEqual(['1', A, 'Maconha'])
    expect(rows[0][3]).toBe('Em andamento')
    expect(rows[0][6]).toBe('Incineração · Drogas')
    expect(rows[1].slice(3).every(value => value === '')).toBe(true)
    expect(rows[0]).toHaveLength(3 + resultColumns.length)
    expect(structuredRows(data, true)).toHaveLength(1)
  })
  it('descreve a folha salva', () => {
    expect(folhaLabel(data.processos[A])).toBe('10/05/2024')
    expect(folhaLabel({ pedido_destruicao: true, documentos: [] })).toBe('Sem folha vinculada')
    expect(folhaLabel({ pedido_destruicao: false, documentos: [] })).toBe('')
  })
  it('gera planilha e relatório com cabeçalho institucional', () => {
    const options = { list: 'principal' as const, author: 'Sgt. Sintético', unit: '10º BPM', onlyRequests: false, version: '0.0.0' }
    const sheets = esajWorkbookSheets(data, options)
    expect(sheets.map(sheet => sheet[0])).toEqual(['Lista com situação', 'Com pedido', 'Resumo', 'Memória'])
    expect(sheets[0][1][0]).toEqual(['POLÍCIA MILITAR DE ALAGOAS · 10º BPM'])
    expect(sheets[0][1][4]).toEqual(['Ordem', 'Processo', 'Material', ...resultColumns])
    const html = esajReportHtml(data, options)
    expect(html).toContain('POLÍCIA MILITAR DE ALAGOAS')
    expect(html).toContain('Sgt. Sintético')
    expect(html).toContain('<th>Material</th>')
    expect(html).not.toContain('<script')
  })
})
