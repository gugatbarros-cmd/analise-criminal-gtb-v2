import { describe, expect, it } from 'vitest'
import type { CadLiveEntry } from './api'
import { alertText, freshEntries } from './cad-alerts'

const entry = (occurrence: string, values: Partial<CadLiveEntry> = {}): CadLiveEntry => ({
  occurrence, date: '2026-12-09', time: '10:15', nature: 'Roubo', municipality: 'Igaci', neighborhood: 'Centro',
  status: '', team: '', first_seen: '', new: true, ...values,
})

describe('avisos do CAD ao vivo', () => {
  it('não avisa na primeira leitura e avisa cada nova só uma vez', () => {
    const first = freshEntries(null, [entry('A'), entry('B', { new: false })])
    expect(first.fresh).toEqual([])
    const second = freshEntries(first.seen, [entry('A'), entry('C')])
    expect(second.fresh.map(item => item.occurrence)).toEqual(['C'])
    expect(freshEntries(second.seen, [entry('A'), entry('C')]).fresh).toEqual([])
  })
  it('resume as ocorrências no texto da notificação', () => {
    expect(alertText([entry('A')])).toEqual({ title: 'GTB · Nova ocorrência no CAD', body: '10:15 · Roubo · Igaci / Centro' })
    const many = alertText(['A', 'B', 'C', 'D'].map(id => entry(id)))
    expect(many.title).toBe('GTB · 4 novas ocorrências no CAD')
    expect(many.body.split('\n')).toHaveLength(4)
  })
})
