import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getCadSeized, getCadStatus, startCadSeized } from '../services/api'
import { cadItemLabel, crossReference, type SeizedMatch } from '../services/seized-cad'
import { brDate, type SeizedItem } from '../services/seized-materials'
import { CadAccessFields, CadTokenForm, readCadAccess } from './CadAccess'
import '../cad-live.css'

const PAGE_SIZE = 20
type View = 'cadOnly' | 'sheetOnly' | 'both'
const VIEWS: { id: View; label: string; hint: string }[] = [
  { id: 'cadOnly', label: 'Só no CAD', hint: 'Apreensão registrada no CAD sem item correspondente na planilha de depósitos.' },
  { id: 'sheetOnly', label: 'Só na planilha', hint: 'Item no depósito cuja ocorrência não apareceu nos materiais lidos do CAD neste período.' },
  { id: 'both', label: 'No CAD e na planilha', hint: 'Ocorrências presentes nas duas fontes.' },
]
const isoDaysAgo = (days: number) => { const date = new Date(); date.setDate(date.getDate() - days); return date.toLocaleDateString('sv-SE') }

function Row({ match }: { match: SeizedMatch }) {
  return <tr>
    <td>{match.occurrence}</td><td>{brDate(match.date)}</td><td>{match.municipality || '—'}</td>
    <td>{match.cad.length ? <ul>{match.cad.map((record, index) => <li key={index}>{cadItemLabel(record)}</li>)}</ul> : '—'}</td>
    <td>{match.sheet.length ? <ul>{match.sheet.map(item => <li key={item.id}>{item.description || item.category} <small>· {item.situationLabel}</small></li>)}</ul> : '—'}</td>
  </tr>
}

/** Busca os materiais no CAD e cruza com a planilha pelo número da ocorrência (aplicativo local). */
export function SeizedCadSync({ items }: { items: SeizedItem[] }) {
  const client = useQueryClient()
  const [start, setStart] = useState(() => isoDaysAgo(90))
  const [end, setEnd] = useState(() => isoDaysAgo(0))
  const [view, setView] = useState<View>('cadOnly')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const waiting = useRef(false)
  const validPeriod = !!start && !!end && start <= end
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const cad = useQuery({ queryKey: ['cad-seized', start, end], queryFn: () => getCadSeized(start, end), enabled: validPeriod })
  const search = useMutation({ mutationFn: ({ cpf, password }: { cpf: string; password: string }) => startCadSeized(cpf, password, start, end),
    onSuccess: () => { setError(''); waiting.current = true; void status.refetch() }, onError: failure => setError(failure.message) })
  const phase = status.data?.phase || ''
  useEffect(() => {
    if (waiting.current && ['complete', 'error', 'cancelled'].includes(phase)) {
      waiting.current = false
      void client.invalidateQueries({ queryKey: ['cad-seized'] })
    }
  }, [phase, client])
  useEffect(() => setPage(1), [view, start, end])
  const result = useMemo(() => crossReference(items, cad.data?.records || [], start, end), [items, cad.data, start, end])
  const list = result[view]
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const sessionActive = !!status.data?.session_active
  const busy = search.isPending || (!!status.data && !['idle', 'error', 'complete', 'cancelled', 'ready'].includes(phase))
  const screen = cad.data?.screen

  return <section className="seized-cad" aria-labelledby="seized-cad-title">
    <h3 id="seized-cad-title">Sincronização com o CAD</h3>
    <p className="muted">Busca no CAD as drogas e armas apreendidas do 10º BPM (gravadas nas bases do GTB){screen ? <> e os bens da tela <strong>{screen.label}</strong></> : ''} e cruza com a planilha pelo número da ocorrência. A planilha não é alterada.
      {!screen && ' Para incluir outros bens, mapeie o menu do CAD na aba Importações e escolha a tela de materiais apreendidos.'}</p>
    <form className="seized-cad-form" onSubmit={event => {
      event.preventDefault()
      if (!validPeriod) { setError('Informe um período válido.'); return }
      const access = readCadAccess(event.currentTarget, sessionActive)
      if (typeof access === 'string') { setError(access); return }
      search.mutate(access)
    }}>
      <div className="cad-dates">
        <label>De<input type="date" value={start} max={end} onChange={event => setStart(event.target.value)} /></label>
        <label>Até<input type="date" value={end} min={start} onChange={event => setEnd(event.target.value)} /></label>
      </div>
      <CadAccessFields sessionActive={sessionActive} />
      <button type="submit" className="primary" disabled={busy}>Buscar no CAD</button>
    </form>
    <CadTokenForm />
    {busy && status.data && <p className="notice" role="status">{status.data.message} ({status.data.progress}%)</p>}
    {!busy && status.data?.result?.kind === 'seized' && <p className="success" role="status">{status.data.message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {cad.isError && <p className="error" role="alert">{cad.error.message}</p>}
    <div className="seized-cad-views" role="tablist">{VIEWS.map(item => <button key={item.id} type="button" role="tab" aria-selected={view === item.id}
      className={view === item.id ? 'chip selected' : 'chip'} title={item.hint} onClick={() => setView(item.id)}>
      {item.label} <strong>{result[item.id].length}</strong></button>)}</div>
    <p className="muted">{VIEWS.find(item => item.id === view)?.hint}{cad.data?.fetched_at && ` Tela de materiais lida em ${new Date(cad.data.fetched_at).toLocaleString('pt-BR')}.`}</p>
    {!list.length ? <p className="empty">{cad.data?.records.length ? 'Nenhuma ocorrência neste grupo.' : 'Nenhum material do CAD neste período. Use “Buscar no CAD”.'}</p> : <>
      <div className="table-scroll"><table className="seized-table seized-cad-table"><thead><tr>
        <th>Nº ocorrência</th><th>Data</th><th>Município</th><th>No CAD</th><th>Na planilha</th>
      </tr></thead><tbody>{list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(match => <Row key={match.key} match={match} />)}</tbody></table></div>
      {pages > 1 && <div className="pagination"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
        <span>Página {page} de {pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima</button></div>}
    </>}
  </section>
}
