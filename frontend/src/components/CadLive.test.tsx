import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { CadLive as CadLiveData } from '../services/api'
import { CadLive, liveSummary } from './CadLive'

const base: CadLiveData = {
  enabled: true, interval_minutes: 10, business_hours_only: true, business_hours: [7, 19], session_active: true, running: false,
  in_hours: true, day: '2026-12-08', last_poll: '2026-12-08T09:30:00', next_poll: '2026-12-08T09:40:00', message: '2 ocorrência(s) hoje.',
  error: '', last_new: 0, total: 2, new_count: 0, entries: [],
}

it('mostra controles do tempo real e do mapa do menu', () => {
  const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><CadLive /></QueryClientProvider>)
  expect(html).toContain('Ocorrências em tempo real')
  expect(html).toContain('Ligar tempo real')
  expect(html).toContain('Mapear menu do CAD')
  expect(html).toContain('<option value="10" selected="">10 minutos</option>')
})

it('resume o estado da leitura periódica', () => {
  expect(liveSummary({ ...base, enabled: false, message: 'Tempo real desligado.' })).toBe('Tempo real desligado.')
  expect(liveSummary({ ...base, session_active: false })).toContain('Aguardando a sessão do CAD')
  expect(liveSummary({ ...base, in_hours: false })).toContain('Fora do horário (7h às 19h)')
  expect(liveSummary(base)).toContain('Última leitura às')
})
