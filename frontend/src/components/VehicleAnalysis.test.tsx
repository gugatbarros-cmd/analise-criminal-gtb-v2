import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { VehicleAnalysis } from './VehicleAnalysis'

function render(vehicles?: { recovered: number; seized: number; total: number }) {
  const client = new QueryClient()
  client.setQueryData(['operational-analysis', 'Veiculos', 2026, undefined], {
    total: 3, monthly: [], municipalities: [{ name: 'Igaci', total: 3 }], natures: [], vehicles,
    outcomes: [{ status: 'recuperado', label: 'Recuperado de roubo ou furto', total: 1 }, { status: 'conferir', label: 'A conferir', total: 7 }],
    seizure_reasons: [{ name: 'Infração de trânsito', total: 3 }], vehicle_types: [],
    vehicle_monthly: [{ period: '2026-02', recovered: 1, seized: 3 }],
  })
  client.setQueryData(['records', 'ocorrencias', 'Veiculos', 1, 2026, undefined], { total: 1, page: 1, size: 20, items: [
    { natural_key: 'x', event_date: '2026-02-10', occurrence: '1', municipality: 'Igaci', nature: 'ABORDAGEM',
      action_evidence: 'Apreendido ou recolhido · Infração de trânsito · Trecho: a moto foi recolhida' }] })
  return renderToStaticMarkup(<QueryClientProvider client={client}><VehicleAnalysis year={2026} /></QueryClientProvider>)
}

it('mostra os totais, o que falta conferir e o trecho do relato', () => {
  const html = render({ recovered: 1, seized: 3, total: 4 })
  expect(html).toContain('<strong>4</strong><small>em 3 ocorrência(s)</small>')
  expect(html).toContain('<strong>7</strong><small>ocorrências fora do total</small>')
  expect(html).toContain('02/2026')
  expect(html).toContain('<td>a moto foi recolhida</td>')
})

it('avisa quando a cópia online é anterior ao indicador', () => {
  expect(render()).toContain('ainda não traz os veículos')
})
