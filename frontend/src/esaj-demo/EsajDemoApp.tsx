import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EsajTracking } from '../components/EsajTracking'
import { setApiOverride, type EsajStatus } from '../services/api'
import { brDate } from '../services/esaj-tracking'
import { currentSession, login, logout, type DemoSession } from './demo-auth'
import { esajDemoFetch, type EsajDemoData } from './demo-data'

const asset = (name: string) => `${import.meta.env.BASE_URL}${name}`
const idle: EsajStatus = { phase: 'idle', message: 'Demonstração com dados fictícios.', done: 0, total: 0, current: '', owner: '', list: '', session_active: false }

function Brand() {
  return <div className="demo-brand">
    <img src={asset('logo-10bpm-3d-ui.png')} alt="Brasão do 10º BPM" />
    <div><strong>Acompanhamento Judicial</strong><span>10º Batalhão de Polícia Militar · Alagoas</span></div>
  </div>
}

function LoginScreen({ onLogin }: { onLogin: (session: DemoSession) => void }) {
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      onLogin(await login(user, password))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível entrar.')
    } finally {
      setBusy(false)
    }
  }
  return <main className="demo-login">
    <form className="demo-login-card" onSubmit={event => void submit(event)}>
      <Brand />
      <h1>Entrar na demonstração</h1>
      <p className="muted">Acompanhamento dos processos do eSAJ ligados às ocorrências da unidade: status real, prazos de cada etapa e linha do tempo.</p>
      <label>Login<input value={user} autoComplete="username" autoFocus onChange={event => setUser(event.target.value)} /></label>
      <label>Senha<input type="password" value={password} autoComplete="current-password" onChange={event => setPassword(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      <p className="demo-login-note">Acesso individual fornecido pelo 10º BPM. Esta demonstração usa somente <strong>dados fictícios</strong>.</p>
    </form>
  </main>
}

function Workspace({ session, onLogout }: { session: DemoSession; onLogout: () => void }) {
  const data = useQuery({
    queryKey: ['esaj-demo-data'], staleTime: Infinity,
    queryFn: async () => {
      const response = await fetch(asset('esaj-demo/dados.json'), { cache: 'no-cache' })
      if (!response.ok) throw new Error('Não foi possível carregar os dados da demonstração.')
      return response.json() as Promise<EsajDemoData>
    },
  })
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!data.data) return
    setApiOverride(esajDemoFetch(data.data))
    setReady(true)
    return () => setApiOverride(undefined)
  }, [data.data])
  return <div className="demo-shell">
    <header className="demo-header">
      <Brand />
      <div className="demo-user"><span>{session.nome}</span><small>acesso válido até {brDate(session.validade)}</small>
        <button type="button" className="secondary" onClick={onLogout}>Sair</button></div>
    </header>
    <p className="demo-banner" role="note"><strong>Demonstração com dados fictícios.</strong> Nenhum processo, pessoa ou ocorrência mostrado aqui é real.</p>
    <main className="demo-main">
      <section className="demo-intro">
        <article><h2>Acompanha sozinho</h2><p>Reúne os processos ligados às ocorrências da unidade (TCOs e materiais apreendidos) e lê cada um no eSAJ, registrando as movimentações novas.</p></article>
        <article><h2>Status real</h2><p>Mostra a fase em que o processo está de fato (audiência, concluso, transação, sentenciado, arquivado), pela movimentação mais recente.</p></article>
        <article><h2>Prazos e linha do tempo</h2><p>Calcula quanto tempo cada etapa leva, do fato ao arquivamento e à destinação do material apreendido, com relatório em PDF e Excel.</p></article>
      </section>
      {data.error && <p className="error" role="alert">{data.error.message}</p>}
      {!ready ? <p className="muted" role="status">Carregando os processos da demonstração…</p>
        : <section className="esaj demo-panel"><EsajTracking canOperate={false} status={idle} username={session.nome} demo /></section>}
    </main>
    <footer className="demo-footer">Polícia Militar de Alagoas · 10º BPM · Análise Criminal · demonstração com dados fictícios</footer>
  </div>
}

export function EsajDemoApp() {
  const [session, setSession] = useState<DemoSession | null>(() => currentSession())
  useEffect(() => {
    if (!session) return
    const timer = window.setInterval(() => { if (!currentSession()) setSession(null) }, 60000)
    return () => window.clearInterval(timer)
  }, [session])
  if (!session) return <LoginScreen onLogin={setSession} />
  return <Workspace session={session} onLogout={() => { logout(); setSession(null) }} />
}
