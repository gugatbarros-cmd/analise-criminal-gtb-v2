import { describe, expect, it } from 'vitest'
import { confidenceLabel, heavyModel, jobPercent, modelLabel, seriesDays, similarityLabel } from './ai-engine'
import type { AiJob } from './api'

const job = (changes: Partial<AiJob>): AiJob => ({ state: 'running', message: '', model: 'm', processed: 0, total: 0,
  agreements: 0, disagreements: 0, failures: 0, started_at: null, finished_at: null, ...changes })

describe('motor de IA local', () => {
  it('mostra modelo com parâmetros e tamanho', () => {
    expect(modelLabel({ name: 'qwen3.5:4b', size: 3.3 * 1024 ** 3, parameters: '4.2B' })).toBe('qwen3.5:4b (4.2B) · 3,3 GB')
    expect(modelLabel({ name: 'x', size: 0, parameters: '' })).toBe('x')
  })
  it('alerta para modelos pesados', () => {
    expect(heavyModel({ name: 'g', size: 8 * 1024 ** 3, parameters: '12B', thinking: false })).toBe(true)
    expect(heavyModel({ name: 'q', size: 3 * 1024 ** 3, parameters: '4B', thinking: false })).toBe(false)
    expect(heavyModel(undefined)).toBe(false)
  })
  it('calcula andamento sem dividir por zero', () => {
    expect(jobPercent(job({ processed: 3, total: 4 }))).toBe(75)
    expect(jobPercent(job({ state: 'done' }))).toBe(100)
    expect(jobPercent(job({}))).toBe(0)
  })
  it('descreve a confiança em faixas', () => {
    expect(confidenceLabel(0.95)).toBe('alta (95%)')
    expect(confidenceLabel(0.7)).toBe('média (70%)')
    expect(confidenceLabel(0.3)).toBe('baixa (30%)')
  })
  it('descreve a semelhança em faixas e o período da série', () => {
    expect(similarityLabel(0.91)).toBe('muito parecido (91%)')
    expect(similarityLabel(0.73)).toBe('parecido (73%)')
    expect(similarityLabel(0.6)).toBe('pouco parecido (60%)')
    expect(similarityLabel(null)).toBe('sem medida')
    expect(seriesDays('2026-11-01', '2026-11-15')).toBe(15)
  })
})
