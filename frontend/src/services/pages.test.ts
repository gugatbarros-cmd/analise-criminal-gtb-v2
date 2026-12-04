import { expect, it } from 'vitest'
import { areaForTarget, pageForTarget, pagesWithoutFilters } from './pages'

it('cada item do menu abre a própria tela', () => {
  expect(pageForTarget('')).toBe('dashboard')
  expect(pageForTarget('indicadores')).toBe('dashboard')
  expect(pageForTarget('mvi-cad')).toBe('mvi')
  expect(pageForTarget('mvi-neac')).toBe('mvi')
  expect(pageForTarget('operacoes')).toBe('mandados')
  expect(pageForTarget('importacoes')).toBe('importacoes')
  expect(pageForTarget('mapa-criminal')).toBe('mapa-criminal')
  expect(pageForTarget('boletim-semanal')).toBe('inteligencia')
  expect(pageForTarget('metas-indicadores')).toBe('inteligencia')
  expect(pageForTarget('painel-tv')).toBe('painel-tv')
  expect(pagesWithoutFilters.has('importacoes')).toBe(true)
  expect(pagesWithoutFilters.has('cvp')).toBe(false)
})

it('cada item do menu abre direto na sua área', () => {
  expect(areaForTarget('drogas')).toBe('drogas')
  expect(areaForTarget('tco')).toBe('tco')
  expect(areaForTarget('mvi-neac')).toBe('mvi-neac')
  expect(areaForTarget('boletim-semanal')).toBe('inteligencia')
})
