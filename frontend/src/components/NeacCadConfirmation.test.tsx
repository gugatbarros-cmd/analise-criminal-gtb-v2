import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NeacCadConfirmation, NeacCadItem } from '../services/api'
import { Body } from './NeacCadConfirmation'

const neac = (victim: string, date: string) => ({ natural_key: victim, victim, event_date: date, municipality: 'Igaci', instrument: 'Arma de fogo' })
const items: NeacCadItem[] = [
  { status: 'confirmado', label: '', neac: neac('Maria Sintética', '2026-01-05'), candidates: [],
    cad: { occurrence: '1000001', victim: 'Maria Sintética', event_date: '2026-01-05', municipality: 'Igaci', nature: 'HOMICÍDIO', reason: '', days_before: 0, same_city: true, fuzzy_name: false } },
  { status: 'tentativa_evoluiu', label: '', neac: neac('Joana Fictícia', '2026-01-20'), candidates: [],
    cad: { occurrence: '1000002', victim: 'Joana Ficticia', event_date: '2026-01-06', municipality: 'Igaci', nature: 'TENTATIVA DE HOMICÍDIO', reason: 'Natureza fora da regra MVI', days_before: 14, same_city: true, fuzzy_name: true } },
  { status: 'provavel_sem_nome', label: '', neac: neac('Helena Sintética', '2026-01-09'), cad: null,
    candidates: [{ occurrence: '7777777', event_date: '2026-01-09', municipality: 'Igaci', nature: 'HOMICÍDIO', victim: '', days_before: 0, linked_to: 'Maria Sintética' }] },
  { status: 'nao_localizado', label: '', neac: neac('Bruno Fictício', '2026-01-15'), cad: null, candidates: [] },
]
const data: NeacCadConfirmation = {
  coverage_start: '2025-01-01', neac_total: 5, checked: 4, before_coverage: 1, items, statuses: {} as NeacCadConfirmation['statuses'],
  counts: { confirmado: 1, tentativa_evoluiu: 1, fora_mvi_cad: 0, outra_natureza: 0, provavel_sem_nome: 1, nao_localizado: 1 },
  cad_pending: 1,
  cad_without_neac: [{ natural_key: 'mvi_cad|1000009', occurrence: '1000009', victim: 'Carlos Fictício', event_date: '2026-01-12', municipality: 'Igaci', nature: 'HOMICÍDIO', possible_neac: 'José Fictício', decision: null, reviewer: null, reviewed_at: null }],
}

describe('confirmação NEAC no CAD', () => {
  it('lista as pendências com o registro do CAD e os candidatos', () => {
    const html = renderToStaticMarkup(<Body data={data} filter="pendencias" setFilter={() => undefined} />)
    expect(html).toContain('Pendências (3)')
    expect(html).not.toContain('Maria Sintética</td>')
    expect(html).toContain('14 dias antes do óbito')
    expect(html).toContain('Nome no CAD: Joana Ficticia (grafia aproximada)')
    expect(html).toContain('Ocorrência 7777777')
    expect(html).toContain('já ligada a Maria Sintética')
    expect(html).toContain('Nenhum registro do CAD com o nome')
    expect(html).toContain('José Fictício')
    expect(html).toContain('1 vítima do NEAC anterior a 01/01/2025')
  })
  it('sem pessoas do CAD importadas, orienta a importar', () => {
    const html = renderToStaticMarkup(<Body data={{ ...data, coverage_start: null }} filter="todos" setFilter={() => undefined} />)
    expect(html).toContain('Importe as pessoas do CAD')
  })
})
