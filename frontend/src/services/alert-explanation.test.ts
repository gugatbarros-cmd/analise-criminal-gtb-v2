import { describe, expect, it } from 'vitest'
import { addDays, alertFacts, buildBulletin, bulletinSummary, detectAlerts, explainAlert, lastClosedWeek, type InsightFact } from './insights-model'

const fact = (overrides: Partial<InsightFact>): InsightFact => ({
  source: 'ocorrencias', date: '2026-06-01', hour: null, city: 'Igaci', neighborhood: '', street: '', latitude: null, longitude: null,
  nature: 'Roubo consumado', category: '', eligible: true, indicators: ['CVP'], teamGroup: '', tags: [], records: 1, points: 0, ...overrides,
})

// Histórico: 1 CVP por semana em bairros variados, de manhã. Janela atual: 6 no Centro, à noite, com moto.
function rows() {
  const list: InsightFact[] = []
  for (let day = 0; day < 168; day += 7) list.push(fact({ date: addDays('2026-05-17', -day - 1), neighborhood: day % 14 ? 'Baixa' : 'Centro', hour: 9 }))
  for (let day = 0; day < 6; day++) list.push(fact({ date: addDays('2026-06-14', -day), neighborhood: 'Centro', hour: 20, tags: ['motocicleta'], nature: 'Roubo a transeunte' }))
  return list
}

describe('explicação dos alertas', () => {
  it('mostra onde, quando e em que naturezas o aumento se concentra', () => {
    const data = rows()
    const alert = detectAlerts(data, { reference: '2026-06-14' }).find(item => item.scope === 'Igaci')!
    const explanation = explainAlert(data, alert)
    expect(explanation.history).toEqual({ start: '2025-12-15', end: '2026-05-31' })
    const group = (title: string) => explanation.groups.find(item => item.title === title)?.items
    expect(group('Bairros')).toEqual([{ name: 'Centro', current: 6, baseline: 0.9 }])
    expect(group('Naturezas')?.[0]).toEqual({ name: 'Roubo a transeunte', current: 6, baseline: 0 })
    expect(group('Faixas do dia')?.[0].name).toBe('noite (18h–24h)')
    expect(group('Marcadores dos relatos')?.[0].name).toBe('motocicleta')
    expect(group('Municípios')).toBeUndefined()
    const facts = alertFacts(explanation)
    expect(facts).toContain('Alerta: CVP em Igaci: 6 nos últimos 14 dias')
    expect(facts).toContain('Bairros que mais subiram: Centro (6 agora; média anterior 0,9).')
  })
  it('no batalhão aponta municípios e, no bairro, ruas', () => {
    const data = rows()
    const alerts = detectAlerts(data, { reference: '2026-06-14' })
    expect(explainAlert(data, alerts.find(item => item.scope === '10º BPM')!).groups[0]).toEqual({ title: 'Municípios', items: [{ name: 'Igaci', current: 6, baseline: 1.8 }] })
    expect(explainAlert(data, alerts.find(item => item.scope === 'Centro · Igaci')!).groups.some(group => group.title === 'Ruas')).toBe(false)
  })
  it('resume os destaques do boletim com cada número junto do indicador', () => {
    const rows = [fact({ date: '2026-06-10', neighborhood: 'Centro', hour: 21 }), fact({ date: '2026-06-11' }), fact({ date: '2026-06-02' }),
      fact({ date: '2026-06-03', indicators: ['Tentativa de homicídio'], source: 'ocorrencias' })]
    const summary = bulletinSummary(buildBulletin(rows, lastClosedWeek('2026-06-17')))
    expect(summary).toContain('Aumentos em relação à semana anterior: CVP de 1 para 2 (+100%).')
    expect(summary).toContain('Município com mais crimes: Igaci (2).')
    expect(bulletinSummary(buildBulletin([], lastClosedWeek('2026-06-17')))).toBe('Nenhum registro nos indicadores nesta semana e na anterior.')
  })
})
