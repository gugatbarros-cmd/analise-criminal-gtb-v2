import { describe, expect, it } from 'vitest'
import { scrollToTarget } from './navigation-scroll'

function fakes(ids: string[]) {
  const scrolled: string[] = []
  const element = (id: string) => ({ id, setAttribute: () => {}, focus: () => {}, scrollIntoView: () => scrolled.push(id) })
  const listeners = new Map<string, () => void>()
  const pending: (() => void)[] = []
  const doc = {
    getElementById: (id: string) => ids.includes(id) ? element(id) : null,
    querySelector: () => element('conteudo'),
  }
  const win = {
    addEventListener: (name: string, handler: () => void) => { listeners.set(name, handler) },
    removeEventListener: (name: string) => { listeners.delete(name) },
    requestAnimationFrame: (callback: () => void) => { pending.push(callback); return pending.length },
    cancelAnimationFrame: () => {},
    setTimeout: (callback: () => void) => { pending.push(callback); return pending.length },
    clearTimeout: () => {},
  }
  const run = () => { while (pending.length) pending.shift()!() }
  return { doc: doc as never, win: win as never, scrolled, listeners, run }
}

describe('navegação direta', () => {
  it('vai direto à área do indicador e insiste enquanto a tela carrega', () => {
    const { doc, win, scrolled, run } = fakes(['drogas'])
    scrollToTarget('drogas', doc, win)
    run()
    expect(scrolled).toEqual(['drogas', 'drogas', 'drogas', 'drogas'])
  })
  it('sem área própria, abre no início do conteúdo', () => {
    const { doc, win, scrolled, run } = fakes([])
    scrollToTarget('importacoes', doc, win)
    run()
    expect(new Set(scrolled)).toEqual(new Set(['conteudo']))
  })
  it('para de reposicionar quando o usuário rola ou quando é cancelado', () => {
    const first = fakes(['tco'])
    scrollToTarget('tco', first.doc, first.win)
    first.listeners.get('wheel')!()
    first.run()
    expect(first.scrolled).toEqual([])
    const second = fakes(['tco'])
    scrollToTarget('tco', second.doc, second.win)()
    second.run()
    expect(second.scrolled).toEqual([])
  })
})
