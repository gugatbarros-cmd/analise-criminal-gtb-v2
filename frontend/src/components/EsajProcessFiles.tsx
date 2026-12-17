import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { askEsajProcess, fetchEsajMovementDocument, openEsajDocument, searchEsajWithAi, type EsajDocument, type EsajListName, type EsajMovement, type EsajProcess } from '../services/api'
import { esajSearchUrl } from '../services/esaj'

const docLabels: Record<string, string> = { destruicao: 'Folha do pedido', restituicao: 'Termo de restituição', avulso: 'Folha' }

/** Links para abrir o processo e os autos (pasta digital) no eSAJ, no navegador onde o usuário já entrou. */
export function EsajLinks({ item }: { item: Pick<EsajProcess, 'numero' | 'url' | 'pasta_digital'> }) {
  return <span className="esaj-links">
    <a href={item.url || esajSearchUrl(item.numero)} target="_blank" rel="noreferrer noopener">Abrir processo no eSAJ</a>
    {item.pasta_digital && <a href={item.pasta_digital} target="_blank" rel="noreferrer noopener">Abrir autos (pasta digital)</a>}
    <small className="muted">abre no navegador; é preciso estar logado no eSAJ nele</small>
  </span>
}

/** Selo do termo de restituição ou devolução de material, com a movimentação mais recente. */
export function RestitutionBadge({ item, detail = true }: { item: Pick<EsajProcess, 'restituicao' | 'movimentos_restituicao'>; detail?: boolean }) {
  const hit = item.movimentos_restituicao?.[0]
  if (!item.restituicao) return null
  return <><span className="esaj-badge esaj-badge-return" title={hit?.descricao}>Termo de restituição/devolução</span>
    {detail && hit && <small>{hit.data} · {hit.descricao}</small>}</>
}

/** Folhas já guardadas no GTB (pedido de destruição, termo de restituição e folhas abertas sob demanda). */
export function DocumentButtons({ list, item }: { list: EsajListName; item: Pick<EsajProcess, 'numero' | 'pedido_destruicao' | 'restituicao' | 'documentos'> }) {
  const [error, setError] = useState('')
  const docs = item.documentos || []
  if (!docs.length) return item.pedido_destruicao || item.restituicao ? <small className="muted">Sem folha guardada no GTB</small> : null
  return <span className="esaj-docs">
    {docs.map(doc => <button key={doc.id} type="button" className="secondary" title={doc.descricao}
      onClick={() => { setError(''); void openEsajDocument(list, item.numero, doc.id).catch(failure => setError(failure.message)) }}>
      {docLabels[doc.tipo || 'destruicao']} {doc.data || doc.id}{doc.origem === 'captura' ? ' (captura)' : ''}</button>)}
    {error && <small className="error">{error}</small>}
  </span>
}

function sameMove(doc: EsajDocument, move: EsajMovement): boolean {
  return doc.id === move.chave || (doc.data === move.data && doc.descricao === move.descricao.slice(0, 300))
}

/**
 * Movimentações do processo com a folha de cada uma: abre a já guardada; se não houver, baixa do eSAJ pela sessão aberta
 * neste computador (ou abre direto no eSAJ, no navegador).
 */
export function MovementList({ list, numero, moves, documents, canOperate, className, filterable = true }: {
  list: EsajListName; numero: string; moves: EsajMovement[]; documents?: EsajDocument[]; canOperate: boolean
  className?: (move: EsajMovement) => string; filterable?: boolean
}) {
  const client = useQueryClient()
  const [busy, setBusy] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [only, setOnly] = useState(false)
  const shown = only ? moves.filter(move => move.link) : moves
  const open = async (move: EsajMovement, saved?: EsajDocument) => {
    const key = move.chave || ''
    setErrors(current => ({ ...current, [key]: '' }))
    const target = window.open('', '_blank')
    try {
      let doc = saved
      if (!doc) {
        setBusy(key)
        doc = await fetchEsajMovementDocument(list, numero, key)
        void client.invalidateQueries({ queryKey: ['esaj-process', list, numero] })
        void client.invalidateQueries({ queryKey: ['esaj-tracked', numero] })
      }
      await openEsajDocument(list, numero, doc.id, target)
    } catch (failure) {
      target?.close()
      setErrors(current => ({ ...current, [key]: (failure as Error).message }))
    } finally {
      setBusy('')
    }
  }
  if (!moves.length) return <p className="muted">Sem movimentações lidas.</p>
  return <>
    {filterable && <label className="esaj-check"><input type="checkbox" checked={only} onChange={event => setOnly(event.target.checked)} /> Só movimentações com documento ({moves.filter(move => move.link).length})</label>}
    <ul className="esaj-moves">{shown.map((move, index) => {
      const saved = (documents || []).find(doc => sameMove(doc, move))
      const key = move.chave || String(index)
      return <li key={key} className={className?.(move) || ''}><time>{move.data}</time> {move.descricao}
        {move.link && <span className="esaj-move-actions">
          {(saved || (canOperate && move.chave)) && <button type="button" className="secondary" disabled={!!busy} onClick={() => void open(move, saved)}>
            {busy === key ? 'Baixando do eSAJ…' : saved ? 'Abrir folha' : 'Baixar e abrir folha'}</button>}
          <a href={move.link} target="_blank" rel="noreferrer noopener">no eSAJ</a>
          {errors[key] && <small className="error">{errors[key]}</small>}
        </span>}
      </li>
    })}</ul>
  </>
}

/** Pergunta à IA local sobre o processo; a resposta mostra as movimentações citadas, com a folha de cada uma. */
export function EsajAiAsk({ list, numero, documents, canOperate }: { list: EsajListName; numero: string; documents?: EsajDocument[]; canOperate: boolean }) {
  const [question, setQuestion] = useState('')
  const ask = useMutation({ mutationFn: (text: string) => askEsajProcess(list, numero, text) })
  if (!canOperate) return null
  return <div className="esaj-ai">
    <form onSubmit={event => { event.preventDefault(); if (question.trim()) ask.mutate(question.trim()) }}>
      <label>Perguntar à IA local sobre este processo<input value={question} maxLength={300} placeholder="ex.: já houve termo de restituição do celular? a droga foi incinerada?"
        onChange={event => setQuestion(event.target.value)} /></label>
      <button type="submit" disabled={ask.isPending || question.trim().length < 3}>{ask.isPending ? 'A IA está lendo…' : 'Perguntar'}</button>
    </form>
    {ask.error && <p className="error" role="alert">{ask.error.message}</p>}
    {ask.data && <div className="esaj-ai-answer">
      <p>{ask.data.resposta}</p>
      <small className="muted">Resposta da IA local ({ask.data.modelo}) com {ask.data.enviadas} de {ask.data.total} movimentações. Confira nas movimentações citadas antes de usar.</small>
      {ask.data.citadas.length > 0 && <MovementList list={list} numero={numero} moves={ask.data.citadas} documents={documents} canOperate={canOperate} filterable={false} />}
    </div>}
  </div>
}

/** Busca com IA na lista: a IA sugere os termos e o GTB procura nas movimentações de todos os processos. */
export function EsajAiSearch({ list, canOperate, onOpen }: { list: EsajListName; canOperate: boolean; onOpen?: (numero: string) => void }) {
  const [question, setQuestion] = useState('')
  const search = useMutation({ mutationFn: (text: string) => searchEsajWithAi(list, text) })
  if (!canOperate) return null
  return <details className="esaj-ai esaj-card">
    <summary>Pesquisar com a IA local em todas as movimentações da lista</summary>
    <form onSubmit={event => { event.preventDefault(); if (question.trim()) search.mutate(question.trim()) }}>
      <label>O que procurar<input value={question} maxLength={300} placeholder="ex.: processos com devolução de celular ou moto; termo de entrega de arma"
        onChange={event => setQuestion(event.target.value)} /></label>
      <button type="submit" disabled={search.isPending || question.trim().length < 3}>{search.isPending ? 'Pesquisando…' : 'Pesquisar'}</button>
    </form>
    {search.error && <p className="error" role="alert">{search.error.message}</p>}
    {search.data && <>
      <p className="muted">Termos sugeridos pela IA ({search.data.modelo}): {search.data.termos.map(term => <span key={term} className="esaj-chip">{term}</span>)} · {search.data.items.length} processo(s).</p>
      {search.data.items.length ? <ul className="esaj-ai-results">{search.data.items.map(row => <li key={row.numero}>
        <strong>{row.numero}</strong> {row.situacao && <small>{row.situacao}</small>}
        {row.restituicao && <span className="esaj-badge esaj-badge-return">Termo de restituição/devolução</span>}
        {row.pedido_destruicao && <span className="esaj-badge">Pedido de destruição</span>}
        {onOpen && <button type="button" className="secondary" onClick={() => onOpen(row.numero)}>Ver processo</button>}
        <MovementList list={list} numero={row.numero} moves={row.movimentos} canOperate={canOperate} filterable={false} />
        {row.total > row.movimentos.length && <small className="muted">+{row.total - row.movimentos.length} movimentação(ões) com os termos</small>}
      </li>)}</ul> : <p className="empty">Nenhuma movimentação com esses termos.</p>}
    </>}
  </details>
}
