import { describe, expect, it } from 'vitest'
import { ESAJ_DEMO_URL, type EsajMilestones, type EsajSpans, type EsajTracked, type EsajTracking } from '../services/api'
import { invitation } from '../components/EsajDemoAccounts'
import { demoTracking, esajDemoFetch, refreshDays, type EsajDemoData } from './demo-data'

const marks: EsajMilestones = { fato: '2026-01-02', entrada: '2026-01-10', audiencia: '', audiencia_designada: '', audiencia_designada_para: '',
  julgamento: '', julgamento_tipo: '', transito: '', destinacao: '', destinacao_tipo: '', arquivamento: '' }
const spans: EsajSpans = { fato_entrada: 8, entrada_audiencia: null, audiencia_julgamento: null, julgamento_arquivamento: null,
  entrada_julgamento: null, entrada_destinacao: null, entrada_arquivamento: null, em_aberto: 10, total: 10 }
const item = (numero: string, values: Partial<EsajTracked>): EsajTracked => ({
  numero, estado: 'consultado', situacao: '', classe: 'Termo Circunstanciado', assunto: '', foro: '', vara: 'Juizado Fictício',
  ultima_movimentacao: null, pedido_destruicao: false, tipos: [], materiais: [], movimentos_destruicao: [], consultado_em: null, erro: '',
  total_movimentos: 1, movimentos_termo: [], origens: [{ fonte: 'tco_cad', ocorrencia: 'DEMO-0001/2026', data: '2026-01-02', cidade: 'Igaci', descricao: 'AMEAÇA', materiais: [], situacao_material: '' }],
  fontes: ['tco_cad'], materiais_origem: [], novidades: [], novidades_em: null,
  status_real: { codigo: 'concluso', rotulo: 'Concluso ao juiz', data: '', detalhe: '' }, data_referencia: '2026-01-02',
  data_ultima_movimentacao: '2026-02-01', dias_sem_movimentacao: 0, marcos: marks, prazos: spans, ...values,
})
const A = item('0900001-00.2026.8.02.9999', {})
const B = item('0900002-00.2026.8.02.9999', { fontes: ['tco_cad', 'materiais'], materiais_origem: ['drogas'], pedido_destruicao: true,
  data_referencia: '2026-03-01', data_ultima_movimentacao: '2026-01-15', status_real: { codigo: 'arquivado', rotulo: 'Arquivado', data: '', detalhe: '' },
  prazos: { ...spans, em_aberto: null, total: 90 } })
const data: EsajDemoData = {
  aviso: 'fictício', referencia: '2026-12-01', acompanhamento: { items: [A, B] } as unknown as EsajTracking,
  detalhes: { [A.numero]: { movimentos: [{ data: '01/02/2026', descricao: 'Concluso para Despacho' }], historico: [] }, [B.numero]: { movimentos: [], historico: [] } },
}
const today = new Date('2026-12-16T12:00:00Z')

describe('dados da demonstração', () => {
  it('recalcula pela data de hoje os dias em curso e sem movimentação', () => {
    const open = refreshDays(A, today)
    expect(open.prazos.em_aberto).toBe(340)
    expect(open.prazos.total).toBe(340)
    expect(open.dias_sem_movimentacao).toBe(318)
    expect(refreshDays(B, today).prazos.total).toBe(90)
  })

  it('aplica os filtros, a busca e a ordem do acompanhamento', () => {
    const query = (values: Record<string, string>) => demoTracking(data, new URLSearchParams(values), today).items.map(row => row.numero)
    expect(query({})).toEqual([A.numero, B.numero])
    expect(query({ order: 'fato' })).toEqual([B.numero, A.numero])
    expect(query({ filter: 'com_pedido' })).toEqual([B.numero])
    expect(query({ filter: 'encerrados' })).toEqual([B.numero])
    expect(query({ filter: 'parados' })).toEqual([A.numero])
    expect(query({ material: 'drogas' })).toEqual([B.numero])
    expect(query({ term: 'despacho' })).toEqual([A.numero])
  })

  it('responde só às consultas do eSAJ e recusa alterações', async () => {
    const handler = esajDemoFetch(data, () => today)
    expect((await (await handler('http://127.0.0.1:8000/esaj/tracking?filter=todos')).json()).items).toHaveLength(2)
    const detail = await (await handler(`http://127.0.0.1:8000/esaj/processes/${encodeURIComponent(A.numero)}?list=acompanhamento`)).json()
    expect(detail.movimentos).toHaveLength(1)
    expect((await handler('http://127.0.0.1:8000/esaj/tracking/sync', { method: 'POST' })).status).toBe(403)
    expect((await handler('http://127.0.0.1:8000/indicators/summary')).status).toBe(404)
  })
})

describe('link da demonstração', () => {
  it('monta a mensagem com o link, sem login nem senha', () => {
    const text = invitation()
    expect(text).toContain(ESAJ_DEMO_URL)
    expect(text).toContain('não precisa de login')
    expect(text).toContain('dados são fictícios')
    expect(text).not.toMatch(/senha/i)
  })
})
