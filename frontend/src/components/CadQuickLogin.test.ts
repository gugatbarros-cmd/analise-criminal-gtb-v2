import { describe, expect, it } from 'vitest'
import type { CadStatus } from '../services/api'
import { quickLoginLabel } from './CadQuickLogin'

const status = (values: Partial<CadStatus>): CadStatus => ({
  phase: 'idle', message: '', progress: 0, session_active: false, result: null, ...values,
})

describe('atalho de login do CAD no dashboard', () => {
  it('mostra a situação da sessão no botão', () => {
    expect(quickLoginLabel(undefined)).toBe('Entrar no CAD')
    expect(quickLoginLabel(status({}))).toBe('Entrar no CAD')
    expect(quickLoginLabel(status({ phase: 'opening' }))).toBe('Entrando no CAD…')
    expect(quickLoginLabel(status({ phase: 'token' }))).toBe('Informar token do CAD')
    expect(quickLoginLabel(status({ phase: 'ready', session_active: true }))).toBe('CAD conectado')
    expect(quickLoginLabel(status({ phase: 'error' }))).toBe('Entrar no CAD')
  })
})
