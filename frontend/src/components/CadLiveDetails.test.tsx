import { describe, expect, it } from 'vitest'
import type { CadLiveEntry } from '../services/api'
import { countBy, hourly, isClosed } from './CadLiveDetails'

const entry = (values: Partial<CadLiveEntry>): CadLiveEntry => ({
  occurrence: 'SYN-1', date: '2026-12-09', time: '10:15', nature: 'Roubo', municipality: 'Igaci', neighborhood: 'Centro',
  status: '', team: '', first_seen: '', new: false, ...values,
})

describe('tela CAD ao vivo', () => {
  it('separa ocorrências em aberto e encerradas', () => {
    expect(isClosed(entry({ status: 'Em atendimento' }))).toBe(false)
    expect(isClosed(entry({ status: 'Encerrada' }))).toBe(true)
    expect(isClosed(entry({ closed_at: '2026-12-09 11:00' }))).toBe(true)
  })
  it('conta por campo e por hora', () => {
    const rows = [entry({}), entry({ municipality: 'Belém', time: '10:40' }), entry({ municipality: '', time: '23:05' })]
    expect(countBy(rows, row => row.municipality)).toEqual([['Belém', 1], ['Igaci', 1], ['Não informado', 1]])
    const hours = hourly(rows)
    expect(hours[10]).toBe(2)
    expect(hours[23]).toBe(1)
  })
})
