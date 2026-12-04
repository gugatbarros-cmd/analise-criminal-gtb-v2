import { describe, expect, it } from 'vitest'
import { answerParsed, answerQuestion, followUp, interpretationLabel, isFollowUp, mergeParsed, parseQuestion, parsedFromAi, periodBefore, periodName, type AiInterpretation, type InsightFact } from './insights-model'

const fact = (overrides: Partial<InsightFact>): InsightFact => ({
  source: 'ocorrencias', date: '2026-06-01', hour: null, city: 'Igaci', neighborhood: '', street: '', latitude: null, longitude: null,
  nature: 'Roubo consumado', category: '', eligible: true, indicators: ['CVP'], teamGroup: '', tags: [], records: 1, points: 0, ...overrides,
})
const ai = (changes: Partial<AiInterpretation>): AiInterpretation => ({ indicator: 'cvp', city: 'Igaci', start: '2026-06-01', end: '2026-06-30',
  compare: 'custom', compare_start: '2026-05-01', compare_end: '2026-05-31', intent: 'total', ...changes })
const data = { rows: [fact({ date: '2026-06-10', records: 3 }), fact({ date: '2026-05-10' }), fact({ date: '2026-07-20' })], goals: [], updatedAt: null }

describe('Stiven com IA local', () => {
  it('usa a interpretação da IA nas mesmas contas das regras', () => {
    const parsed = parsedFromAi(ai({}), '2026-07-20')!
    expect(parsed.periodLabel).toBe('junho de 2026')
    expect(answerParsed(parsed, data)).toBe(answerQuestion('roubos em Igaci em junho de 2026 comparado com maio', data))
    expect(interpretationLabel(parsed)).toBe('CVP · Igaci · 01/06/2026 a 30/06/2026 · comparado a 01/05/2026 a 31/05/2026 · quantidade')
  })
  it('monta comparações com o período anterior e com o ano passado', () => {
    expect(parsedFromAi(ai({ compare: 'previous' }), '2026-07-20')!.compare).toEqual({ start: '2026-05-02', end: '2026-05-31' })
    expect(parsedFromAi(ai({ compare: 'last_year', start: '2024-02-01', end: '2024-02-29' }), '2026-07-20')!.compare)
      .toEqual({ start: '2023-02-01', end: '2023-02-28' })
    expect(parsedFromAi(ai({ compare: 'none', indicator: null, city: '', intent: 'alerts' }), '2026-07-20'))
      .toMatchObject({ indicator: null, city: '', compare: null, intent: 'alerts' })
  })
  it('recusa o que não for válido e deixa o Stiven responder pelas regras', () => {
    for (const bad of [{ indicator: 'furto' }, { city: 'Maceió' }, { start: '2026-02-30' }, { start: '2026-07-01', end: '2026-06-01' },
      { compare_start: 'ontem' }, { intent: 'opiniao' }, { compare: 'semana' }] as Partial<AiInterpretation>[])
      expect(parsedFromAi(ai(bad), '2026-07-20')).toBeNull()
  })
  it('nomeia o período como mês, ano ou intervalo', () => {
    expect(periodName({ start: '2026-01-01', end: '2026-07-20' }, '2026-07-20')).toBe('2026')
    expect(periodName({ start: '2026-07-01', end: '2026-07-20' }, '2026-07-20')).toBe('julho de 2026')
    expect(periodName({ start: '2026-07-05', end: '2026-07-11' }, '2026-07-20')).toBe('05/07/2026 a 11/07/2026')
  })
})

describe('continuações e combinação com as regras', () => {
  const reference = '2026-11-20'
  const previous = parseQuestion('roubos em Palmeira dos Índios em outubro comparado a setembro de 2026', reference)
  it('reconhece perguntas de continuação', () => {
    expect(isFollowUp('e em Igaci?')).toBe(true)
    expect(isFollowUp('agora só tentativas')).toBe(true)
    expect(isFollowUp('quantos roubos em Igaci em outubro?')).toBe(false)
  })
  it('troca só o município e mantém período e comparação', () => {
    const parsed = followUp(previous, 'e em Igaci?', reference)
    expect(parsed).toMatchObject({ indicator: 'cvp', city: 'Igaci', range: previous.range, compare: previous.compare })
  })
  it('volta um mês civil em "e no mês anterior?"', () => {
    const parsed = followUp(previous, 'e no mês anterior?', reference)
    expect(parsed.range).toEqual({ start: '2026-09-01', end: '2026-09-30' })
    expect(parsed.periodLabel).toBe('setembro de 2026')
    expect(parsed.compare).toBeNull()
  })
  it('troca o indicador e mantém o resto', () => {
    expect(followUp(previous, 'agora só tentativas', reference)).toMatchObject({ indicator: 'tentativas', city: 'Palmeira dos Índios' })
  })
  it('dá prioridade ao que as regras viram explicitamente', () => {
    const rules = parseQuestion('como está a criminalidade em Igaci em outubro?', reference)
    expect(rules.indicator).toBeNull()
    const fromAi = parsedFromAi(ai({ city: 'Belém', start: '2026-01-01', end: '2026-11-20', compare: 'none' }), reference)!
    const merged = mergeParsed(rules, fromAi, 'como está a criminalidade em Igaci em outubro?', reference)
    expect(merged).toMatchObject({ indicator: 'cvp', city: 'Igaci', range: { start: '2026-10-01', end: '2026-10-31' } })
  })
  it('compara mês civil com mês civil', () => {
    expect(periodBefore({ start: '2026-01-01', end: '2026-01-31' })).toEqual({ start: '2025-12-01', end: '2025-12-31' })
    expect(periodBefore({ start: '2025-01-01', end: '2025-12-31' })).toEqual({ start: '2024-01-01', end: '2024-12-31' })
  })
})

describe('sinônimos reconhecidos pelas regras', () => {
  it.each([
    ['como estão os assaltos em Igaci?', 'cvp'], ['quantos mataram em Belém este ano?', 'mvi-cad'],
    ['briga de casal no fim de semana', 'domestica'], ['teve paredão em Maribondo?', 'sossego'],
    ['quantos foragidos presos em outubro?', 'mandados'], ['tráfico em Palmeira dos Índios', 'drogas'],
    ['assalto à mão armada em Igaci', 'cvp'], ['tentativa de homicídio com faca', 'tentativas'],
  ])('"%s" → %s', (question, indicator) => {
    expect(parseQuestion(question, '2026-11-20').indicator).toBe(indicator)
  })
})
