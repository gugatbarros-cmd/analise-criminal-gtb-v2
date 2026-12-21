import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset } from '../services/api'
import { alertText, detectAlerts } from '../services/insights-model'
import { nearRepeatAlerts, reinforcementText } from '../services/advanced-analysis'

/** Relógio que avança a cada minuto, para os prazos de reforço vencerem sem recarregar a tela. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(timer) }, [])
  return now
}

/** Faixa do dashboard com os reforços por repetição próxima e os alertas mais fortes; some quando não há alerta. */
export function DashboardAlerts({ onOpen }: { onOpen: () => void }) {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const now = useMinute()
  const alerts = useMemo(() => query.data ? detectAlerts(query.data.rows).slice(0, 3) : [], [query.data])
  // O teste de Knox é o cálculo pesado: refeito quando a base ou o dia mudam; o prazo de 48 h é conferido a cada minuto.
  const knoxDay = now.toDateString()
  const repeat = useMemo(() => query.data ? nearRepeatAlerts(query.data.rows, new Date(knoxDay)) : null, [query.data, knoxDay])
  const reinforcement = useMemo(() => repeat ? repeat.alerts.filter(alert => new Date(alert.deadline) > now) : [], [repeat, now])
  if (!alerts.length && !reinforcement.length) return null
  return <section className="panel dashboard-alerts" aria-label="Alertas de aumento">
    <div className="section-head"><div><p className="eyebrow">Central de inteligência</p><h2>{reinforcement.length ? 'Reforço e alertas fora do padrão' : 'Alertas de aumento fora do padrão'}</h2></div><button type="button" onClick={onOpen}>Ver todos →</button></div>
    <div className="alert-list">
      {repeat?.pattern && reinforcement.map(alert => <article key={alert.latitude + ':' + alert.longitude} className="insight-alert alta reinforcement"><span className="alert-badge">Reforço 48 h · repetição próxima</span><p>{reinforcementText(alert, repeat.pattern!)}</p></article>)}
      {alerts.map(alert => <article key={alert.indicator + alert.scope} className={`insight-alert ${alert.severity}`}><span className="alert-badge">{alert.severity === 'alta' ? 'Alta' : 'Moderada'}</span><p>{alertText(alert)}</p></article>)}
    </div>
  </section>
}
