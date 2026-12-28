import { describe, expect, it } from 'vitest'
import { evolutionNoteHtml, evolutionNoteText, evolvedCases, initials } from './evolution-note'
import type { ImlCheckItem } from './api'

const base: ImlCheckItem = {
  natural_key: 'a', row_hash: 'h', occurrence: 'CAD-SYN-1', victim: 'Joana Ribeiro da Lima', event_date: '2026-01-06',
  municipality: 'Igaci', nature: 'Tentativa de homicídio', category: '', kind: 'tentativa', age: 25, verdict: 'tentativa_evoluiu',
  verdict_label: '', review: null, neac: { natural_key: 'n', occurrence: '', victim: 'Joana Ribeiro da Lima', event_date: '2026-01-20', municipality: 'Igaci', category: 'Homicídio doloso', age: 25 },
  iml: { checked_at: '', checked_by: 'admin', status: 'tentativa_com_obito', confidence: 'alta', summary: '', entries: [], count: 1, truncated: false,
    match: { cod_obito: 'SYN1/2026', data_obito: '2026-01-20', tipo_morte: '<Arma de Fogo>', death: true } },
}

describe('nota de evolução de tentativas', () => {
  it('lista só as tentativas que evoluíram, com data e dias após o fato', () => {
    const cases = evolvedCases({ items: [base, { ...base, natural_key: 'b', verdict: 'tentativa_sem_obito' }, { ...base, natural_key: 'c', kind: 'mvi' }] })
    expect(cases).toHaveLength(1)
    expect(cases[0]).toMatchObject({ deathDate: '2026-01-20', daysAfter: 14, imlCode: 'SYN1/2026', confirmed: false })
  })
  it('oculta nomes por iniciais e escapa o HTML', () => {
    expect(initials('Joana Ribeiro da Lima')).toBe('J. R. L.')
    const cases = evolvedCases({ items: [base] })
    const options = { start: '2026-01-01', end: '2026-01-31', issued: '2026-02-01', hideNames: true }
    const text = evolutionNoteText(cases, options)
    expect(text).toContain('1 vítima(s)')
    expect(text).toContain('Vítima: J. R. L., 25 anos')
    expect(text).toContain('Óbito: 20/01/2026 (14 dia(s) após o fato)')
    expect(text).not.toContain('Joana')
    expect(evolutionNoteText(cases, { ...options, hideNames: false })).toContain('Joana Ribeiro da Lima')
    const html = evolutionNoteHtml(cases, options)
    expect(html).toContain('&lt;Arma de Fogo&gt;')
    expect(html).not.toContain('<Arma')
  })
})

describe('nota com conferência manual', () => {
  const options = { start: '2026-01-01', end: '2026-01-31', issued: '2026-02-01', hideNames: true }
  const manual = { decision: 'confirmed' as const, category: 'Homicídio doloso', note: 'Hospital informou Joana', death_date: '2026-01-09', reviewer: 'admin', reviewed_at: '', origin: 'revisao' as const }
  it('inclui a tentativa confirmada à mão sem expor a referência digitada', () => {
    const cases = evolvedCases({ items: [{ ...base, verdict: 'confirmado_manual', review: 'confirmed', manual, neac: null, iml: null }] })
    const text = evolutionNoteText(cases, options)
    expect(text).toContain('Óbito: 09/01/2026 (3 dia(s) após o fato) — conferência manual do analista')
    expect(text).toContain('incluída após confirmação')
    expect(text).not.toContain('Hospital')
    expect(evolutionNoteText(evolvedCases({ items: [base] }), options)).not.toContain('manual')
  })
  it('deixa fora a tentativa descartada na conferência', () => {
    expect(evolvedCases({ items: [{ ...base, review: 'rejected' }] })).toHaveLength(0)
  })
})
