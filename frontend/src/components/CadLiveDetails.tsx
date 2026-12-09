import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { acknowledgeCadLive, getCadLive, type CadLiveEntry } from '../services/api'
import { CadLive } from './CadLive'
import { CadAlertControls } from './CadLiveAlerts'
import { MAP_FOCUS_KEY, SELECTED_KEY, tickerState } from './CadTicker'
import '../cad-live-details.css'

const clock = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—'
const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const dateTime = (value: string) => (value ? value.replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '')

/** Encerrada quando o CAD informa fechamento ou solução; em aberto nos demais casos. */
export const isClosed = (entry: CadLiveEntry) =>
  !!entry.closed_at || /encerrad|finalizad|fechad|conclu/.test(fold(entry.status || '') + fold(entry.dispatch_status || ''))

export function countBy(entries: CadLiveEntry[], pick: (entry: CadLiveEntry) => string, limit = 6) {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const value = pick(entry) || 'Não informado'
    counts.set(value, (counts.get(value) || 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).slice(0, limit)
}

export function hourly(entries: CadLiveEntry[]) {
  const hours = Array.from({ length: 24 }, () => 0)
  for (const entry of entries) {
    const hour = Number.parseInt(entry.time, 10)
    if (hour >= 0 && hour < 24) hours[hour]++
  }
  return hours
}

function Breakdown({ title, rows, active, onPick }: { title: string; rows: [string, number][]; active: string; onPick: (value: string) => void }) {
  const top = rows[0]?.[1] || 1
  return (
    <div className="cad-details-breakdown">
      <span>{title}</span>
      {rows.length ? (
        rows.map(([label, count]) => (
          <button type="button" key={label} aria-pressed={active === label} onClick={() => onPick(active === label ? '' : label)}>
            <em>{label}</em>
            <i style={{ width: `${(count / top) * 100}%` }} />
            <b>{count}</b>
          </button>
        ))
      ) : (
        <p>Sem dados.</p>
      )}
    </div>
  )
}

function Field({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === '') return null
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function Detail({ entry }: { entry: CadLiveEntry }) {
  const materials = Object.entries(entry.materials || {})
  return (
    <article className="cad-details-card" aria-label={`Detalhes da ocorrência ${entry.occurrence}`}>
      <header>
        <div>
          <span>OCORRÊNCIA {entry.occurrence}</span>
          <h3>{entry.nature || 'Natureza não informada'}</h3>
          <small>
            {dateTime(entry.date)} {entry.time} · {[entry.municipality, entry.neighborhood].filter(Boolean).join(' / ') || 'Local não informado'}
          </small>
        </div>
        <strong className={isClosed(entry) ? 'closed' : 'open'}>{entry.status || (isClosed(entry) ? 'Encerrada' : 'Em aberto')}</strong>
      </header>
      <section>
        <h4>Atendimento</h4>
        <dl>
          <Field label="Guarnição" value={entry.team} />
          <Field label="Despacho" value={[entry.dispatch_status, entry.dispatch_role].filter(Boolean).join(' · ')} />
          <Field label="Unidade" value={entry.unit} />
          <Field label="Natureza geral" value={entry.general_nature} />
          <Field label="Tipificação no atendimento" value={entry.attendance_nature} />
          <Field label="Solução" value={entry.solution} />
          <Field label="Fechamento" value={dateTime(entry.closed_at || '')} />
          <Field label="Tempo percorrido" value={entry.elapsed} />
        </dl>
      </section>
      <section>
        <h4>Local</h4>
        <dl>
          <Field label="Endereço" value={entry.address} />
          <Field label="Complemento" value={entry.complement} />
          <Field label="Ponto de referência" value={entry.reference} />
          <Field label="Estabelecimento" value={entry.establishment} />
          <Field label="Ambiente" value={entry.environment} />
          <Field
            label="Coordenadas"
            value={entry.latitude != null && entry.longitude != null ? `${entry.latitude.toFixed(5)}, ${entry.longitude.toFixed(5)}` : ''}
          />
        </dl>
        {entry.latitude != null && entry.longitude != null && (
          <a
            className="cad-details-maplink"
            href="#mapa-criminal"
            onClick={() => sessionStorage.setItem(MAP_FOCUS_KEY, `${entry.latitude},${entry.longitude}`)}
          >
            Ver no mapa criminal
          </a>
        )}
      </section>
      {materials.length > 0 && (
        <section>
          <h4>Materiais informados</h4>
          <dl>
            {materials.map(([label, value]) => (
              <Field key={label} label={label} value={value} />
            ))}
          </dl>
        </section>
      )}
      {entry.summary && (
        <section>
          <h4>Texto para divulgação</h4>
          <p className="cad-details-summary">{entry.summary}</p>
        </section>
      )}
      <section>
        <h4>Linha do tempo</h4>
        <ol className="cad-details-timeline">
          <li>
            <time>{clock(entry.first_seen)}</time> Vista pela primeira vez pelo GTB
          </li>
          {(entry.history || []).map((item, index) => (
            <li key={index}>
              <time>{clock(item.at)}</time> {item.field}: {item.before ? `${item.before} → ` : ''}
              <b>{item.after}</b>
            </li>
          ))}
        </ol>
        <small className="muted">Mudanças percebidas entre as leituras; a hora é a da leitura, não a do registro no CAD.</small>
      </section>
    </article>
  )
}

/** Tela "CAD ao vivo": ocorrências de hoje lidas do CAD, com resumo, filtros e detalhes. Só no aplicativo local. */
export function CadLiveDetails() {
  const client = useQueryClient()
  const live = useQuery({
    queryKey: ['cad-live'],
    queryFn: getCadLive,
    refetchInterval: query => (query.state.data?.running ? 3000 : 15000),
  })
  const ack = useMutation({ mutationFn: acknowledgeCadLive, onSuccess: data => client.setQueryData(['cad-live'], data) })
  const [city, setCity] = useState('')
  const [status, setStatus] = useState('')
  const [nature, setNature] = useState('')
  const [search, setSearch] = useState('')
  const [onlyNew, setOnlyNew] = useState(false)
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [selected, setSelected] = useState(() => sessionStorage.getItem(SELECTED_KEY) || '')
  useEffect(() => {
    const read = () => {
      const value = sessionStorage.getItem(SELECTED_KEY)
      if (value) setSelected(value)
    }
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const entries = live.data?.entries || []
  const visible = useMemo(
    () =>
      entries.filter(
        entry =>
          (!city || entry.municipality === city) &&
          (!status || (entry.status || 'Não informado') === status) &&
          (!nature || (entry.nature || 'Não informado') === nature) &&
          (!onlyNew || entry.new) &&
          (!onlyOpen || !isClosed(entry)) &&
          (!search ||
            fold(
              [entry.occurrence, entry.nature, entry.neighborhood, entry.address, entry.status, entry.team, entry.reference].join(' '),
            ).includes(fold(search))),
      ),
    [entries, city, status, nature, onlyNew, onlyOpen, search],
  )
  const current = visible.find(entry => entry.occurrence === selected) || visible[0]
  const state = tickerState(live.data, live.isError)
  const hours = hourly(visible)
  const peak = Math.max(1, ...hours)
  const open = entries.filter(entry => !isClosed(entry)).length
  const clear = () => {
    setCity('')
    setStatus('')
    setNature('')
    setSearch('')
    setOnlyNew(false)
    setOnlyOpen(false)
  }
  return (
    <section className="cad-details" aria-label="CAD ao vivo">
      <header className="cad-details-head">
        <div>
          <p className="eyebrow">Ocorrências de hoje · 10º BPM</p>
          <h2>CAD ao vivo</h2>
          <p className="muted">
            Leitura periódica da sessão do CAD aberta neste computador. Os dados ficam só na memória local e não vão para o site online.
          </p>
        </div>
        <div className={`cad-details-state ${state.tone}`}>
          <strong>
            <span aria-hidden="true" />
            {state.label}
          </strong>
          <small>
            Última leitura {clock(live.data?.last_poll)} · próxima {clock(live.data?.next_poll)}
          </small>
          {live.data?.error && <small className="error">{live.data.error}</small>}
        </div>
      </header>
      <CadAlertControls />
      <div className="cad-details-kpis">
        <article>
          <span>HOJE</span>
          <strong>{live.data?.total ?? 0}</strong>
        </article>
        <article className="new">
          <span>NOVAS</span>
          <strong>{live.data?.new_count ?? 0}</strong>
          {!!live.data?.new_count && (
            <button type="button" onClick={() => ack.mutate()} disabled={ack.isPending}>
              Marcar como vistas
            </button>
          )}
        </article>
        <article>
          <span>EM ABERTO</span>
          <strong>{open}</strong>
        </article>
        <article>
          <span>ENCERRADAS</span>
          <strong>{entries.length - open}</strong>
        </article>
      </div>
      {entries.length > 0 && (
        <>
          <div className="cad-details-hours" aria-label="Ocorrências por hora">
            {hours.map((count, hour) => (
              <div key={hour} title={`${hour}h: ${count} ocorrência(s)`}>
                <i style={{ height: `${(count / peak) * 100}%` }} />
                <small>{hour}</small>
              </div>
            ))}
          </div>
          <div className="cad-details-breakdowns">
            <Breakdown title="POR MUNICÍPIO" rows={countBy(entries, entry => entry.municipality)} active={city} onPick={setCity} />
            <Breakdown title="POR SITUAÇÃO" rows={countBy(entries, entry => entry.status)} active={status} onPick={setStatus} />
            <Breakdown title="POR NATUREZA" rows={countBy(entries, entry => entry.nature)} active={nature} onPick={setNature} />
          </div>
          <div className="cad-details-filters">
            <label>
              Buscar
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Ocorrência, endereço, guarnição" />
            </label>
            <label className="cad-live-check">
              <input type="checkbox" checked={onlyNew} onChange={event => setOnlyNew(event.target.checked)} /> Só novas
            </label>
            <label className="cad-live-check">
              <input type="checkbox" checked={onlyOpen} onChange={event => setOnlyOpen(event.target.checked)} /> Só em aberto
            </label>
            <button type="button" onClick={clear}>
              Limpar filtros
            </button>
          </div>
          <div className="cad-details-body">
            <ul className="cad-details-list" aria-label="Ocorrências">
              {visible.map(entry => (
                <li key={entry.occurrence}>
                  <button
                    type="button"
                    aria-current={current?.occurrence === entry.occurrence || undefined}
                    className={entry.new ? 'new' : ''}
                    onClick={() => {
                      setSelected(entry.occurrence)
                      sessionStorage.setItem(SELECTED_KEY, entry.occurrence)
                    }}
                  >
                    <time>{entry.time || '—'}</time>
                    <span>
                      <b>{entry.nature || 'Natureza não informada'}</b>
                      <small>
                        {[entry.municipality, entry.neighborhood].filter(Boolean).join(' / ')} · {entry.status || 'Sem situação'}
                        {entry.team ? ` · ${entry.team}` : ''}
                      </small>
                    </span>
                    {entry.new && <em>nova</em>}
                  </button>
                </li>
              ))}
              {!visible.length && <li className="muted">Nenhuma ocorrência com esses filtros.</li>}
            </ul>
            {current ? <Detail entry={current} /> : <div className="cad-details-card muted">Escolha uma ocorrência.</div>}
          </div>
          <small className="muted">
            {visible.length} de {entries.length} ocorrência(s) de hoje.
          </small>
        </>
      )}
      {!entries.length && (
        <p className="empty">{live.data?.last_poll ? 'Nenhuma ocorrência do 10º BPM hoje até agora.' : 'Entre no CAD abaixo para iniciar a leitura.'}</p>
      )}
      <details className="cad-details-connection" open={!live.data?.enabled}>
        <summary>Conexão com o CAD e intervalo de leitura</summary>
        <CadLive controlsOnly />
      </details>
    </section>
  )
}
