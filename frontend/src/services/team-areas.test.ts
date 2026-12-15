import { describe, expect, it } from 'vitest'
import { bpmCities } from './report-model'
import { cityPatrolTeams, cityTeams, noFixedCity, teamAreaTable, teamCity } from './team-areas'

describe('guarnições por município', () => {
  it('liga cada RP à sua cidade, inclusive com grafia sem acento', () => {
    expect(cityPatrolTeams('Igaci')).toEqual(['RP 07'])
    expect(cityPatrolTeams('BELEM')).toEqual(['RP 04'])
    expect(cityPatrolTeams("Tanque D'arca")).toEqual(['RP 04'])
    expect(cityPatrolTeams('Palmeira dos Indios')).toEqual(['RP 01', 'RP 02'])
    expect(cityPatrolTeams('Minador do Negrão')).toEqual(['RP 08'])
    expect(cityTeams('Palmeira dos Índios')).toContain('RONDA COMUNITÁRIA')
    expect(cityTeams('Palmeira dos Índios')).not.toContain('PELOPES 01')
  })
  it('todo município do 10º BPM tem guarnição de área', () => {
    for (const city of bpmCities) expect(cityPatrolTeams(city).length).toBeGreaterThan(0)
  })
  it('PELOPES, táticos e nomes fora da escala ficam sem cidade fixa', () => {
    expect(teamCity('PELOPES 01')).toBe(noFixedCity)
    expect(teamCity('TÁTICO RURAL 01')).toBe(noFixedCity)
    expect(teamCity('TÁTICO URBANO')).toBe(noFixedCity)
    expect(teamCity('GERAL — FORÇA-TAREFA')).toBe(noFixedCity)
    expect(teamCity('RP 6')).toBe('Paulo Jacinto / Mar Vermelho')
    expect(teamCity('RONDA ESCOLAR 02')).toBe('Palmeira dos Índios')
  })
  it('quadro termina com a linha sem cidade fixa', () => {
    const table = teamAreaTable()
    expect(table).toHaveLength(bpmCities.length + 1)
    expect(table.at(-1)).toEqual([noFixedCity, 'PELOPES 01, TÁTICO RURAL 01, TÁTICO RURAL 02, TÁTICO URBANO'])
  })
})
