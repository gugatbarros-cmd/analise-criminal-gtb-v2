import { useQuery } from '@tanstack/react-query'
import { getCadLive, type CadLive, type CadLiveEntry } from '../services/api'
import { liveSummary } from './CadLive'
import { CadQuickLogin } from './CadQuickLogin'
import '../cad-ticker.css'

/** Ocorrência escolhida na faixa, aberta em seguida na tela CAD ao vivo. */
export const SELECTED_KEY = 'gtb-cad-live-selected'
/** Coordenada pedida pela tela CAD ao vivo ("Ver no mapa"), lida ao abrir o mapa criminal. */
export const MAP_FOCUS_KEY = 'gtb-map-focus'

const clock = (value: string | null) =>
  value ? new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—'

/** Situação da leitura do CAD em poucas palavras, para o selo da faixa. */
export function tickerState(live: CadLive | undefined, failed: boolean): { tone: 'on' | 'wait' | 'off' | 'error'; label: string } {
  if (failed) return { tone: 'error', label: 'SEM CONEXÃO COM O SERVIÇO LOCAL' }
  if (!live) return { tone: 'wait', label: 'CONSULTANDO CAD…' }
  if (live.error) return { tone: 'error', label: 'ERRO NA LEITURA DO CAD' }
  if (!live.enabled) return { tone: 'off', label: 'CAD TEMPO REAL DESLIGADO' }
  if (!live.session_active) return { tone: 'wait', label: 'AGUARDANDO LOGIN NO CAD' }
  if (live.running) return { tone: 'on', label: 'LENDO O CAD AGORA' }
  if (!live.in_hours) return { tone: 'wait', label: 'FORA DO HORÁRIO DE LEITURA' }
  return { tone: 'on', label: `CAD AO VIVO · ${clock(live.last_poll)}` }
}

export function tickerText(entry: CadLiveEntry): string {
  return [
    entry.new ? 'NOVA' : '',
    entry.time,
    entry.nature || 'Natureza não informada',
    [entry.municipality, entry.neighborhood].filter(Boolean).join(' / '),
    entry.status ? `Situação: ${entry.status}` : '',
    entry.team ? `Guarnição: ${entry.team}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Faixa de informação do dashboard com as ocorrências de hoje lidas do CAD.
 * Usa a mesma leitura periódica de "CAD em tempo real" (só no aplicativo local);
 * os dados ficam neste computador e não entram na sincronização online.
 */
export function CadTicker() {
  const live = useQuery({
    queryKey: ['cad-live'],
    queryFn: getCadLive,
    refetchInterval: query => (query.state.data?.running ? 3000 : 15000),
  })
  const state = tickerState(live.data, live.isError)
  const entries = [...(live.data?.entries || [])].sort((a, b) => (b.time || '').localeCompare(a.time || ''))
  const message = live.data ? liveSummary(live.data) : live.isError ? 'O serviço local do GTB não respondeu.' : 'Consultando…'
  return (
    <div className="cad-ticker-row">
    <section className={`cad-ticker ${state.tone}`} aria-label="Ocorrências do CAD em tempo real">
      <a className="cad-ticker-badge" href="#cad-ao-vivo" title="Abrir a tela CAD ao vivo">
        <span aria-hidden="true" />
        {state.label}
      </a>
      <div className="cad-ticker-counts" role="status">
        <b>{live.data?.total ?? 0}</b> hoje
        {!!live.data?.new_count && <em>{live.data.new_count} nova(s)</em>}
      </div>
      <div className="cad-ticker-track">
        {entries.length ? (
          <div className="cad-ticker-move" style={{ animationDuration: `${Math.max(30, entries.length * 7)}s` }}>
            {[0, 1].map(copy => (
              <ul key={copy} aria-hidden={copy === 1 || undefined}>
                {entries.map(entry => (
                  <li key={`${copy}-${entry.occurrence}`} className={entry.new ? 'new' : ''}>
                    <a
                      href="#cad-ao-vivo"
                      tabIndex={copy === 1 ? -1 : undefined}
                      onClick={() => sessionStorage.setItem(SELECTED_KEY, entry.occurrence)}
                    >
                      {tickerText(entry)}
                    </a>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        ) : (
          <p className="cad-ticker-message">{message}</p>
        )}
      </div>
    </section>
    <CadQuickLogin />
    </div>
  )
}
