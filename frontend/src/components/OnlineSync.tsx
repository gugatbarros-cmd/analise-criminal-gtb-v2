import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getSessionToken } from '../services/auth'
import { localApiBase } from '../services/local-api'

type Coverage = { records: number; last_event: string | null; last_import: string | null }
type Behind = { source: string; label: string; local: Coverage; remote: Coverage }
type Remote = { machine?: string; savedAt?: string; updatedBy?: string; coverage?: Record<string, Coverage> }
type State = { configured: boolean; busy: boolean; status: string; message: string; email?: string; lastSyncedAt?: string; url: string; machine?: string; behind?: Behind[]; remote?: Remote }

export function dayLabel(value: string | null | undefined): string {
  if (!value) return 'sem dados'
  const [year, month, day] = value.slice(0, 10).split('-')
  return `${day}/${month}/${year}`
}

/** Bases em que a cópia online está à frente desta máquina, com os números dos dois lados. */
export function BehindTable({ behind, machine }: { behind: Behind[]; machine?: string }) {
  return <table className="online-behind">
    <caption>Bases mais recentes no site{machine ? ` (publicadas por ${machine})` : ''}</caption>
    <thead><tr><th>Base</th><th>No site</th><th>Neste computador</th></tr></thead>
    <tbody>{behind.map(item => <tr key={item.source}>
      <td>{item.label}</td>
      <td>até {dayLabel(item.remote.last_event)} · {Number(item.remote.records || 0).toLocaleString('pt-BR')} registros</td>
      <td>até {dayLabel(item.local.last_event)} · {Number(item.local.records || 0).toLocaleString('pt-BR')} registros</td>
    </tr>)}</tbody>
  </table>
}
const base = localApiBase()
async function online(action: string, body?: unknown): Promise<State> {
  const response = await fetch(`${base}/online/${action}`, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + getSessionToken(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json() as State & { detail?: string }
  if (!response.ok) throw Error(result.detail || 'Não foi possível acessar a sincronização.')
  return result
}

export function OnlineSync() {
  const client = useQueryClient()
  const [email, setEmail] = useState('gugatbarros@hotmail.com')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = useQuery({ queryKey: ['online-sync'], queryFn: () => online('status'), refetchInterval: 5000 })
  async function action(name: string, body?: unknown) {
    setBusy(true); setError('')
    try { await online(name, body); setPassword(''); await client.invalidateQueries({ queryKey: ['online-sync'] }) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha na conexão.') }
    finally { setBusy(false) }
  }
  return <section className="panel" aria-label="Sincronização online">
    <h2>Versão online e sincronização</h2>
    <p>Vários computadores podem processar e publicar. Após cada importação e atualização de versão, os dados processados deste computador{state.data?.machine ? ` (${state.data.machine})` : ''} são enviados para consulta com uma conta online autorizada, mas só substituem a cópia do site se nenhuma base estiver mais antiga que a publicada.</p>
    <p>O plano permanece gratuito. Arquivos originais, contas locais, quarentena e divergências continuam neste computador.</p>
    <p role="status">{state.data?.message || 'Verificando sincronização…'}</p>
    {state.data?.lastSyncedAt && <p>Último envio deste computador: {new Date(state.data.lastSyncedAt).toLocaleString('pt-BR')}</p>}
    {state.data?.remote?.savedAt && <p>Cópia no site: publicada {state.data.remote.machine ? `por ${state.data.remote.machine} ` : ''}em {new Date(state.data.remote.savedAt).toLocaleString('pt-BR')}</p>}
    {state.data?.status === 'blocked' && !!state.data.behind?.length && <div className="online-blocked">
      <BehindTable behind={state.data.behind} machine={state.data.remote?.machine} />
      <p>Importe essas bases neste computador e o envio volta sozinho. Use o botão abaixo só se a cópia do site estiver errada: ela será substituída pelos dados deste computador.</p>
      <button type="button" className="danger" disabled={busy || state.data.busy} onClick={() => {
        if (window.confirm('Substituir a cópia online pelos dados deste computador, mesmo com bases mais antigas? A ação fica no registro de atividades.')) void action('publish-anyway')
      }}>Publicar mesmo assim</button>
    </div>}
    {state.data?.configured ? <div className="import-actions"><span>Conta: {state.data.email}</span>
      <button type="button" disabled={busy || state.data.busy} onClick={() => void action('sync')}>Sincronizar agora</button>
      <button type="button" disabled={busy || state.data.busy} onClick={() => void action('disconnect')}>Desconectar este computador</button></div>
      : <form onSubmit={event => { event.preventDefault(); void action('connect', { email, password }) }}>
        <label>E-mail da conta online<input type="email" autoComplete="username" value={email} required onChange={event => setEmail(event.target.value)} /></label>
        <label>Senha da conta online<input type="password" autoComplete="current-password" value={password} required onChange={event => setPassword(event.target.value)} /></label>
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Conectando…' : 'Conectar e sincronizar'}</button>
      </form>}
    {(error || state.isError) && <p className="error" role="alert">{error || state.error?.message}</p>}
    <p><a href="https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/" target="_blank" rel="noreferrer">Abrir sistema online</a></p>
  </section>
}
