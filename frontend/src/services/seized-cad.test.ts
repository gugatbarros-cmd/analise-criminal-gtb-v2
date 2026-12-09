import { describe, expect, it } from 'vitest'
import type { CadSeizedRecord } from './api'
import { cadItemLabel, crossReference, occurrenceKey } from './seized-cad'
import { demoSeizedItems } from './seized-materials'

const record = (occurrence: string, date: string, extra: Partial<CadSeizedRecord> = {}): CadSeizedRecord => ({
  source: 'drogas', occurrence, occurrence_key: '', date, municipality: 'Igaci', category: 'Drogas',
  description: 'Maconha', quantity: '10 g', situation: 'Apreendida', ...extra,
})

describe('cruzamento CAD × planilha de depósitos', () => {
  it('compara números de ocorrência sem zeros à esquerda e sem acentos', () => {
    expect(occurrenceKey('0001234')).toBe('1234')
    expect(occurrenceKey('BO 1.234')).toBe('1234')
    expect(occurrenceKey('Ocorrência')).toBe('ocorrencia')
  })

  it('separa ocorrências só no CAD, só na planilha e nas duas', () => {
    const today = '2026-12-08'
    const items = demoSeizedItems(today).slice(0, 3)
    const [first, second] = items
    const result = crossReference(items, [
      record(`00${first.occurrence}`, first.occurrenceDate),
      record('5550001', '2026-11-30', { source: 'cad', category: 'Celular', description: 'Aparelho sintético' }),
    ], '2026-01-01', today)
    expect(result.both.map(match => match.sheet[0].id)).toEqual([first.id])
    expect(result.cadOnly.map(match => match.occurrence)).toEqual(['5550001'])
    expect(result.sheetOnly.some(match => match.sheet[0].id === second.id)).toBe(true)
  })

  it('ignora itens da planilha fora do período quando o CAD não leu a ocorrência', () => {
    const items = demoSeizedItems('2026-12-08')
    const result = crossReference(items, [], '2030-01-01', '2030-01-31')
    expect(result.sheetOnly).toEqual([])
  })

  it('descreve o bem do CAD com quantidade', () => {
    expect(cadItemLabel(record('1', '2026-12-01'))).toBe('Maconha (10 g)')
    expect(cadItemLabel(record('1', '2026-12-01', { category: 'Celular', description: 'Sintético', quantity: '' }))).toBe('Celular: Sintético')
  })
})
