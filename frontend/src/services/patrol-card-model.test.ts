import { describe, expect, it } from 'vitest'
import type { InsightFact } from './insights-model'
import {
  blockScores, buildPlan, cardFacts, defaultWeights, factCategory, hourProfile, hourSlot, patrolTeams, planNumbers, rankPlaces,
  shiftDate, slotHour, slotRangeText, suggestRest, teamDefaultCities,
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
  it('põe o descanso nos blocos de menor peso, nunca no primeiro, e o local mais crítico de cada bloco', () => {
    const profile = hourProfile(facts)
    const scores = blockScores(profile, 2)
    expect(scores).toHaveLength(12)
    const rest = suggestRest(scores, 2)
    expect(rest).not.toContain(0)
    expect(rest.every(block => scores[block] === 0)).toBe(true)
    const plan = buildPlan(rankPlaces(facts), profile, 2, 2)
    expect(plan.filter(row => row.activity === 'descanso')).toHaveLength(2)
    const night = plan.find(row => row.start === hourSlot(22))!
    expect(night.placeId).toContain('vilaalta')
    const morning = plan.find(row => row.start === hourSlot(10))!
    expect(morning.placeId).toContain('centroficticio')
    expect(planNumbers(plan).size).toBeGreaterThan(0)
  })
  it('filtra pelo mesmo dia da semana do serviço', () => {
    expect(cardFacts(rows, defaultWeights, { ...filter, weekday: 2 })).toHaveLength(5)
    expect(cardFacts(rows, defaultWeights, { ...filter, weekday: 3 })).toHaveLength(0)
  })
})

describe('cartão-programa: guarnições', () => {
  it('lista RPs e táticos, com as cidades da escala', () => {
    expect(patrolTeams).toContain('RP 07')
    expect(patrolTeams).toContain('TÁTICO RURAL 01')
    expect(teamDefaultCities('RP 04')).toEqual(['Belém', "Tanque d'Arca"])
    expect(teamDefaultCities('TÁTICO URBANO')).toHaveLength(11)
  })
})
