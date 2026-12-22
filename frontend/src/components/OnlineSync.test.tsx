import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BehindTable, dayLabel } from './OnlineSync'

describe('conferência entre máquinas', () => {
  it('mostra o que o site tem a mais que este computador', () => {
    const html = renderToStaticMarkup(<BehindTable machine="PC-SINTETICO-A" behind={[{
      source: 'ocorrencias', label: 'Ocorrências',
      remote: { records: 7249, last_event: '2026-12-22', last_import: null },
      local: { records: 7100, last_event: '2026-12-20', last_import: null },
    }]} />)
    expect(html).toContain('publicadas por PC-SINTETICO-A')
    expect(html).toContain('até 22/12/2026 · 7.249 registros')
    expect(html).toContain('até 20/12/2026 · 7.100 registros')
    expect(dayLabel(null)).toBe('sem dados')
  })
})
