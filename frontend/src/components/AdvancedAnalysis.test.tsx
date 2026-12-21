import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { addDays, type InsightFact } from '../services/insights-model'
import { NearRepeatTab, OperationsTab, SignalsTab, TerrainTab } from './AdvancedAnalysis'

const fact = (overrides: Partial<InsightFact>): InsightFact => ({
  source: 'ocorrencias', date: '2026-06-01', hour: null, city: 'Igaci', neighborhood: 'Centro', street: 'Rua Sintética', latitude: -9.5, longitude: -36.6,
  nature: 'Tentativa de homicídio', category: '', eligible: true, indicators: ['Tentativa de homicídio'], teamGroup: '', tags: [], records: 1, points: 0, ...overrides,
})
const rows = Array.from({ length: 60 }, (_, index) => fact({ date: addDays('2025-01-10', index * 9), latitude: -9.5 + (index % 7) * 0.004, source: index % 3 ? 'ocorrencias' : 'mvi_cad', indicators: index % 3 ? ['Tentativa de homicídio'] : [] }))
const data = { rows, goals: [], updatedAt: null }

describe('abas de análise avançada', () => {
  it('renderizam com dados sintéticos sem erro', () => {
    const props = { data, reference: '2026-06-30' }
    expect(renderToStaticMarkup(<OperationsTab {...props} />)).toContain('diferença-em-diferenças')
    expect(renderToStaticMarkup(<TerrainTab {...props} />)).toContain('Fator de risco')
    expect(renderToStaticMarkup(<NearRepeatTab {...props} />)).toContain('Teste de Knox')
    expect(renderToStaticMarkup(<SignalsTab {...props} />)).toContain('MVI')
  })
})
