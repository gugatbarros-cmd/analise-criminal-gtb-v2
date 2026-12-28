import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CaseData, changesMvi, DecisionForm } from './ImlCaseReview'
import type { ImlCheckItem } from '../services/api'

const attempt: ImlCheckItem = {
  natural_key: 'syn', row_hash: 'h', occurrence: 'CAD-SYN-1', victim: 'Pessoa Fictícia', event_date: '2026-01-06', municipality: 'Igaci',
  nature: 'Tentativa de homicídio', category: '', kind: 'tentativa', age: 25, verdict: 'tentativa_sem_obito', verdict_label: '', review: null, manual: null, neac: null, iml: null,
}
const form = (item: ImlCheckItem, note = '') => renderToStaticMarkup(<DecisionForm item={item} initialNote={note} initialDeathDate="" busy={false} onDecide={() => undefined} />)

describe('conferência manual do óbito', () => {
  it('mostra relato, origem, dados e demais pessoas', () => {
    const html = renderToStaticMarkup(<CaseData detail={{ natural_key: 'syn', row_hash: 'h', reason: '', narratives: [{ source: 'MVI CAD', text: 'Vítima morreu no hospital.', death_signal: true }],
      people: [{ name: 'Autor Fictício', role: 'Autor', age: 41, death: '' }], highlights: [{ label: 'Bairro', value: 'Centro' }], fields: [] }} />)
    for (const text of ['Relato · MVI CAD', 'Vítima morreu no hospital.', 'menciona morte', 'Autor Fictício · Autor · 41 anos', 'Centro']) expect(html).toContain(text)
  })
  it('exige referência para a tentativa e permite confirmar sem NEAC', () => {
    expect(form(attempt)).toMatch(/disabled=""[^>]*>Confirmar óbito/)
    const ready = form(attempt, 'Informação do hospital')
    expect(ready).not.toMatch(/disabled=""[^>]*>Confirmar óbito/)
    expect(ready).toContain('inclui a vítima na contagem')
  })
  it('MVI já contado recebe só a conferência, sem alterar a contagem', () => {
    const mvi: ImlCheckItem = { ...attempt, kind: 'mvi', verdict: 'mvi_nao_confirmado' }
    expect(changesMvi(mvi)).toBe(false)
    expect(form(mvi)).toContain('não altera a contagem')
    expect(form(mvi)).not.toMatch(/disabled=""[^>]*>Confirmar óbito/)
  })
  it('caso conferido mostra a referência e pode ser reaberto', () => {
    const html = form({ ...attempt, review: 'confirmed', manual: { decision: 'confirmed', category: 'Homicídio doloso', note: 'Laudo sintético', death_date: '2026-01-09', reviewer: 'admin', reviewed_at: '2026-01-10 10:00:00', origin: 'revisao' } })
    for (const text of ['Óbito confirmado por admin em 10/01/2026', 'óbito em 09/01/2026', 'Laudo sintético', 'Reabrir conferência']) expect(html).toContain(text)
  })
})
