import { describe, expect, it } from 'vitest'
import type { CadStatus } from './api'
import { localDay, shouldRunCadAuto } from './cad-auto'

const status = (values: Partial<CadStatus>): CadStatus => ({
  phase: 'idle', message: '', progress: 0, session_active: false, result: null, ...values,
})

describe('verificação automática do CAD', () => {
  it('confere o token ao abrir o sistema, sem atrapalhar uma entrada em curso', () => {
    expect(shouldRunCadAuto(undefined, '2026-12-13', true)).toBe(true)
    expect(shouldRunCadAuto(status({}), '2026-12-13', true)).toBe(true)
    expect(shouldRunCadAuto(status({ phase: 'token' }), '2026-12-13', true)).toBe(false)
    expect(shouldRunCadAuto(status({ phase: 'opening' }), '2026-12-13', true)).toBe(false)
  })

  it('com a sessão aberta, atualiza uma vez por dia e não insiste depois de encerrada', () => {
    const open = status({ phase: 'ready', session_active: true, auto_day: '2026-12-12' })
    expect(shouldRunCadAuto(open, '2026-12-13', false)).toBe(true)
    expect(shouldRunCadAuto({ ...open, auto_day: '2026-12-13' }, '2026-12-13', false)).toBe(false)
    expect(shouldRunCadAuto({ ...open, phase: 'downloading' }, '2026-12-13', false)).toBe(false)
    expect(shouldRunCadAuto(status({ phase: 'idle' }), '2026-12-13', false)).toBe(false)
  })

  it('usa o dia local', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })
})
