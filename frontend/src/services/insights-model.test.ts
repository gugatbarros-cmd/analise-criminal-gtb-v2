import { describe, expect, it } from 'vitest'
import { addDays, answerQuestion, buildBulletin, bulletinWhatsapp, crimeSeries, dayHourMatrix, detectAlerts, goalStatus, hotspots, lastClosedWeek, parseQuestion, peakWindows, policingCoverage, projectYear, tagDistribution, type InsightFact } from './insights-model'

const fact = (overrides: Partial<InsightFact>): InsightFact => ({
  source: 'ocorrencias', date: '2026-06-01', hour: null, city: 'Igaci', neighborhood: '', street: '', latitude: null, longitude: null,
  nature: 'Roubo consumado', category: '', eligible: true, indicators: ['CVP'], teamGroup: '', tags: [], records: 1, points: 0, ...overrides,
})

describe('alertas', () => {
  it('aponta aumento fora do padrão e ignora variação comum', () => {
    const rows: InsightFact[] = []
    for (let day = 0; day < 168; day += 7) rows.push(fact({ date: addDays('2026-05-17', -day - 1) }))
    for (let day = 0; day < 6; day++) rows.push(fact({ date: addDays('2026-06-14', -day), neighborhood: 'Centro' }))
    const alerts = detectAlerts(rows, { reference: '2026-06-14' })
    expect(alerts.some(alert => alert.scope === '10º BPM' && alert.indicator === 'cvp')).toBe(true)
    expect(alerts.some(alert => alert.scope === 'Centro · Igaci')).toBe(true)
    expect(detectAlerts(rows.slice(0, 24), { reference: '2026-06-14' })).toEqual([])
  })
  it('não considera cidades fora do batalhão nem registros inelegíveis', () => {
    const rows = Array.from({ length: 8 }, (_, index) => fact({ date: addDays('2026-06-14', -index), city: 'Maceió' }))
    rows.push(...Array.from({ length: 8 }, (_, index) => fact({ date: addDays('2026-06-14', -index), eligible: false })))
    expect(detectAlerts(rows, { reference: '2026-06-14' })).toEqual([])
  })
})

describe('dia × hora', () => {
  it('não imputa hora ausente e encontra o pico', () => {
    const matrix = dayHourMatrix([fact({ date: '2026-06-05', hour: 22, records: 3 }), fact({ date: '2026-06-05', hour: null, records: 2 })])
    expect(matrix.unknownHour).toBe(2)
    expect(matrix.peak).toEqual({ day: 5, hour: 22, total: 3 })
    expect(peakWindows(matrix)[0].total).toBe(3)
  })
})

describe('pontos quentes e séries', () => {
  it('compara bairros entre períodos', () => {
    const rows = [fact({ date: '2026-06-10', neighborhood: 'Centro', records: 4 }), fact({ date: '2026-05-10', neighborhood: 'Centro', records: 1 })]
    const [top] = hotspots(rows, { start: '2026-06-01', end: '2026-06-30' }, { start: '2026-05-01', end: '2026-05-31' }, 'neighborhood')
    expect(top).toMatchObject({ place: 'Centro', current: 4, previous: 1, difference: 3, percent: 300 })
  })
  it('agrupa casos próximos no tempo, no local e no horário', () => {
    const rows = [1, 8, 15].map(day => fact({ date: `2026-06-${String(day).padStart(2, '0')}`, hour: 21, neighborhood: 'Centro', tags: ['Motocicleta'] }))
    rows.push(fact({ date: '2026-06-20', hour: 9, neighborhood: 'Centro' }))
    const [series] = crimeSeries(rows, { start: '2026-01-01', end: '2026-06-30' })
    expect(series).toMatchObject({ cases: 3, place: 'Centro', tags: ['Motocicleta'], start: '2026-06-01', end: '2026-06-15' })
    expect(tagDistribution(rows)).toEqual([{ name: 'Motocicleta', total: 3 }])
  })
})

describe('projeção e metas', () => {
  it('projeta pelo ritmo corrigido pela sazonalidade do ano anterior', () => {
    const rows = [fact({ date: '2025-03-01', records: 10 }), fact({ date: '2025-09-01', records: 10 }), fact({ date: '2026-03-01', records: 5 })]
    const projection = projectYear(rows, 2026, '2026-06-30')
    expect(projection.projected).toBe(10)
    const status = goalStatus(rows, { indicator: 'cvp', year: 2026, city: '', change_percent: -10, updated_by: 'x', updated_at: '' }, '2026-06-30')
    expect(status.target).toBe(18)
    expect(status.status).toBe('no rumo')
  })
})

describe('policiamento × crime', () => {
  it('mostra onde a escala atende menos do que a parcela de crimes', () => {
    const rows = [fact({ city: 'Igaci', records: 8 }), fact({ city: 'Belém', records: 2 }),
      fact({ source: 'guarnicoes', city: 'Igaci', indicators: [], teamGroup: 'roster', records: 2 }), fact({ source: 'guarnicoes', city: 'Belém', indicators: [], teamGroup: 'roster', records: 8 })]
    const [first] = policingCoverage(rows, { start: '2026-01-01', end: '2026-12-31' }, 'city')
    expect(first).toMatchObject({ name: 'Igaci', crimeShare: 80, policingShare: 20 })
  })
})

describe('boletim semanal', () => {
  it('usa a última semana fechada de segunda a domingo e não leva dados pessoais', () => {
    expect(lastClosedWeek('2026-06-17')).toEqual({ start: '2026-06-08', end: '2026-06-14' })
    const bulletin = buildBulletin([fact({ date: '2026-06-10', neighborhood: 'Centro' })], lastClosedWeek('2026-06-17'))
    const message = bulletinWhatsapp(bulletin, new Date('2026-06-15T12:00:00Z'))
    expect(message).toContain('CVP: *1*')
    expect(message).toContain('Centro (Igaci)')
  })
})

describe('assistente', () => {
  it('interpreta indicador, município, mês e comparação', () => {
    const parsed = parseQuestion('Roubos em Palmeira dos Índios em outubro comparado a setembro de 2026', '2026-11-20')
    expect(parsed).toMatchObject({ indicator: 'cvp', city: 'Palmeira dos Índios', range: { start: '2026-10-01', end: '2026-10-31' }, compare: { start: '2026-09-01', end: '2026-09-30' } })
    const answer = answerQuestion('quantos roubos em Igaci em junho de 2026 comparado com maio?', { rows: [fact({ date: '2026-06-10', records: 3 }), fact({ date: '2026-05-10' })], goals: [], updatedAt: null })
    expect(answer).toContain('3 registros')
    expect(answer).toContain('+200%')
    expect(answerQuestion('bom dia', { rows: [], goals: [], updatedAt: null })).toContain('Informe o indicador')
  })
})
