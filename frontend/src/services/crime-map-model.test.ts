import { describe, expect, it } from 'vitest'
import { clusterFacts, clusterText, hasExactCoordinates, layerTotals, mapFacts, mapSignal, mapTotals, municipalityPoints, placeFacts } from './crime-map-model'
import { publicStreet } from './street-geocode'
import type { ComparisonFact } from './comparison-model'

const fact = (values: Partial<ComparisonFact>): ComparisonFact => ({
  source: 'ocorrencias', date: '2026-05-01', city: 'Igaci', nature: 'Roubo', category: '', eligible: true,
  indicators: [], teamGroup: '', records: 1, units: 0, grams: 0, weighted: 0, points: 0, ...values,
})

describe('mapa criminal', () => {
  it('separa MVI NEAC de crimes, descarta município externo e não duplica um registro em camadas', () => {
    const facts = mapFacts([
      fact({ source: 'mvi_neac', records: 2 }),
      fact({ source: 'mvi_cad', records: 1, address: 'Rua Sintética, Centro', latitude: -9.5369, longitude: -36.6338 }),
      fact({ indicators: ['CVP', 'Doméstica'], records: 3 }),
      fact({ indicators: ['Tentativa de homicídio'] }),
      fact({ city: 'Maceió', records: 9 }),
      fact({ eligible: false, records: 8 }),
    ])
    expect(facts.map(item => item.layer)).toEqual(['mvi', 'cad', 'cvp', 'tentativas'])
    expect(facts[1]).toMatchObject({ address: 'Rua Sintética, Centro', latitude: -9.5369, longitude: -36.6338 })
    expect(mapTotals(facts)[0]).toMatchObject({ city: 'Igaci', total: 7, byLayer: { mvi: 2, cad: 1, cvp: 3, tentativas: 1 } })
  })

  it('só projeta uma tendência quando há histórico e volume mínimos', () => {
    const scarce = mapFacts([fact({ date: '2026-05-01', records: 2 })])
    expect(mapSignal(scarce, '2026-06-01').estimate).toBeNull()
    const history = mapFacts([fact({ date: '2026-01-01', records: 8 }), fact({ date: '2026-05-01', records: 12 })])
    expect(mapSignal(history, '2026-06-01')).toMatchObject({ recent: 12, previous: 8, estimate: 4, trend: 'Em alta' })
  })

  it('valida coordenadas na região e retira o número antes da busca pela rua', () => {
    const facts = mapFacts([
      fact({ source: 'mvi_cad', latitude: -9.5369, longitude: -36.6338, street: 'Rua 15 de Novembro' }),
      fact({ source: 'mvi_cad', latitude: -9.4057, longitude: -35.6328, street: 'Rua Exemplo, 123' }),
    ])
    expect(hasExactCoordinates(facts[0])).toBe(true)
    expect(hasExactCoordinates(facts[1])).toBe(false)
    expect(publicStreet('Rua 15 de Novembro, 123')).toBe('Rua 15 de Novembro')
    expect(publicStreet('Rua Sintética 123-A')).toBe('Rua Sintética')
  })

  it('usa pontos individuais também para CVP e MVI NEAC', () => {
    const facts = mapFacts([
      fact({ indicators: ['CVP'], street: 'Rua Teste', latitude: -9.5369, longitude: -36.6338 }),
      fact({ source: 'mvi_neac', street: 'Rua Exemplo', latitude: -9.5368, longitude: -36.6337 }),
    ])
    expect(facts.map(item => item.layer)).toEqual(['cvp', 'mvi'])
    expect(facts.every(hasExactCoordinates)).toBe(true)
    expect(facts[0].indicators).toEqual(['CVP'])
  })

  it('dá um ponto próprio a cada MVI, aproximando pela rua, pelo bairro ou pelo município', () => {
    const facts = mapFacts([
      fact({ street: 'Rua Sintética', neighborhood: 'Bairro Teste', latitude: -9.5300, longitude: -36.6300 }),
      fact({ street: 'Rua Outra', neighborhood: 'Bairro Teste', latitude: -9.5400, longitude: -36.6400 }),
      fact({ source: 'mvi_cad', street: 'Rua Sintética', latitude: -9.5369, longitude: -36.6338 }),
      fact({ source: 'mvi_cad', street: 'Rua Sintética' }),
      fact({ source: 'mvi_neac', street: 'Rua Desconhecida', neighborhood: 'Bairro Teste' }),
      fact({ source: 'mvi_neac' }),
      fact({ source: 'mvi_neac' }),
    ])
    const placed = placeFacts(facts, facts).filter(item => item.layer !== 'outros')
    expect(placed.map(item => item.precision)).toEqual(['exact', 'street', 'neighborhood', 'municipality', 'municipality'])
    expect(placed[0].point).toEqual([-9.5369, -36.6338])
    const street = placed[1].point, neighborhood = placed[2].point
    expect(Math.abs(street[0] - (-9.5300 - 9.5369) / 2)).toBeLessThan(0.001)
    expect(Math.abs(neighborhood[0] - -9.535)).toBeLessThan(0.002)
    const center = municipalityPoints.Igaci
    expect(placed[3].point).not.toEqual(placed[4].point)
    expect(Math.abs(placed[3].point[0] - center[0])).toBeLessThan(0.01)
  })

  it('marca todos os indicadores: drogas, armas, TCO e mandados também ganham ponto', () => {
    const facts = mapFacts([
      fact({ indicators: ['TCO'], street: 'Rua Sintética', latitude: -9.5300, longitude: -36.6300 }),
      fact({ indicators: ['Mandado:cumprido'], street: 'Rua Sintética' }),
      fact({ source: 'drogas', category: 'Maconha', latitude: -9.5310, longitude: -36.6310, linked: true }),
      fact({ source: 'armas', category: 'Revólver' }),
    ])
    expect(facts.map(item => item.layer)).toEqual(['tco', 'mandados', 'drogas', 'armas'])
    expect(facts[2]).toMatchObject({ linked: true, nature: 'Maconha' })
    const placed = placeFacts(facts, facts)
    expect(placed.map(item => item.precision)).toEqual(['exact', 'street', 'exact', 'municipality'])
    expect(mapTotals(facts)[0].byLayer).toMatchObject({ tco: 1, mandados: 1, drogas: 1, armas: 1, cvp: 0 })
  })

  it('agrupa pontos próximos na tela e deixa sozinho o ponto isolado', () => {
    const facts = mapFacts([
      fact({ indicators: ['CVP'], latitude: -9.5300, longitude: -36.6300, records: 2 }),
      fact({ latitude: -9.5301, longitude: -36.6301 }),
      fact({ latitude: -9.5302, longitude: -36.6302 }),
      fact({ latitude: -9.4100, longitude: -36.6300 }),
    ])
    const placed = placeFacts(facts, facts)
    // Projeção simples: 1 grau = 1000 pixels; os três primeiros caem na mesma célula de 56 px.
    const { singles, clusters } = clusterFacts(placed, point => [point[1] * 1000, -point[0] * 1000])
    expect(singles).toHaveLength(1)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toMatchObject({ count: 4, dominant: 'cvp', byLayer: { cvp: 2, outros: 2 } })
    expect(clusterText(clusters[0])).toBe('4 registro(s) · CVP 2 · Outras ocorrências 2 · clique para aproximar')
    expect(layerTotals(facts)).toMatchObject({ cvp: 2, outros: 3, mvi: 0 })
  })
})
