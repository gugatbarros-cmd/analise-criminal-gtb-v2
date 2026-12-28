import { describe, expect, it } from 'vitest'
import { countMessage, deathDate, evidenceNote } from './ImlCheck'
import type { ImlCheckItem } from '../services/api'

const item: ImlCheckItem = {
  natural_key: 'syn', row_hash: 'h', occurrence: 'CAD-SYN-1', victim: 'Pessoa Fictícia', event_date: '2026-01-06',
  municipality: 'Igaci', nature: 'Tentativa de homicídio', category: '', kind: 'tentativa', age: 25,
  verdict: 'tentativa_evoluiu', verdict_label: '', review: null, neac: null,
  iml: { checked_at: '2026-01-30T10:00:00', checked_by: 'admin', status: 'tentativa_com_obito', confidence: 'alta', summary: '',
    match: { cod_obito: 'SYN1/2026', data_obito: '2026-01-05', tipo_morte: 'Arma de Fogo', death: true }, entries: [], count: 1, truncated: false },
}

describe('confirmação de tentativa pela checagem IML', () => {
  it('monta a referência verificável com IML e NEAC', () => {
    const note = evidenceNote({ ...item, neac: { natural_key: 'n', occurrence: '', victim: 'Pessoa Fictícia', event_date: '2026-01-20', municipality: 'Igaci', category: 'Homicídio doloso', age: 25 } })
    expect(note).toBe('IML SYN1/2026: óbito em 05/01/2026 (Arma de Fogo); NEAC 20/01/2026 · Homicídio doloso · Igaci')
    expect(note.length).toBeGreaterThanOrEqual(12)
  })
  it('informa o novo total do MVI CAD', () => {
    expect(countMessage(2026, 2)).toBe('Decisão salva. MVI CAD em 2026: 2 vítimas.')
  })
  it('não informa óbito anterior à ocorrência', () => {
    expect(deathDate(item)).toBe('2026-01-06')
    expect(deathDate({ ...item, iml: null })).toBe('')
  })
})
