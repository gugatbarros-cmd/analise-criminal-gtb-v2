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
    expect(quickLoginLabel(status({ phase: 'importing', session_active: true }))).toBe('CAD: atualizando bases…')
    expect(quickLoginLabel(status({ phase: 'error', login_required: true }))).toBe('Renovar token do CAD')
  })
})

describe('validade do token do CAD', () => {
  it('avisa até quando o token vale', async () => {
    const { tokenNote } = await import('./CadAccess')
    expect(tokenNote(null)).toBe('')
    expect(tokenNote('data inválida')).toBe('')
    expect(tokenNote('2026-12-13T10:42')).toBe('Token do CAD válido até 13/12 às 10:42: para entrar basta o CPF, sem senha nem token.')
  })
})
