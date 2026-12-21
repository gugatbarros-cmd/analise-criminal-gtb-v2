import { describe, expect, it } from 'vitest'
import type { InsightFact } from './insights-model'
import { holt, linearTrend, mannKendall, mviForecastStudy, normalCdf, poissonTrend, sameDay, theilSen } from './mvi-forecast-model'
import { mviForecastHtml, recommendations } from './mvi-forecast-report'

const fact = (date: string, overrides: Partial<InsightFact> = {}): InsightFact => ({
  source: 'mvi_neac', date, hour: 21, city: 'Igaci', neighborhood: '', street: '', latitude: null, longitude: null,
  nature: '', category: 'Homicídio doloso', eligible: true, indicators: [], teamGroup: '', tags: ['Arma de fogo'], records: 1, points: 0, ...overrides,
})

/** Base sintética: `perYear[ano]` vítimas espalhadas pelos meses, metade em Palmeira dos Índios. */
function base(perYear: Record<number, number>, until = '2026-12-31'): InsightFact[] {
  const rows: InsightFact[] = []
  for (const [year, total] of Object.entries(perYear)) for (let index = 0; index < total; index++) {
    const month = (index % 12) + 1, day = 1 + (Math.floor(index / 12) * 3) % 27
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (date <= until) rows.push(fact(date, { city: index % 2 ? 'Igaci' : 'Palmeira dos Índios' }))
  }
  return rows
}

describe('ferramentas estatísticas', () => {
  it('normal, MQO, Theil-Sen e Holt', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 5)
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3)
    expect(linearTrend([10, 8, 6, 4, 2])).toEqual({ slope: -2, r2: 1 })
    expect(theilSen([10, 8, 60, 4, 2])).toBe(-2)
    expect(holt([10, 10, 10, 10])).toBeCloseTo(10, 5)
    expect(holt([50, 40, 30, 20])).toBeLessThan(20)
  })
  it('Poisson detecta queda e Mann-Kendall confirma', () => {
    const points = Array.from({ length: 60 }, (_, t) => ({ t, y: Math.round(10 * Math.exp(-0.02 * t)), exposure: 30 }))
    const fit = poissonTrend(points)!
    expect(fit.b).toBeLessThan(0)
    expect(Math.exp(12 * fit.b) - 1).toBeCloseTo(Math.exp(-0.24) - 1, 1)
    expect(mannKendall(points.map(point => point.y))!.direction).toBe('queda')
    expect(mannKendall(Array(20).fill(3))!.direction).toBe('sem tendência')
  })
  it('mesmo dia em ano comum', () => {
    expect(sameDay('2024-02-29', 2025)).toBe('2025-02-28')
    expect(sameDay('2026-12-13', 2024)).toBe('2024-12-13')
  })
})

describe('estudo MVI NEAC', () => {
  const years = { 2011: 90, 2012: 90, 2013: 90, 2014: 90, 2015: 90, 2016: 80, 2017: 80, 2018: 80, 2019: 80, 2020: 80, 2021: 60, 2022: 54, 2023: 48, 2024: 42, 2025: 36, 2026: 30 }
  const rows = base(years, '2026-06-30')
  const study = mviForecastStudy(rows, '2026-06-30')!

  it('compara os cinco anos completos, o mesmo período e o quinquênio anterior', () => {
    expect(study.years).toEqual([2021, 2022, 2023, 2024, 2025])
    expect(study.lines.map(line => line.total)).toEqual([60, 54, 48, 42, 36])
    expect(study.fiveYearChange).toBeCloseTo(-40)
    expect(study.quinquennium).toMatchObject({ previous: 400, current: 240, previousYears: [2016, 2020] })
    expect(study.quinquennium.change).toBeCloseTo(-40)
    expect(study.current.total).toBe(rows.filter(row => row.date >= '2026-01-01').length)
    expect(study.current.samePeriod).toBe(study.current.total)
    expect(study.currentRank).toBe(1)
  })
  it('identifica a queda e projeta abaixo da média com validação retroativa', () => {
    expect(study.trend!.direction).toBe('queda')
    expect(study.trend!.significant).toBe(true)
    expect(study.closing.value).toBeGreaterThanOrEqual(study.current.total)
    expect(study.next!.year).toBe(2027)
    expect(study.next!.value).toBeLessThan(study.mean)
    expect(study.next!.low).toBeLessThanOrEqual(study.next!.value)
    expect(study.next!.high).toBeGreaterThanOrEqual(study.next!.value)
    expect(study.backtests.map(item => item.year)).toEqual([2021, 2022, 2023, 2024, 2025])
    expect(study.scores.reduce((sum, item) => sum + item.weight, 0)).toBeCloseTo(100, 0)
    expect(study.next!.monthly.reduce((sum, item) => sum + item.value, 0)).toBeCloseTo(study.next!.value, 0)
    expect(study.findings.join(' ')).toContain('redução de 40%')
  })
  it('separa municípios, respeita o recorte e ignora fora do batalhão ou inelegíveis', () => {
    expect(study.cities.map(item => item.city).sort()).toEqual(['Igaci', 'Palmeira dos Índios'])
    const extra = [...rows, fact('2025-05-05', { city: 'Maceió' }), fact('2025-05-05', { eligible: false }), fact('2025-05-05', { source: 'mvi_cad' })]
    expect(mviForecastStudy(extra, '2026-06-30')!.lines[4].total).toBe(36)
    const city = mviForecastStudy(rows, '2026-06-30', 'Igaci')!
    expect(city.total).toBe(120)
    expect(city.city).toBe('Igaci')
  })
  it('sem base anterior não inventa quinquênio nem validação', () => {
    const short = mviForecastStudy(base({ 2021: 10, 2022: 10, 2023: 10, 2024: 10, 2025: 10 }), '2025-12-31')!
    expect(short.years).toEqual([2021, 2022, 2023, 2024, 2025])
    expect(short.quinquennium.change).toBeNull()
    expect(short.backtests).toEqual([])
    expect(mviForecastStudy([], '2026-06-30')).toBeNull()
  })
  it('gera relatório com escape e recomendações', () => {
    const html = mviForecastHtml(mviForecastStudy([...rows, fact('2025-01-01', { category: '<script>' })], '2026-06-30')!, '0.0.0-test')
    expect(html).toContain('Estudo criminal e projeção de MVI')
    expect(html).toContain('Validação retroativa')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
    expect(recommendations(study).some(item => item.includes('Arma de fogo') || item.includes('armas de fogo'))).toBe(true)
  })
})
