import { describe, expect, it } from 'vitest'
import { cadStep, localToday, periodRange, sourceFromFilename } from './import-helpers'

describe('importação', () => {
  it('reconhece a base pelo nome do arquivo exportado', () => {
    expect(sourceFromFilename('cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa (13).xls')).toBe('mvi_cad')
    expect(sourceFromFilename('10BPM_CVLI.MDX 2026.xls')).toBe('mvi_neac')
    expect(sourceFromFilename('cad_grid_droga_boletim.xls')).toBe('drogas')
    expect(sourceFromFilename('cad_grid_arma_boletim (2).xls')).toBe('armas')
    expect(sourceFromFilename('cad_grid_tb_ocor_consulta_com_cadastro.xls')).toBe('ocorrencias')
    expect(sourceFromFilename('Guarnições novembro.xlsx')).toBe('guarnicoes')
    expect(sourceFromFilename('planilha.xlsx')).toBeNull()
  })
  it('monta os intervalos prontos', () => {
    expect(periodRange('last7', '2026-12-04')).toEqual({ start: '2026-11-28', end: '2026-12-04' })
    expect(periodRange('month', '2026-12-04')).toEqual({ start: '2026-12-01', end: '2026-12-04' })
    expect(periodRange('lastMonth', '2026-12-04')).toEqual({ start: '2026-11-01', end: '2026-11-30' })
    expect(periodRange('lastMonth', '2026-03-15')).toEqual({ start: '2026-02-01', end: '2026-02-28' })
    expect(periodRange('last7', '2026-01-03')).toEqual({ start: '2025-12-28', end: '2026-01-03' })
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })
  it('mostra a etapa da importação do CAD', () => {
    expect([undefined, 'idle', 'token', 'downloading', 'importing', 'complete', 'error'].map(cadStep)).toEqual([0, 0, 1, 2, 3, 4, 0])
  })
})
