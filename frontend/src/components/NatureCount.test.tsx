import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NatureCount, countSelected } from './NatureCount'

const items = [
  { name: 'PERTURBAÇÃO DO SOSSEGO SINTÉTICA', total: 10 },
  { name: 'APOIO AO JUDICIÁRIO/FISCALIZAÇÃO DE MEDIDA PROTETIVA', total: 4 },
  { name: 'ROUBO SINTÉTICO', total: 1 },
]

describe('contagem por tipo de ocorrência', () => {
  it('soma só os tipos marcados', () => {
    expect(countSelected(items, new Set())).toBe(15)
    expect(countSelected(items, new Set(['APOIO AO JUDICIÁRIO/FISCALIZAÇÃO DE MEDIDA PROTETIVA']))).toBe(11)
  })

  it('mostra o total real e cada tipo com caixa de marcar', () => {
    const html = renderToStaticMarkup(<NatureCount items={items} />)
    expect(html).toContain('Total real')
    expect(html).toContain('15')
    expect(html).toContain('3 de 3 tipos')
    expect(html.match(/type="checkbox"/g)).toHaveLength(3)
  })
})
