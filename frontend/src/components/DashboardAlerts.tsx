import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset } from '../services/api'
import { alertText, detectAlerts } from '../services/insights-model'

/** Faixa do dashboard com os alertas mais fortes; some quando não há alerta. */
export function DashboardAlerts({ onOpen }: { onOpen: () => void }) {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const alerts = useMemo(() => query.data ? detectAlerts(query.data.rows).slice(0, 3) : [], [query.data])
  if (!alerts.length) return null
  return <section className="panel dashboard-alerts" aria-label="Alertas de aumento">
    <div className="section-head"><div><p className="eyebrow">Central de inteligência</p><h2>Alertas de aumento fora do padrão</h2></div><button type="button" onClick={onOpen}>Ver todos →</button></div>
    <div className="alert-list">{alerts.map(alert => <article key={alert.indicator + alert.scope} className={`insight-alert ${alert.severity}`}><span className="alert-badge">{alert.severity === 'alta' ? 'Alta' : 'Moderada'}</span><p>{alertText(alert)}</p></article>)}</div>
  </section>
}
