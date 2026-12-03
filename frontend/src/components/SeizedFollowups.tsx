import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSeizedFollowups, saveSeizedFollowup } from '../services/api'
import { processStage, type SeizedItem } from '../services/seized-materials'
import { CLOSED_STAGES } from '../services/seized-report'

export const followupLabels: Record<string, string> = {
  pendente: 'Pendente', oficio_enviado: 'Ofício enviado', restituido: 'Restituído ao proprietário',
  destinado: 'Destinado (destruição/doação)', nao_aplicavel: 'Não se aplica',
}
export const followupKey = (item: SeizedItem) => (item.id || `${item.occurrence}|${item.description}`).slice(0, 80)
export const closedWithSeized = (items: SeizedItem[]) => items.filter(item => item.situation === 'apreendido' && CLOSED_STAGES.includes(processStage(item.processStatus).toUpperCase()))

/**
 * Lista de providências para bens ainda apreendidos com processo encerrado no ESAJ.
 * A situação fica gravada só no banco local; a planilha de controle nunca é alterada.
 */
export function SeizedFollowups({ items, demo, canEdit }: { items: SeizedItem[]; demo: boolean; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['seized-followups'], queryFn: getSeizedFollowups, enabled: !demo, staleTime: 30000 })
  const [filter, setFilter] = useState('open')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const mutation = useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: string; note: string }) => saveSeizedFollowup(id, status, note),
    onSuccess: result => { setError(''); queryClient.setQueryData(['seized-followups'], result) },
    onError: failure => setError(String((failure as Error).message)),
  })
  const saved = useMemo(() => query.data?.items || {}, [query.data])
  const candidates = useMemo(() => closedWithSeized(items).sort((a, b) => (b.days ?? 0) - (a.days ?? 0)), [items])
  const statusOf = (item: SeizedItem) => saved[followupKey(item)]?.status || 'pendente'
  const done = candidates.filter(item => ['restituido', 'destinado', 'nao_aplicavel'].includes(statusOf(item))).length
  const visible = candidates.filter(item => filter === 'all' || (filter === 'open' ? !['restituido', 'destinado', 'nao_aplicavel'].includes(statusOf(item)) : statusOf(item) === filter))
  const editable = canEdit && !demo && !query.data?.localOnly
  if (!candidates.length) return null
  return <section className="seized-followups" aria-label="Providências para restituição ou destinação">
    <h3 className="seized-list-title">Providências: processo encerrado com bem apreendido <small>{done} de {candidates.length} resolvidos</small></h3>
    <p className="muted">Itens ainda apreendidos cujo processo consta como arquivado, julgado ou devolvido no ESAJ. Registre a providência tomada; a situação fica no banco local do GTB e a planilha não é alterada.{query.data?.localOnly && ' Na consulta online, o acompanhamento é exibido e editado somente no aplicativo local.'}</p>
    <div className="filters"><label>Mostrar<select value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="open">Em aberto</option><option value="all">Todos</option>{Object.entries(followupLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!visible.length ? <p className="empty">Nenhum item nesta situação.</p> : <div className="table-scroll"><table className="seized-table"><thead><tr>
      <th>Nº do processo (ESAJ)</th><th>Bem apreendido</th><th>Depósito</th><th>Andamento ESAJ</th><th>Dias</th><th>Providência</th><th>Observação</th>
    </tr></thead><tbody>{visible.slice(0, 100).map(item => {
      const id = followupKey(item), current = saved[id]
      const note = notes[id] ?? current?.note ?? ''
      return <tr key={id}>
        <td className="seized-process">{item.process || '—'}</td><td className="seized-description">{item.description}</td><td>{item.depot}</td><td>{item.processStatus}</td><td>{item.days ?? '—'}</td>
        <td>{editable ? <select value={current?.status || 'pendente'} disabled={mutation.isPending} onChange={event => mutation.mutate({ id, status: event.target.value, note })}>
          {Object.entries(followupLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select> : followupLabels[current?.status || 'pendente']}
          {current && <small className="seized-stage">{current.updated_by} · {new Date(current.updated_at.replace(' ', 'T') + (current.updated_at.includes('+') ? '' : 'Z')).toLocaleDateString('pt-BR')}</small>}</td>
        <td>{editable ? <input value={note} maxLength={300} placeholder="Ex.: ofício nº" onChange={event => setNotes({ ...notes, [id]: event.target.value })}
          onBlur={() => { if (note !== (current?.note ?? '')) mutation.mutate({ id, status: current?.status || 'pendente', note }) }} /> : current?.note || ''}</td>
      </tr>
    })}</tbody></table></div>}
    {visible.length > 100 && <p className="muted">Mostrando os 100 itens há mais tempo em depósito de {visible.length}.</p>}
  </section>
}
