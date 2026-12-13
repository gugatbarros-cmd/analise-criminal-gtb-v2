import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { disconnectCad, forgetCadSession, getCadStatus, startCadSession, type CadStatus } from '../services/api'
import { CadAccessFields, CadTokenForm, readCadAccess, tokenNote } from './CadAccess'

const ENTERING = ['opening', 'token', 'verifying']
const WORKING = ['filtering', 'downloading', 'validating', 'importing', 'checking']

/** Texto do botão pequeno do dashboard conforme a sessão do CAD. */
export function quickLoginLabel(status?: CadStatus): string {
  if (status?.session_active && WORKING.includes(status.phase)) return 'CAD: atualizando bases…'
  if (status?.session_active) return 'CAD conectado'
  if (status?.phase === 'token') return 'Informar token do CAD'
  if (status?.login_required) return 'Renovar token do CAD'
  if (status && ENTERING.includes(status.phase)) return 'Entrando no CAD…'
  return 'Entrar no CAD'
}

/**
 * Atalho do dashboard para entrar no CAD sem ir a Importações: abre um painel pequeno
 * com CPF, senha e, quando o CAD pedir, o token. Senha e token não são gravados. Ao entrar,
 * o GTB liga as ocorrências ao vivo e atualiza as bases do CAD que não foram importadas hoje.
 * O painel abre sozinho quando o token vence e o CAD precisa de uma nova entrada.
 */
export function CadQuickLogin() {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [error, setError] = useState('')
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: open ? 1500 : 10000 })
  const refresh = () => { void status.refetch(); void client.invalidateQueries({ queryKey: ['cad-live'] }) }
  const login = useMutation({
    mutationFn: ({ cpf, password }: { cpf: string; password: string }) => startCadSession(cpf, password),
    onSuccess: () => { setError(''); refresh() },
    onError: failure => setError(failure.message),
  })
  const logout = useMutation({ mutationFn: disconnectCad, onSuccess: () => { setError(''); refresh() }, onError: failure => setError(failure.message) })
  const forget = useMutation({ mutationFn: forgetCadSession, onSuccess: () => { setError(''); refresh() }, onError: failure => setError(failure.message) })
  const data = status.data
  const active = !!data?.session_active
  const entering = !!data && ENTERING.includes(data.phase)
  const renew = !!data?.login_required && !active && !entering
  const shown = open || data?.phase === 'token' || (renew && !dismissed)
  return <div className="cad-quick">
    <button type="button" className={`cad-quick-button${active ? ' on' : ''}`} aria-expanded={shown}
      aria-controls="cad-quick-panel" onClick={() => { setOpen(!shown); setDismissed(shown) }}>
      <span aria-hidden="true" />{quickLoginLabel(data)}
    </button>
    {shown && <div id="cad-quick-panel" className="cad-quick-panel" role="dialog" aria-label="Acesso ao CAD">
      <div className="cad-quick-head"><strong>Acesso ao CAD</strong>
        <button type="button" className="link-button" aria-label="Fechar" onClick={() => { setOpen(false); setDismissed(true) }}>×</button></div>
      {active ? <>
        <p className="success" role="status">Sessão do CAD ativa.</p>
        {data?.message && data.message !== 'Sessão do CAD ativa.' && <p className="muted">{data.message}</p>}
        <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending || data?.phase === 'importing'}>Encerrar sessão do CAD</button>
      </> : !entering && <>{renew && <p className="error" role="alert">O token do CAD expirou. Informe CPF e senha para receber um novo token.</p>}<form onSubmit={event => {
        event.preventDefault()
        const access = readCadAccess(event.currentTarget, false)
        if (typeof access === 'string') { setError(access); return }
        login.mutate(access)
      }}>
        <CadAccessFields sessionActive={false} />
        <button type="submit" className="primary" disabled={login.isPending}>Entrar no CAD</button>
      </form></>}
      {tokenNote(data?.token_valid_until) && <p className="success">{tokenNote(data?.token_valid_until)}{' '}
        <button type="button" className="link-button" disabled={forget.isPending} onClick={() => forget.mutate()}>Esquecer este token</button></p>}
      <CadTokenForm />
      {!active && data?.message && <p className="muted" role="status">{data.message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <small className="muted">Senha e token não são gravados (a senha fica só na memória, para pedir o novo token quando o atual vencer); a sessão do CAD fica guardada neste computador, criptografada, enquanto o token valer (24 horas). Ao entrar, o GTB liga o tempo real e atualiza ocorrências, drogas, armas e MVI CAD; o NEAC continua em Importações.</small>
    </div>}
  </div>
}
