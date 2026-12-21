import { describe, expect, it } from 'vitest'
import { addDays, type InsightFact } from './insights-model'
import {
  distanceMeters, knoxTest, leadingSignals, nearRepeatAlerts, reinforcementText, operationImpact, poissonRegression, populationOf, ratePer100k, riskTerrain, seeded,
} from './advanced-analysis'

const fact = (overrides: Partial<InsightFact>): InsightFact => ({
  source: 'ocorrencias', date: '2026-06-01', hour: null, city: 'Igaci', neighborhood: '', street: '', latitude: null, longitude: null,
  nature: 'Roubo', category: '', eligible: true, indicators: ['CVP'], teamGroup: '', tags: [], records: 1, points: 0, ...overrides,
})

describe('taxas', () => {
  it('usa a população do Censo 2022 e anualiza períodos parciais', () => {
    expect(populationOf('Igaci')).toBe(23995)
    expect(populationOf("TANQUE D'ARCA")).toBe(5796)
    expect(populationOf()).toBe(171333)
    expect(ratePer100k(24, 'Igaci')).toBeCloseTo(100, 0)
    expect(ratePer100k(12, 'Igaci', 182)).toBeCloseTo(100.3, 0)
    expect(ratePer100k(5, 'Maceió')).toBeNull()
  })
})

describe('efeito de operações', () => {
  const rows: InsightFact[] = []
  // Antes: 20 roubos no bairro e 20 no controle; durante: 2 no bairro, 20 no controle, 6 no restante da cidade.
  for (let index = 0; index < 20; index++) {
    rows.push(fact({ date: addDays('2026-03-01', index * 3), neighborhood: 'Centro' }))
    rows.push(fact({ date: addDays('2026-03-01', index * 3), city: 'Belém' }))
    rows.push(fact({ date: addDays('2026-05-01', index * 3), city: 'Belém' }))
  }
  rows.push(fact({ date: '2026-05-10', neighborhood: 'Centro' }), fact({ date: '2026-05-20', neighborhood: 'Centro' }))
  for (let index = 0; index < 6; index++) rows.push(fact({ date: addDays('2026-05-02', index * 7), neighborhood: 'Vila' }))
  it('compara com o controle e mede deslocamento', () => {
    const impact = operationImpact(rows, { id: '1', name: 'Op', indicator: 'cvp', city: 'Igaci', neighborhood: 'Centro', start: '2026-05-01', end: '2026-06-30' }, '2026-07-31')!
    expect(impact.days).toBe(61)
    expect(impact.treated).toMatchObject({ pre: 20, post: 2 })
    expect(impact.control).toMatchObject({ pre: 20, post: 20 })
    expect(impact.effect!).toBeLessThan(-60)
    expect(impact.p!).toBeLessThan(0.05)
    expect(impact.displacement!.post).toBe(6)
    expect(impact.displacement!.wdq!).toBeLessThan(0)
    expect(impact.weekly.some(week => week.phase === 'durante')).toBe(true)
  })
  it('não avalia com dados insuficientes ou datas inválidas', () => {
    expect(operationImpact(rows.slice(0, 2), { id: '1', name: 'Op', indicator: 'cvp', city: 'Igaci', neighborhood: '', start: '2026-05-01', end: '' }, '2026-07-31')!.effect).toBeNull()
    expect(operationImpact(rows, { id: '1', name: 'Op', indicator: 'cvp', city: 'Igaci', neighborhood: '', start: '2027-01-01', end: '' }, '2026-07-31')).toBeNull()
  })
})

describe('regressão de Poisson', () => {
  it('recupera o efeito de uma covariável', () => {
    const random = seeded(1)
    const x = Array.from({ length: 400 }, () => random() < 0.5 ? 0 : 1)
    const y = x.map(value => { const mean = Math.exp(0.2 + 0.9 * value); let k = 0, p = Math.exp(-mean), s = p; const u = random(); while (u > s) { k++; p *= mean / k; s += p } return k })
    const fit = poissonRegression(y, [x])!
    expect(fit.beta[1]).toBeGreaterThan(0.7)
    expect(fit.beta[1]).toBeLessThan(1.1)
  })
})

describe('risco do terreno', () => {
  it('identifica o fator associado e valida no período final', () => {
    const rows: InsightFact[] = []
    const random = seeded(7)
    for (let cell = 0; cell < 60; cell++) {
      const latitude = -9.4 + (cell % 10) * 0.02, longitude = -36.6 + Math.floor(cell / 10) * 0.02
      const drugs = cell % 3 === 0
      rows.push(fact({ date: '2025-06-01', latitude, longitude, nature: drugs ? 'Tráfico de drogas' : 'Furto', indicators: [], street: `Rua ${cell}` }))
      const hits = drugs ? 4 : random() < 0.15 ? 1 : 0
      for (let index = 0; index < hits; index++) rows.push(fact({ date: addDays('2025-02-01', index * 120 + cell), latitude, longitude, indicators: ['Tentativa de homicídio'], nature: 'Tentativa de homicídio', street: `Rua ${cell}` }))
    }
    const model = riskTerrain(rows, 'letal', '2026-06-30')!
    const drugs = model.factors.find(item => item.id === 'drogas')!
    expect(drugs.used).toBe(true)
    expect(drugs.rr).toBeGreaterThan(2)
    expect(model.cells[0].factors).toContain('Ocorrências de drogas')
    expect(model.validation?.rtmHit ?? 100).toBeGreaterThan(0)
  })
})

describe('repetição próxima', () => {
  it('distância e padrão de pares próximos', () => {
    expect(distanceMeters(-9.4, -36.6, -9.4, -36.6)).toBe(0)
    expect(distanceMeters(-9.4, -36.6, -9.409, -36.6)).toBeCloseTo(1000, -1)
    const rows: InsightFact[] = []
    const random = seeded(3)
    // Pares: cada fato tem outro a ~100 m dentro de 3 dias; o restante é espalhado.
    for (let index = 0; index < 20; index++) {
      const latitude = -9.3 - random() * 0.2, longitude = -36.5 - random() * 0.2, date = addDays('2025-02-01', index * 24)
      rows.push(fact({ date, latitude, longitude, indicators: ['Tentativa de homicídio'] }))
      rows.push(fact({ date: addDays(date, 3), latitude: latitude + 0.0009, longitude, indicators: ['Tentativa de homicídio'] }))
    }
    rows.push(fact({ date: '2026-06-25', latitude: -9.31, longitude: -36.51, indicators: ['Tentativa de homicídio'], street: 'Rua Recente' }))
    const result = knoxTest(rows, ['tentativas'], '2026-06-30')!
    const near = result.cells.find(cell => cell.space === 250 && cell.time === 7)!
    expect(near.observed).toBeGreaterThanOrEqual(20)
    expect(near.p).toBeLessThanOrEqual(0.05)
    expect(result.significant.length).toBeGreaterThan(0)
    expect(result.active.map(item => item.place)).toContain('Rua Recente')
    expect(knoxTest(rows.slice(0, 4), ['tentativas'], '2026-06-30')).toBeNull()
  })
})

describe('alertas de reforço por repetição próxima', () => {
  const tentativa = { indicators: ['Tentativa de homicídio'] }
  const clustered = () => {
    const rows: InsightFact[] = []
    const random = seeded(3)
    for (let index = 0; index < 20; index++) {
      const latitude = -9.3 - random() * 0.2, longitude = -36.5 - random() * 0.2, date = addDays('2025-02-01', index * 24)
      rows.push(fact({ date, latitude, longitude, ...tentativa }))
      rows.push(fact({ date: addDays(date, 3), latitude: latitude + 0.0009, longitude, ...tentativa }))
    }
    return rows
  }
  const now = new Date(2026, 5, 30, 10, 0)

  it('gera reforço de 48 h no raio comprovado e agrupa fatos no mesmo raio', () => {
    const rows = clustered()
    rows.push(fact({ date: '2026-06-29', hour: 22, latitude: -9.31, longitude: -36.51, street: 'Rua Recente', ...tentativa }))
    rows.push(fact({ date: '2026-06-30', hour: 2, latitude: -9.3105, longitude: -36.51, street: 'Rua Vizinha', ...tentativa }))
    rows.push(fact({ date: '2026-06-27', hour: 9, latitude: -9.45, longitude: -36.65, street: 'Rua Antiga', ...tentativa }))
    rows.push(fact({ source: 'mvi_cad', date: '2026-06-30', hour: 1, latitude: -9.42, longitude: -36.62, street: 'Rua da MVI', indicators: [] }))
    const result = nearRepeatAlerts(rows, now)
    expect(result.pattern?.space).toBe(250)
    expect(result.pattern?.time).toBe(7)
    const places = result.alerts.map(alert => alert.place)
    expect(places).not.toContain('Rua Antiga')
    expect(result.alerts.find(alert => alert.place === 'Rua da MVI')?.indicator).toBe('mvi-cad')
    const recent = result.alerts.find(alert => alert.events === 2)!
    expect(recent.place).toBe('Rua Recente')
    expect(recent.deadline).toBe('2026-07-02T02:00')
    expect(reinforcementText(recent, result.pattern!)).toContain('reforço no raio de 250 m até 02/07 às 02:00')
  })

  it('sem hora, conta o fato até o fim do dia; vencido o prazo, some', () => {
    const rows = clustered()
    rows.push(fact({ date: '2026-06-28', latitude: -9.31, longitude: -36.51, street: 'Rua Sem Hora', ...tentativa }))
    expect(nearRepeatAlerts(rows, now).alerts[0].deadline).toBe('2026-06-30T23:59')
    expect(nearRepeatAlerts(rows, new Date(2026, 6, 1, 0, 30)).alerts).toHaveLength(0)
  })

  it('sem padrão significativo, não alerta', () => {
    const rows: InsightFact[] = []
    const random = seeded(9)
    for (let index = 0; index < 40; index++) rows.push(fact({ date: addDays('2025-01-01', index * 13), latitude: -9.3 - random() * 0.3, longitude: -36.5 - random() * 0.3, ...tentativa }))
    rows.push(fact({ date: '2026-06-30', hour: 3, latitude: -9.31, longitude: -36.51, ...tentativa }))
    const result = nearRepeatAlerts(rows, now)
    expect(result.pattern).toBeNull()
    expect(result.alerts).toHaveLength(0)
  })
})

describe('sinais antecedentes', () => {
  it('encontra o indicador que antecede as MVI na defasagem certa', () => {
    const rows: InsightFact[] = []
    const random = seeded(11)
    const start = addDays('2026-06-30', -156 * 7 + 1)
    for (let week = 0; week < 156; week++) {
      const day = addDays(start, week * 7 + 2)
      const surge = week % 13 < 3
      const attempts = surge ? 6 : random() < 0.4 ? 1 : 0
      for (let index = 0; index < attempts; index++) rows.push(fact({ date: day, indicators: ['Tentativa de homicídio'], nature: 'Tentativa' }))
      const after = (week - 2) % 13 < 3 && week >= 2
      const deaths = after ? 3 : random() < 0.2 ? 1 : 0
      for (let index = 0; index < deaths; index++) rows.push(fact({ source: 'mvi_cad', date: day, indicators: [], nature: 'Homicídio' }))
    }
    const result = leadingSignals(rows, 'mvi-cad', '2026-06-30')!
    const attempts = result.signals.find(item => item.id === 'tentativas')!
    expect(attempts.lag).toBe(2)
    expect(attempts.strong).toBe(true)
    expect(leadingSignals([], 'mvi-cad', '2026-06-30')).toBeNull()
  })
})
