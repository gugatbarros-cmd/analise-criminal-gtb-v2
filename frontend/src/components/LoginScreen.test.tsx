import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AccessConfirmed, CONFIRM_MS, CONFIRM_REDUCED_MS, welcomeName } from './LoginScreen'

describe('confirmação de acesso', () => {
  it('mostra a confirmação animada com o nome do usuário', () => {
    const html = renderToStaticMarkup(<AccessConfirmed name="analista" />)
    expect(html).toContain('role="status"')
    expect(html).toContain('Acesso confirmado')
    expect(html).toContain('Bem-vindo, analista')
    expect(html).toContain('auth-confirm-check')
    expect(renderToStaticMarkup(<AccessConfirmed name="admin" setup />)).toContain('Conta criada')
  })

  it('usa só a parte do e-mail antes do @ e mantém a espera curta para ver a animação', () => {
    expect(welcomeName('fulano.sintetico@exemplo.com')).toBe('fulano.sintetico')
    expect(welcomeName('analista')).toBe('analista')
    expect(CONFIRM_MS).toBeLessThanOrEqual(3000)
    expect(CONFIRM_REDUCED_MS).toBeLessThan(CONFIRM_MS)
  })
})
