import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset, getMunicipalityOverview, type Summary } from '../services/api'
import { answerQuestion, parseQuestion, referenceDay } from '../services/insights-model'

function normalized(value: string) { return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() }

const suggestions = [
  ['Resumo', 'Resumo dos indicadores'],
  ['Comparar meses', 'Roubos em Palmeira dos Índios em outubro comparado a setembro'],
  ['Onde', 'Onde ocorreram mais tentativas de homicídio este ano?'],
  ['Quando', 'Em que dia e horário acontecem os CVP?'],
  ['Alertas', 'Há algum alerta de aumento?'],
  ['Séries', 'Existem séries de roubos parecidos?'],
  ['Projeção', 'Projeção de MVI para o ano'],
] as const

export function LocalAssistant({ summary, year, municipality }: { summary?: Summary; year?: number; municipality?: string }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('Faça uma pergunta sobre indicadores, períodos, municípios, bairros, horários, alertas, séries ou projeções.')
  const cities = useQuery({ queryKey: ['assistant-municipalities', year], queryFn: () => getMunicipalityOverview(year) })
  const insights = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const respond = () => {
    const text = normalized(question)
    if (!summary) { setAnswer('Os indicadores ainda estão carregando. Aguarde e tente novamente.'); return }
    const parsed = insights.data ? parseQuestion(question, referenceDay(insights.data.rows)) : null
    if (insights.data && parsed && (parsed.indicator || parsed.intent === 'alerts' || parsed.intent === 'series')) {
      const scoped = municipality && !parsed.city ? `${question} em ${municipality}` : question
      setAnswer(answerQuestion(scoped, insights.data)); return
    }
    if (/cidade|municipio/.test(text)) {
      const top = cities.data?.[0]
      setAnswer(top ? `${top.municipality} possui o maior volume importado no recorte: ${top.total.toLocaleString('pt-BR')} registros somados por fonte. Isso não representa ocorrências únicas.` : 'Nenhum município possui registros no recorte atual.')
    } else if (/base|fonte|import/.test(text)) {
      setAnswer(`Bases no recorte: CAD ${summary.by_source.mvi_cad}, NEAC ${summary.by_source.mvi_neac}, ocorrências ${summary.by_source.ocorrencias}, armas ${summary.by_source.armas}, drogas ${summary.by_source.drogas} e guarnições ${summary.by_source.guarnicoes}. São contagens independentes.`)
    } else if (/resumo|indicador|situacao|total/.test(text)) setAnswer(`Resumo${year ? ` de ${year}` : ''}${municipality ? ` em ${municipality}` : ''}: MVI CAD ${summary.mvi_cad}, MVI NEAC ${summary.mvi_neac}, CVP ${summary.cvp}, tentativas ${summary.tentativas}, TCO ${summary.tco}, mandados ${summary.mandados}, visitas ${summary.visitas} e sossego ${summary.sossego}.`)
    else if (insights.data) setAnswer(answerQuestion(question, insights.data))
    else setAnswer('Posso responder sobre resumo, bases, municípios, indicadores por período, onde e quando ocorrem, alertas, séries e projeções. Não consulto pessoas nem envio informações para serviços externos.')
  }
  return <section className="panel local-assistant"><div className="section-head"><div><p className="eyebrow">Soluções IA · Stiven</p><h2>Assistente analítico local</h2></div><span>Sem envio externo</span></div>
    <p className="muted">Interpreta perguntas em português e calcula a resposta no próprio computador, sobre os fatos já processados (indicador, período, município, bairro e horário). Não consulta nomes ou ocorrências individuais.</p>
    <div className="assistant-suggestions">{suggestions.map(([label, text]) => <button type="button" key={label} onClick={() => setQuestion(text)}>{label}</button>)}</div>
    <label>Pergunta<textarea value={question} maxLength={300} placeholder="Ex.: roubos em Igaci nos últimos 30 dias comparado ao período anterior" onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && question.trim()) { event.preventDefault(); respond() } }} /></label>
    <button type="button" className="primary" disabled={!question.trim()} onClick={respond}>Analisar localmente</button>
    <div className="assistant-answer" role="status" style={{ whiteSpace: 'pre-line' }}>{answer}</div></section>
}
