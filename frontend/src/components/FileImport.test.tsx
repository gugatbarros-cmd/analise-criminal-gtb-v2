import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ImportOverview, importAge } from './FileImport'

it('mostra a situação de cada base pela data da última importação', () => {
  const now = new Date(2026, 11, 20, 10)
  expect(importAge('2026-12-20 08:00:00', now)).toEqual({ date: '20/12/2026', days: 0 })
  expect(importAge('2026-11-30T10:00:00', now)).toEqual({ date: '30/11/2026', days: 20 })
  expect(importAge(null, now)).toBeNull()
  const html = renderToStaticMarkup(<ImportOverview sources={['drogas', 'armas']} labels={{ mvi_cad: 'MVI CAD', mvi_neac: 'MVI NEAC', ocorrencias: 'Ocorrências', armas: 'Armas', drogas: 'Drogas', guarnicoes: 'Guarnições' }}
    lastImportedAt={{ drogas: '2020-01-01 10:00:00', armas: null }} />)
  expect(html).toContain('import-base base-stale')
  expect(html).toContain('Importado em 01/01/2020')
  expect(html).toContain('import-base base-missing')
})
