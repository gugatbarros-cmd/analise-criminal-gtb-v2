import { useEffect, useRef, useState } from 'react'
import { createFirstUser, login } from '../services/auth'
import { isCloud } from '../services/cloud'
import { useGreeting } from '../services/greeting'

/** Duração da confirmação de acesso: curta, para não atrasar a entrada; mínima com movimento reduzido. */
export const CONFIRM_MS = 2800
export const CONFIRM_REDUCED_MS = 450
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
/** Nome exibido na confirmação: no acesso online por e-mail, só a parte antes do @. */
export const welcomeName = (username: string) => username.split('@')[0].trim()

/** Confirmação animada sobre o painel de login, entre a senha aceita e a abertura do sistema. */
export function AccessConfirmed({ name, setup }: { name: string; setup?: boolean }) {
  return <div className="auth-confirm" role="status" aria-live="polite">
    <svg className="auth-confirm-mark" viewBox="0 0 52 52" aria-hidden="true">
      <circle className="auth-confirm-ring" cx="26" cy="26" r="23" />
      <path className="auth-confirm-check" d="M15 27.5l7.2 7.2L37.5 19" />
    </svg>
    <strong>{setup ? 'Conta criada' : 'Acesso confirmado'}</strong>
    {name && <span>Bem-vindo, {name}</span>}
    <small>Abrindo o sistema<span className="auth-confirm-dots" aria-hidden="true"><i /><i /><i /></span></small>
  </div>
}

export function LoginScreen({ setup, onLogin }: { setup: boolean; onLogin: (token: string) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmed, setConfirmed] = useState<{ token: string; name: string } | null>(null)
  const { greeting, date } = useGreeting()
  // A tela de cima recria onLogin a cada atualização: a referência evita reiniciar a contagem.
  const finish = useRef(onLogin)
  finish.current = onLogin
  useEffect(() => {
    if (!confirmed) return
    const timer = window.setTimeout(() => finish.current(confirmed.token), reducedMotion() ? CONFIRM_REDUCED_MS : CONFIRM_MS)
    return () => window.clearTimeout(timer)
  }, [confirmed])
  return <main className="shell auth-shell legacy-auth-shell">
    <header className="legacy-auth-brand"><img src={`${import.meta.env.BASE_URL}logo-10bpm-3d-ui.png`} alt="10º BPM" /><div><span>Polícia Militar de Alagoas</span><strong>Sistema de Análise Criminal</strong><small>10º BPM · Palmeira dos Índios</small></div><span className="badge">{isCloud ? 'Acesso online' : 'Acesso local'}</span></header>
    <section className={`panel auth-panel${confirmed ? ' is-confirmed' : ''}`}><p className="eyebrow">{isCloud ? 'Acesso protegido às bases sincronizadas' : 'Ambiente protegido · dados neste computador'}</p><p className="access-greeting">{greeting}! <span>{date}</span></p><h1>{setup ? 'Criar a primeira conta' : 'Entrar no sistema'}</h1>
      {isCloud && <p>Entre com sua conta online autorizada do GTB 2.0. A conta administrativa também aceita o login Tavares.</p>}
      {setup && <p>Crie uma conta administradora para este computador. Use uma senha de pelo menos 6 caracteres, com letra maiúscula, letra minúscula e caractere especial.</p>}
      <form onSubmit={async event => { event.preventDefault(); if (setup && password !== confirmation) { setError('As senhas não conferem.'); return } setBusy(true); setError(''); try { const session = setup ? await createFirstUser(username, password) : await login(username, password); setConfirmed({ token: session.token, name: welcomeName(session.username || username) }) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível entrar.') } finally { setBusy(false) } }}>
        <label>{isCloud ? 'E-mail ou login' : 'Usuário'}<input type="text" value={username} autoComplete="username" required onChange={event => setUsername(event.target.value)} /></label>
        <label>Senha<input type="password" value={password} autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 6 : undefined} required onChange={event => setPassword(event.target.value)} /></label>
        {setup && <label>Confirme a senha<input type="password" value={confirmation} autoComplete="new-password" required onChange={event => setConfirmation(event.target.value)} /></label>}
        <button type="submit" className="primary" disabled={busy || !!confirmed}>{busy ? 'Aguarde…' : setup ? 'Criar administrador' : 'Entrar'}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      {confirmed && <AccessConfirmed name={confirmed.name} setup={setup} />}
    </section>
  </main>
}
