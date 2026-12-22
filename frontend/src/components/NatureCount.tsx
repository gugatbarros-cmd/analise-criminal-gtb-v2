import { useEffect, useMemo, useState } from 'react'

type Item = { name: string; total: number }

const STORAGE_KEY = 'gtb.ocorrencias.tiposDesmarcados'

/** Soma das naturezas marcadas; os tipos desmarcados ficam lembrados neste navegador. */
export function countSelected(items: Item[], unchecked: Set<string>): number {
  return items.reduce((sum, item) => (unchecked.has(item.name) ? sum : sum + item.total), 0)
}

function plain(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function loadUnchecked(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return new Set(Array.isArray(saved) ? saved.filter(value => typeof value === 'string') : [])
  } catch {
    return new Set()
  }
}

export function NatureCount({ items }: { items: Item[] }) {
  const [unchecked, setUnchecked] = useState<Set<string>>(() => (typeof localStorage === 'undefined' ? new Set() : loadUnchecked()))
  const [search, setSearch] = useState('')
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...unchecked]))
    } catch {
      /* navegador sem armazenamento: a escolha vale só nesta tela */
    }
  }, [unchecked])

  const total = useMemo(() => items.reduce((sum, item) => sum + item.total, 0), [items])
  const selected = useMemo(() => countSelected(items, unchecked), [items, unchecked])
  const selectedTypes = items.filter(item => !unchecked.has(item.name)).length
  const visible = search ? items.filter(item => plain(item.name).includes(plain(search))) : items

  const toggle = (name: string) =>
    setUnchecked(current => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  const setVisible = (checked: boolean) =>
    setUnchecked(current => {
      const next = new Set(current)
      for (const item of visible) {
        if (checked) next.delete(item.name)
        else next.add(item.name)
      }
      return next
    })

  return (
    <section className="panel nature-count" aria-label="Contagem por tipo de ocorrência">
      <div className="section-head">
        <h2>Contagem por tipo de ocorrência</h2>
        <span>Mesmo recorte dos cartões</span>
      </div>
      <div className="nature-count-totals">
        <div>
          <span>Total real</span>
          <strong>{total.toLocaleString('pt-BR')}</strong>
          <small>Todas as naturezas · {items.length} tipos</small>
        </div>
        <div className="is-selected">
          <span>Tipos marcados</span>
          <strong>{selected.toLocaleString('pt-BR')}</strong>
          <small>
            {selectedTypes} de {items.length} tipos
            {selected !== total ? ` · ${(total - selected).toLocaleString('pt-BR')} fora da contagem` : ''}
          </small>
        </div>
      </div>
      <div className="nature-count-tools">
        <input type="search" placeholder="Buscar tipo…" value={search} onChange={event => setSearch(event.target.value)} aria-label="Buscar tipo de ocorrência" />
        <button type="button" onClick={() => setVisible(true)}>
          Marcar {search ? 'os encontrados' : 'todos'}
        </button>
        <button type="button" onClick={() => setVisible(false)}>
          Desmarcar {search ? 'os encontrados' : 'todos'}
        </button>
      </div>
      <ul className="nature-count-list">
        {visible.map(item => (
          <li key={item.name}>
            <label>
              <input type="checkbox" checked={!unchecked.has(item.name)} onChange={() => toggle(item.name)} />
              <span>{item.name}</span>
              <b>{item.total.toLocaleString('pt-BR')}</b>
            </label>
          </li>
        ))}
        {!visible.length && <li className="muted">Nenhum tipo encontrado.</li>}
      </ul>
    </section>
  )
}
