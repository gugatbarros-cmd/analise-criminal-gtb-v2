import { describe, expect, it } from 'vitest'
import type { EsajProcess } from './api'
import { esajCsv, progressPercent, requestLabel } from './esaj'

const item = (values: Partial<EsajProcess>): EsajProcess => ({
  numero: '0000001-54.2024.8.02.0001', estado: 'consultado', situacao: 'Em andamento', classe: 'Ação Penal', assunto: '',
  foro: '', vara: '1ª Vara', ultima_movimentacao: null, pedido_destruicao: true, tipos: ['incineracao'], materiais: ['drogas'],
  movimentos_destruicao: [{ data: '10/05/2024', descricao: 'Autorizo a incineração "da droga"' }], consultado_em: null, erro: '',
  total_movimentos: 3, movimentos_termo: [], ...values,
})

describe('módulo eSAJ', () => {
  it('descreve o pedido encontrado', () => {
    expect(requestLabel(item({}))).toBe('Incineração · Drogas')
    expect(requestLabel(item({ tipos: ['destruicao', 'incineracao'], materiais: [] }))).toBe('Destruição e Incineração')
    expect(requestLabel(item({ tipos: [] }))).toBe('')
  })
  it('gera CSV com aspas escapadas e BOM', () => {
    const csv = esajCsv([item({})])
    expect(csv.startsWith('﻿"Processo";')).toBe(true)
    expect(csv).toContain('"Autorizo a incineração ""da droga"""')
    expect(csv.split('\r\n')).toHaveLength(2)
  })
  it('calcula o andamento da leitura', () => {
    expect(progressPercent(0, 0)).toBe(0)
    expect(progressPercent(1, 3)).toBe(33)
    expect(progressPercent(5, 3)).toBe(100)
  })
})
