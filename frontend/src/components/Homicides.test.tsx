import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { balance, CaseReview, Summary } from './Homicides'
import type { HomicideCase, HomicideFollowup, HomicidePerson } from '../services/api'

const person: HomicidePerson = { natural_key: 'k', row_hash: 'h', victim: 'Pessoa Fictícia', role: 'VITIMA', is_victim: true, can_confirm: true, death: '', age: '30', nature: 'HOMICÍDIO', category: 'Homicídio doloso',
  counted: false, reason: '', manual: false, decision: null, reviewer: null, reviewed_at: null, note: '', death_date: null }
const item: HomicideCase = { occurrence: '1000001', event_date: '2026-01-05', municipality: 'Igaci', nature: 'HOMICÍDIO', cad_natures: ['HOMICÍDIO'], status: 'sem_vitima', label: '', homicide: true, counted: 0, reconfirmed: 0,
  reasons: [], people: [person], unnamed: 0, neac: [], narratives: ['Relato sintético.'], dismissal: null }
const data = { year: 2026, homicides: 4, homicides_counted: 3, mvi_cad: 5, mvi_neac: 6, outside_homicide: 1, extra_victims: 1, reconfirmed: 2, pending: 1, months: [] } as unknown as HomicideFollowup
const render = (value: HomicideCase) => renderToStaticMarkup(<CaseReview item={value} busy={false} onDecide={() => undefined} />)

describe('conferência de homicídios', () => {
  it('explica como o total se forma', () => {
    expect(balance(data)).toBe('3 homicídios com vítima contada + 1 vítima a mais em ocorrência com mais de um morto + 1 vítima confirmada em ocorrência de outra natureza = 5 no MVI CAD')
    expect(renderToStaticMarkup(<Summary data={data} />)).toContain('1 homicídio(s) sem vítima contada')
  })
  it('exige referência para incluir e permite reconfirmar a já contada', () => {
    expect(render(item)).toMatch(/disabled=""[^>]*>Incluir no MVI</)
    const counted = render({ ...item, counted: 1, people: [{ ...person, counted: true, death: 'S' }] })
    expect(counted).toContain('Reconfirmar')
    expect(counted).not.toMatch(/disabled=""[^>]*>Reconfirmar</)
    expect(counted).toMatch(/disabled=""[^>]*>Retirar do MVI</)
    expect(counted).not.toContain('não é MVI')
  })
  it('sem pessoa no CAD, abre a inclusão à mão com o nome do NEAC', () => {
    const html = render({ ...item, people: [], neac: [{ victim: 'Vítima do NEAC', event_date: '2026-01-05', municipality: 'Igaci', status: 'provavel_sem_nome', label: 'Conferir' }] })
    expect(html).toMatch(/<details open=""/)
    expect(html).toContain('value="Vítima do NEAC"')
  })
})
