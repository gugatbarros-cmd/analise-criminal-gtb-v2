import { describe, expect, it } from 'vitest'
import type { CadLive } from '../services/api'
import { tickerState, tickerText } from './CadTicker'

const live = (values: Partial<CadLive>): CadLive => ({
  enabled: true, interval_minutes: 10, business_hours_only: true, business_hours: [7, 19], session_active: true, running: false,
  in_hours: true, day: '2026-12-09', last_poll: '2026-12-09T10:00:00', next_poll: null, message: '', error: '', last_new: 0,
  total: 0, new_count: 0, entries: [], ...values,
})

describe('faixa do CAD no dashboard', () => {
  it('mostra o estado da leitura', () => {
    expect(tickerState(undefined, true).tone).toBe('error')
    expect(tickerState(live({ enabled: false }), false).label).toBe('CAD TEMPO REAL DESLIGADO')
    expect(tickerState(live({ session_active: false }), false).label).toBe('AGUARDANDO LOGIN NO CAD')
    expect(tickerState(live({ in_hours: false }), false).tone).toBe('wait')
    expect(tickerState(live({ error: 'falhou' }), false).tone).toBe('error')
    expect(tickerState(live({}), false)).toMatchObject({ tone: 'on' })
  })
  it('resume a ocorrência com a situação', () => {
    expect(tickerText({ occurrence: 'SYN-1', date: '09/12/2026', time: '10:15', nature: 'Roubo', municipality: 'Igaci',
      neighborhood: 'Centro', status: 'Em atendimento', team: 'VTR 01', first_seen: '', new: true }))
      .toBe('NOVA · 10:15 · Roubo · Igaci / Centro · Situação: Em atendimento · Guarnição: VTR 01')
  })
})
