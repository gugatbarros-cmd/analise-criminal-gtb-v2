import { afterEach, describe, expect, it, vi } from 'vitest'
import { autoUpdateHint, getPublishedVersion, IDLE_RELOAD_MINUTES, isNewerVersion, staleInterfaceAfterReload } from './version-update'

afterEach(() => vi.unstubAllGlobals())

describe('indicador de atualização', () => {
  it('não recarrega de novo quando a interface continua antiga após recarregar', () => {
    const base = 'http://127.0.0.1:8000/'
    expect(staleInterfaceAfterReload('0.1.127', base, '0.1.123')).toBe(false)
    expect(staleInterfaceAfterReload('0.1.127', base + '?appVersion=0.1.127', '0.1.123')).toBe(true)
    expect(staleInterfaceAfterReload('0.1.127', base + '?appVersion=0.1.126', '0.1.123')).toBe(false)
    expect(staleInterfaceAfterReload('0.1.127', base + '?appVersion=0.1.127', '0.1.127')).toBe(false)
  })

  it('compara componentes da versão numericamente', () => {
    expect(isNewerVersion('0.1.95', '0.1.94')).toBe(true)
    expect(isNewerVersion('0.2.0', '0.1.94')).toBe(true)
    expect(isNewerVersion('0.1.9', '0.1.94')).toBe(false)
    expect(isNewerVersion('0.1.94', '0.1.94')).toBe(false)
    expect(isNewerVersion('versão desconhecida', '0.1.94')).toBe(false)
  })

  it('consulta manifesto sem cache e valida a versão publicada', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '0.1.95' }) })
    vi.stubGlobal('fetch', request)
    await expect(getPublishedVersion()).resolves.toBe('0.1.95')
    expect(request.mock.calls[0][1]).toEqual({ cache: 'no-store' })
    expect(String(request.mock.calls[0][0])).toContain('checked=')
  })
})

describe('uso do sistema para a atualização automática', () => {
  it('avisa o aplicativo local no máximo uma vez por minuto', async () => {
    const { noteInteraction, millisecondsSinceInteraction } = await import('./version-update')
    const calls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => 'token-sintetico' })
    vi.stubGlobal('fetch', (url: string) => { calls.push(url); return Promise.resolve(new Response('{}')) })
    const start = 10_000_000
    expect(noteInteraction(start)).toBe(true)
    expect(noteInteraction(start + 30_000)).toBe(false)
    expect(noteInteraction(start + 61_000)).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain('/system/activity')
    expect(millisecondsSinceInteraction(start + 61_000 + 5_000)).toBe(5_000)
  })
})

describe('estado da instalação automática', () => {
  const base = { enabled: true, pending_version: '0.1.126', idle_minutes_required: 3, seconds_until_install: 150, installing: false }
  it('informa o download antecipado e a espera curta sem uso', () => {
    expect(autoUpdateHint({ ...base, download: { phase: 'downloading', progress: 40 } })).toBe('Baixando em segundo plano: 40% Instala e reinicia sozinho após 3 minutos sem uso.')
    expect(autoUpdateHint({ ...base, seconds_until_install: 30, download: { phase: 'ready', progress: 100 } })).toBe('Instalador já baixado e conferido. Instala e reinicia sozinho após cerca de 1 minuto sem uso.')
    expect(autoUpdateHint({ ...base, overdue: true })).toContain('prazo máximo atingido')
    expect(autoUpdateHint({ ...base, install_requested: true })).toContain('Instalação pedida')
    expect(IDLE_RELOAD_MINUTES).toBe(3)
  })
})
