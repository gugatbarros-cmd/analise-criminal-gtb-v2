import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  acknowledgeCadLive, chooseSeizedScreen, configureCadLive, getCadLive, getCadMenu, getCadStatus, startCadMenu,
  type CadLive as CadLiveData, type CadScreen,
} from '../services/api'
import { CadAccessFields, CadTokenForm, readCadAccess } from './CadAccess'
import '../cad-live.css'

const INTERVALS = [5, 10, 15, 30, 60]
const clock = (value: string | null) => value ? new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—'
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function liveSummary(live: CadLiveData): string {
  if (!live.enabled) return live.message || 'Tempo real desligado.'
  if (!live.session_active) return 'Aguardando a sessão do CAD (confirme o token, se pedido).'
  if (live.running) return live.message
  if (!live.in_hours) return `Fora do horário (${live.business_hours[0]}h às ${live.business_hours[1]}h). Próxima leitura às ${clock(live.next_poll)}.`
  return `${live.message} Última leitura às ${clock(live.last_poll)}; próxima às ${clock(live.next_poll)}.`
}

function LiveFeed({ live }: { live: CadLiveData }) {
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const [city, setCity] = useState('')
  const [onlyNew, setOnlyNew] = useState(false)
  const ack = useMutation({ mutationFn: acknowledgeCadLive, onSuccess: data => client.setQueryData(['cad-live'], data) })
  const cities = useMemo(() => [...new Set(live.entries.map(entry => entry.municipality).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [live.entries])
  const visible = live.entries.filter(entry => (!onlyNew || entry.new) && (!city || entry.municipality === city)
    && (!search || fold([entry.occurrence, entry.nature, entry.neighborhood, entry.status, entry.team].join(' ')).includes(fold(search))))
  if (!live.total) return <p className="empty">{live.last_poll ? 'Nenhuma ocorrência do 10º BPM hoje até agora.' : 'A lista aparece após a primeira leitura.'}</p>
  return <>
    <div className="filters cad-live-filters">
      <label>Município<select value={city} onChange={event => setCity(event.target.value)}><option value="">Todos</option>{cities.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Buscar<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Ocorrência, natureza, bairro" /></label>
      <label className="cad-live-check"><input type="checkbox" checked={onlyNew} onChange={event => setOnlyNew(event.target.checked)} /> Só novas</label>
      {live.new_count > 0 && <button type="button" onClick={() => ack.mutate()} disabled={ack.isPending}>Marcar {live.new_count} como vista(s)</button>}
    </div>
    <div className="table-scroll"><table className="cad-live-table"><thead><tr>
      <th>Hora</th><th>Ocorrência</th><th>Natureza</th><th>Município</th><th>Bairro</th><th>Situação</th><th>Guarnição</th>
    </tr></thead><tbody>{visible.map(entry => <tr key={entry.occurrence} className={entry.new ? 'new' : ''}>
      <td>{entry.time || '—'}{entry.new && <span className="cad-live-badge">nova</span>}</td><td>{entry.occurrence}</td><td>{entry.nature || '—'}</td>
      <td>{entry.municipality || '—'}</td><td>{entry.neighborhood || '—'}</td><td>{entry.status || '—'}</td><td>{entry.team || '—'}</td>
    </tr>)}</tbody></table></div>
    <small className="muted">{visible.length} de {live.total} ocorrência(s) de hoje.</small>
  </>
}

function MenuMap({ sessionActive, busy }: { sessionActive: boolean; busy: boolean }) {
  const client = useQueryClient()
  const menu = useQuery({ queryKey: ['cad-menu'], queryFn: getCadMenu })
  const [onlySeized, setOnlySeized] = useState(true)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const map = useMutation({ mutationFn: ({ cpf, password }: { cpf: string; password: string }) => startCadMenu(cpf, password),
    onSuccess: () => { setError(''); void status.refetch() }, onError: failure => setError(failure.message) })
  const choose = useMutation({ mutationFn: chooseSeizedScreen, onSuccess: data => { setError(''); client.setQueryData(['cad-menu'], data) },
    onError: failure => setError(failure.message) })
  const refetchMenu = menu.refetch
  useEffect(() => { if (status.data?.phase === 'complete' && status.data.result?.kind === 'menu') void refetchMenu() },
    [status.data?.phase, status.data?.result?.kind, refetchMenu])
  const screens = (menu.data?.screens || []).filter((screen: CadScreen) => (!onlySeized || screen.seized)
    && (!search || fold(screen.label + ' ' + screen.path).includes(fold(search))))
  const chosen = menu.data?.seized_screen?.path || ''
  return <div className="cad-menu-map">
    <h3>Mapa do menu do CAD</h3>
    <p className="muted">Lista as telas do menu do CAD (só nomes e endereços, nenhum registro). Escolha a tela de materiais apreendidos: ela passa a ser lida, junto com drogas e armas, pelo botão “Buscar no CAD” da aba Materiais apreendidos.</p>
    <form className="cad-menu-actions" onSubmit={event => {
      event.preventDefault()
      const access = readCadAccess(event.currentTarget, sessionActive)
      if (typeof access === 'string') { setError(access); return }
      map.mutate(access)
    }}>
      <CadAccessFields sessionActive={sessionActive} />
      <button type="submit" disabled={busy || map.isPending}>{menu.data?.mapped_at ? 'Mapear o menu de novo' : 'Mapear menu do CAD'}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {menu.data?.mapped_at && <>
      <p className="muted">Mapeado em {new Date(menu.data.mapped_at).toLocaleString('pt-BR')}: {menu.data.screens.length} tela(s).
        {' '}Tela de materiais: <strong>{menu.data.seized_screen?.label || 'nenhuma escolhida'}</strong>.</p>
      <div className="filters">
        <label className="cad-live-check"><input type="checkbox" checked={onlySeized} onChange={event => setOnlySeized(event.target.checked)} /> Só telas ligadas a apreensões</label>
        <label>Buscar<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nome ou endereço da tela" /></label>
        {chosen && <button type="button" onClick={() => choose.mutate('')} disabled={choose.isPending}>Remover tela escolhida</button>}
      </div>
      {!screens.length ? <p className="empty">Nenhuma tela neste filtro.</p> : <ul className="cad-screens">{screens.map(screen => <li key={screen.path} className={screen.path === chosen ? 'chosen' : ''}>
        <div><strong>{screen.label}</strong><small>{screen.path} · {screen.kind === 'grade' ? 'grade (pode exportar XLS)' : screen.kind === 'formulario' ? 'formulário' : 'outra'}</small></div>
        {screen.path === chosen ? <span className="cad-live-badge">tela de materiais</span>
          : <button type="button" disabled={choose.isPending || screen.kind !== 'grade'} title={screen.kind !== 'grade' ? 'Só grades exportam XLS' : ''}
            onClick={() => choose.mutate(screen.path)}>Usar para materiais</button>}
      </li>)}</ul>}
    </>}
  </div>
}

/** Painel de conexão do tempo real; `controlsOnly` omite a lista e o mapa do menu (usado na tela CAD ao vivo). */
export function CadLive({ controlsOnly = false }: { controlsOnly?: boolean } = {}) {
  const client = useQueryClient()
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const live = useQuery({ queryKey: ['cad-live'], queryFn: getCadLive, refetchInterval: data => data.state.data?.running ? 3000 : 15000 })
  const [interval, setIntervalMinutes] = useState(10)
  const [hoursOnly, setHoursOnly] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    if (live.data?.enabled) { setIntervalMinutes(live.data.interval_minutes); setHoursOnly(live.data.business_hours_only) }
  }, [live.data?.enabled, live.data?.interval_minutes, live.data?.business_hours_only])
  useEffect(() => {
    const count = live.data?.new_count || 0
    const base = document.title.replace(/^\(\d+\) /, '')
    document.title = count ? `(${count}) ${base}` : base
    return () => { document.title = document.title.replace(/^\(\d+\) /, '') }
  }, [live.data?.new_count])
  const configure = useMutation({ mutationFn: configureCadLive, onSuccess: data => { setError(''); client.setQueryData(['cad-live'], data); void status.refetch() },
    onError: failure => setError(failure.message) })
  const sessionActive = !!status.data?.session_active
  const busy = !!status.data && !['idle', 'error', 'complete', 'cancelled', 'ready'].includes(status.data.phase)
  const enabled = !!live.data?.enabled

  return <section className="panel cad-live" aria-labelledby="cad-live-title">
    <div className="section-head"><div><p className="eyebrow">Sessão do CAD · somente neste computador</p>
      <h2 id="cad-live-title">Ocorrências em tempo real</h2></div>
      <span>{live.data?.total ? `${live.data.total} hoje${live.data.new_count ? ` · ${live.data.new_count} nova(s)` : ''}` : 'Senha e token não são salvos'}</span></div>
    <p className="muted">Com a sessão do CAD aberta, o GTB relê as ocorrências de hoje do 10º BPM no intervalo escolhido e destaca as novas. A lista fica só na memória deste computador: não vira lote de importação nem vai para o site online. Para gravar o dia na base, use “Importar do CAD”.</p>
    <form className="cad-live-controls" onSubmit={event => {
      event.preventDefault()
      if (enabled) { configure.mutate({ enabled: false, interval_minutes: interval, business_hours_only: hoursOnly }); return }
      const access = readCadAccess(event.currentTarget, sessionActive)
      if (typeof access === 'string') { setError(access); return }
      configure.mutate({ enabled: true, interval_minutes: interval, business_hours_only: hoursOnly, ...access })
    }}>
      <label>Atualizar a cada<select value={interval} onChange={event => {
        const value = Number(event.target.value); setIntervalMinutes(value)
        if (enabled) configure.mutate({ enabled: true, interval_minutes: value, business_hours_only: hoursOnly })
      }}>{INTERVALS.map(value => <option key={value} value={value}>{value} minutos</option>)}</select></label>
      <label className="cad-live-check"><input type="checkbox" checked={hoursOnly} onChange={event => {
        setHoursOnly(event.target.checked)
        if (enabled) configure.mutate({ enabled: true, interval_minutes: interval, business_hours_only: event.target.checked })
      }} /> Só das {live.data?.business_hours?.[0] ?? 7}h às {live.data?.business_hours?.[1] ?? 19}h</label>
      {!enabled && <CadAccessFields sessionActive={sessionActive} />}
      <button type="submit" className={enabled ? '' : 'primary'} disabled={configure.isPending || (!enabled && busy && !sessionActive)}>
        {enabled ? 'Desligar tempo real' : 'Ligar tempo real'}</button>
    </form>
    <CadTokenForm />
    {live.data && <p role="status" className={live.data.running ? 'notice' : 'muted'}>{liveSummary(live.data)}</p>}
    {live.data?.error && <p className="error" role="alert">Última leitura: {live.data.error}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {live.isError && <p className="error" role="alert">{live.error.message}</p>}
    {!controlsOnly && <p className="muted"><a href="#cad-ao-vivo">Abrir a tela CAD ao vivo</a>, com resumo, filtros e detalhes de cada ocorrência.</p>}
    {!controlsOnly && live.data && <LiveFeed live={live.data} />}
    {!controlsOnly && <MenuMap sessionActive={sessionActive} busy={busy} />}
  </section>
}
