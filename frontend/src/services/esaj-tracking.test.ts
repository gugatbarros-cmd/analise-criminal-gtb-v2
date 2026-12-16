import { describe, expect, it } from 'vitest'
import type { EsajTracked } from './api'
import { idleLabel, originText, statusTone, trackingCsv } from './esaj-tracking'

const item = (values: Partial<EsajTracked>): EsajTracked => ({
  numero: '0000101-00.2025.8.02.0026', estado: 'consultado', situacao: 'Em andamento', classe: 'Termo Circunstanciado', assunto: '',
  foro: '', vara: 'Juizado Sintético', ultima_movimentacao: { data: '05/09/2025', descricao: 'Audiência Designada' }, pedido_destruicao: false,
  tipos: [], materiais: [], movimentos_destruicao: [], consultado_em: null, erro: '', total_movimentos: 1, movimentos_termo: [],
  origens: [{ fonte: 'tco_cad', ocorrencia: '000000001/01/2025', data: '2025-03-01', cidade: 'Cidade', descricao: 'USUÁRIO DE ENTORPECENTE', materiais: ['drogas'], situacao_material: '' }],
  fontes: ['tco_cad'], materiais_origem: ['drogas'], novidades: [], novidades_em: null,
  status_real: { codigo: 'audiencia', rotulo: 'Audiência', data: '2025-09-05', detalhe: 'Audiência "Designada"' },
  data_referencia: '2025-03-01', data_ultima_movimentacao: '2025-09-05', dias_sem_movimentacao: 26,
  marcos: { fato: '2025-03-01', entrada: '', audiencia: '', audiencia_designada: '', audiencia_designada_para: '', julgamento: '', julgamento_tipo: '',
    transito: '', destinacao: '', destinacao_tipo: '', arquivamento: '' },
  prazos: { fato_entrada: null, entrada_audiencia: null, audiencia_julgamento: null, julgamento_arquivamento: null, entrada_julgamento: null,
    entrada_destinacao: null, entrada_arquivamento: null, em_aberto: null, total: null }, ...values,
})

describe('acompanhamento eSAJ', () => {
  it('classifica a cor do status real', () => {
    expect(statusTone('arquivado')).toBe('closed')
    expect(statusTone('audiencia')).toBe('decisive')
    expect(statusTone('pendente')).toBe('muted')
    expect(statusTone('concluso')).toBe('active')
  })
  it('descreve a origem e o tempo parado', () => {
    expect(originText(item({}).origens[0])).toBe('TCO do CAD · ocorrência 000000001/01/2025 · 01/03/2025')
    expect(idleLabel(null)).toBe('')
    expect(idleLabel(26)).toBe('há 26 dias')
    expect(idleLabel(400)).toBe('há 13 meses')
    expect(idleLabel(800)).toBe('há 2 anos')
  })
  it('exporta CSV com BOM e aspas escapadas', () => {
    const csv = trackingCsv([item({})])
    expect(csv.startsWith('﻿"Processo";')).toBe(true)
    expect(csv).toContain('"Audiência ""Designada"""')
    expect(csv).toContain('"Drogas"')
    expect(csv.split('\r\n')).toHaveLength(2)
  })
})
