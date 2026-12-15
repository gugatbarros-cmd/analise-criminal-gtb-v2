import { describe, expect, it } from 'vitest'
import type { InsightFact } from './insights-model'
import {
  buildPlan, cardFacts, defaultRules, defaultWeights, factCategory, hourProfile, hourSlot, needLevel, patrolTeams, placeIdOf, planNumbers, rankPlaces,
  longStreetRuns, minuteText, rangeText, shiftBreaks, shiftDate, shiftMinute, slotHour, slotNatures, slotRangeText, movePlanRow, teamDefaultCities, type PlanRow,
} from './patrol-card-model'

const fact = (values: Partial<InsightFact>): InsightFact => ({ source: 'ocorrencias', date: '2026-12-01', hour: 22, city: 'Igaci', neighborhood: 'Centro Fictício', street: 'Rua Um',
  latitude: -9.537, longitude: -36.634, nature: 'AMEAÇA', category: '', eligible: true, indicators: [], teamGroup: '', tags: [], records: 1, points: 0, ...values })
const filter = { cities: ['Igaci'], start: '2026-11-01', end: '2026-12-31' }

describe('cartão-programa: horários do serviço 08h → 08h', () => {
  it('ordena as horas a partir das 08h e põe a madrugada no serviço do dia anterior', () => {
    expect(hourSlot(8)).toBe(0)
    expect(hourSlot(7)).toBe(23)
    expect(slotHour(16)).toBe(0)
    expect(shiftDate('2026-12-16', 3)).toBe('2026-12-15')
    expect(shiftDate('2026-12-16', 8)).toBe('2026-12-16')
    expect(slotRangeText(22, 2)).toBe('06h – 08h')
  })
})

describe('cartão-programa: peso de cada crime', () => {
  it('classifica pelo indicador e pela natureza', () => {
    expect(factCategory(fact({ indicators: ['Tentativa de homicídio'] }))).toBe('tentativa')
    expect(factCategory(fact({ nature: 'HOMICÍDIO DOLOSO' }))).toBe('mvi')
    expect(factCategory(fact({ indicators: ['CVP'], nature: 'ROUBO A TRANSEUNTE' }))).toBe('cvp')
    expect(factCategory(fact({ nature: 'TRÁFICO DE DROGAS' }))).toBe('drogas')
    expect(factCategory(fact({ nature: 'FURTO' }))).toBe('patrimonio')
    expect(factCategory(fact({ indicators: ['Sossego'], nature: 'PERTURBAÇÃO DO TRABALHO OU DO SOSSEGO ALHEIOS' }))).toBe('sossego')
  })
  it('deixa de fora a ação da polícia, outras fontes e inelegíveis', () => {
    expect(factCategory(fact({ nature: 'CUMPRIMENTO DE MANDADO JUDICIAL' }))).toBeNull()
    expect(factCategory(fact({ nature: 'ABORDAGEM DE PESSOA EM ATITUDE SUSPEITA' }))).toBeNull()
    expect(factCategory(fact({ nature: 'APOIO AO JUDICIÁRIO/FISCALIZAÇÃO DE MEDIDA PROTETIVA' }))).toBeNull()
    expect(factCategory(fact({ source: 'mvi_cad', nature: 'HOMICÍDIO' }))).toBeNull()
    expect(factCategory(fact({ eligible: false }))).toBeNull()
  })
})

describe('cartão-programa: sugestão', () => {
  const rows = [
    fact({ hour: 22, nature: 'ROUBO', indicators: ['CVP'], neighborhood: 'Vila Alta', street: 'Rua das Flores' }),
    fact({ hour: 23, nature: 'ROUBO', indicators: ['CVP'], neighborhood: 'Vila Alta', street: 'Rua das Flores' }),
    fact({ hour: 10, nature: 'FURTO', neighborhood: 'Centro Fictício', street: 'Rua Um' }),
    fact({ hour: 11, nature: 'AMEAÇA', neighborhood: 'Centro Fictício', street: 'Rua Um' }),
    fact({ hour: 2, date: '2026-12-02', nature: 'LESÃO CORPORAL', neighborhood: 'Zona Rural', street: 'Sítio Fictício', latitude: null, longitude: null }),
    fact({ hour: 15, city: 'Belém', nature: 'ROUBO', indicators: ['CVP'] }),
    fact({ hour: 15, date: '2025-01-01', nature: 'ROUBO', indicators: ['CVP'] }),
  ]
  const facts = cardFacts(rows, defaultWeights, filter)
  it('filtra cidade e período e aplica os pesos', () => {
    expect(facts).toHaveLength(5)
    const profile = hourProfile(facts)
    expect(profile.score[hourSlot(22)]).toBe(7)
    expect(profile.score[hourSlot(2)]).toBe(3)
    expect(facts.find(item => item.slot === hourSlot(2))?.shiftDay).toBe('2026-12-01')
  })
  it('ordena os bairros pelo peso e usa o sítio quando o bairro é zona rural', () => {
    const places = rankPlaces(facts)
    expect(places.map(place => place.neighborhood)).toEqual(['Vila Alta', 'Centro Fictício', 'Sítio Fictício'])
    expect(places[0].score).toBe(14)
    expect(places[0].point).not.toBeNull()
    expect(places[2].point).toBeNull()
  })
  it('põe almoço, lanche e jantar nos horários do menu e o local mais crítico de cada bloco', () => {
    const profile = hourProfile(facts)
    const plan = buildPlan(rankPlaces(facts), profile, defaultRules)
    const meals = plan.filter(row => ['almoco', 'lanche', 'jantar'].includes(row.activity)).map(row => [row.activity, rangeText(row.start, row.size)])
    expect(meals).toEqual([['almoco', '12:00 – 13:00'], ['lanche', '16:00 – 16:30'], ['jantar', '19:00 – 20:00']])
    expect(plan.reduce((sum, row) => sum + row.size, 0)).toBe(1440)
    const night = plan.find(row => row.activity === 'patrulha' && row.start <= shiftMinute('22:00') && row.start + row.size > shiftMinute('22:00'))!
    expect(night.placeId).toContain('vilaalta')
    const morning = plan.find(row => row.start <= shiftMinute('10:00') && row.start + row.size > shiftMinute('10:00'))!
    expect(morning.placeId).toContain('centroficticio')
    expect(planNumbers(plan).size).toBeGreaterThan(0)
  })
  it('nunca deixa a guarnição mais que o máximo seguido na rua e põe o descanso na hora de menor necessidade', () => {
    const profile = hourProfile(facts)
    for (const rules of [defaultRules, { ...defaultRules, maxStreet: 240, restSize: 30 }, { ...defaultRules, meals: [] }]) {
      const plan = buildPlan(rankPlaces(facts), profile, rules)
      expect(longStreetRuns(plan, rules.maxStreet)).toEqual([])
      expect(plan.filter(row => row.activity === 'descanso').every(row => row.size === rules.restSize)).toBe(true)
    }
    const rests = shiftBreaks(profile, defaultRules).filter(item => item.activity === 'descanso')
    expect(rests.length).toBeGreaterThan(0)
    expect(rests.every(item => !(item.start < shiftMinute('00:00') && item.start + item.size > shiftMinute('22:00')))).toBe(true)
  })
  it('acrescenta o descanso extra e aponta trechos longos depois de edições', () => {
    const plan = buildPlan(rankPlaces(facts), hourProfile(facts), { ...defaultRules, nightRest: 120 })
    expect(plan.some(row => row.activity === 'descanso' && row.size === 120)).toBe(true)
    const street = plan.map(row => ({ ...row, activity: 'patrulha' as const }))
    expect(longStreetRuns(street, 360)).toEqual([{ start: 0, size: 1440 }])
    expect(minuteText(0)).toBe('08:00')
    expect(minuteText(990)).toBe('00:30')
  })
  it('filtra pelo mesmo dia da semana do serviço', () => {
    expect(cardFacts(rows, defaultWeights, { ...filter, weekday: 2 })).toHaveLength(5)
    expect(cardFacts(rows, defaultWeights, { ...filter, weekday: 3 })).toHaveLength(0)
  })
  it('mostra as ocorrências frequentes do horário, na área ou no local escolhido', () => {
    expect(slotNatures(facts, hourSlot(22), 2)).toEqual([{ name: 'ROUBO', count: 2 }])
    expect(slotNatures(facts, hourSlot(10), 2, placeIdOf({ city: 'Igaci', neighborhood: 'Centro Fictício' })).map(item => item.name)).toEqual(['AMEAÇA', 'FURTO'])
    expect(slotNatures(facts, hourSlot(22), 2, placeIdOf({ city: 'Igaci', neighborhood: 'Centro Fictício' }))).toEqual([])
  })
})

describe('cartão-programa: guarnições', () => {
  it('lista RPs e táticos, com as cidades da escala', () => {
    expect(patrolTeams).toContain('RP 07')
    expect(patrolTeams).toContain('TÁTICO RURAL 01')
    expect(teamDefaultCities('PELOPES 01')).toHaveLength(11)
    expect(teamDefaultCities('RP 04')).toEqual(['Belém', "Tanque d'Arca"])
    expect(teamDefaultCities('TÁTICO URBANO')).toHaveLength(11)
  })
})

describe('cartão-programa: edição', () => {
  it('classifica a necessidade de patrulhamento em quatro níveis', () => {
    expect([0, 0.3, 0.6, 1].map(needLevel)).toEqual(['Baixa', 'Média', 'Alta', 'Muito alta'])
  })
  it('move uma atividade na sequência mantendo a duração e recalculando os horários', () => {
    const rows: PlanRow[] = [
      { start: 0, size: 120, activity: 'patrulha', placeId: 'a', custom: '', note: 'x' },
      { start: 120, size: 60, activity: 'almoco', placeId: '', custom: '', note: '' },
      { start: 180, size: 120, activity: 'patrulha', placeId: 'b', custom: '', note: '' },
    ]
    const moved = movePlanRow(rows, 1, 0)
    expect(moved.map(row => [rangeText(row.start, row.size), row.activity, row.placeId])).toEqual([
      ['08:00 – 09:00', 'almoco', ''], ['09:00 – 11:00', 'patrulha', 'a'], ['11:00 – 13:00', 'patrulha', 'b']])
    expect(movePlanRow(rows, 0, 2).map(row => row.placeId)).toEqual(['', 'b', 'a'])
    expect(rows[0].start).toBe(0)
    expect(movePlanRow(rows, 0, 5)).toBe(rows)
  })
})
