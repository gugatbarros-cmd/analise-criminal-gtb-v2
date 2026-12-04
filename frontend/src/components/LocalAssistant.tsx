import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAssistantStatus, getInsightsDataset, getMunicipalityOverview, interpretQuestion, rewriteAnswer, type Summary } from '../services/api'
import { aiIndicatorHints, answerParsed, answerQuestion, followUp, insightIndicators, interpretationLabel, isFollowUp, mergeParsed, parseQuestion, parsedFromAi, referenceDay, toInterpretation, type ParsedQuestion } from '../services/insights-model'
import { bpmCities } from '../services/report-model'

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

const indicatorMap = Object.fromEntries(insightIndicators.map(item => [item.id, aiIndicatorHints[item.id]]))
const canAnswer = (parsed: ParsedQuestion) => !!parsed.indicator || parsed.intent === 'alerts' || parsed.intent === 'series'

export function LocalAssistant({ summary, year, municipality, aiAllowed = false }: { summary?: Summary; year?: number; municipality?: string; aiAllowed?: boolean }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('Faça uma pergunta sobre indicadores, períodos, municípios, bairros, horários, alertas, séries ou projeções.')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [useAi, setUseAi] = useState(false)
  const [last, setLast] = useState<ParsedQuestion | null>(null)
  const [computed, setComputed] = useState<{ question: string; answer: string } | null>(null)
  const cities = useQuery({ queryKey: ['assistant-municipalities', year], queryFn: () => getMunicipalityOverview(year) })
  const insights = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const ai = useQuery({ queryKey: ['assistant-ai'], queryFn: getAssistantStatus, enabled: aiAllowed, staleTime: 60000, retry: false })
  const aiReady = aiAllowed && !!ai.data?.available
  const show = (text: string, explanation = '', calculated = false) => {
    setAnswer(text); setNote(explanation); setComputed(calculated ? { question, answer: text } : null)
  }
  const respond = async () => {
    if (!summary) { show('Os indicadores ainda estão carregando. Aguarde e tente novamente.'); return }
    const data = insights.data
    const text = normalized(question)
    if (data) {
      const reference = referenceDay(data.rows)
      const answerWith = (parsed: ParsedQuestion, explanation: string) => {
        if (municipality && !parsed.city) parsed.city = municipality
        setLast(parsed)
        show(answerParsed(parsed, data), explanation, true)
      }
      // 1. Continuação da pergunta anterior: troca só o que foi dito agora.
      if (last && isFollowUp(question)) { const parsed = followUp(last, question, reference); answerWith(parsed, `Continuação da pergunta anterior: ${interpretationLabel(parsed)}.`); return }
      // 2. Regras: instantâneas e exatas quando reconhecem o indicador.
      const rules = parseQuestion(question, reference)
      if (canAnswer(rules)) { answerWith(rules, ''); return }
      // 3. IA local só quando as regras não entenderam; o que as regras viram prevalece.
      if (aiReady && useAi && !/cidade|municipio|base|fonte|import|resumo|situacao/.test(text)) {
        setBusy('As regras não reconheceram o indicador; interpretando com a IA local… em computador sem placa de vídeo, pode levar alguns minutos.')
        let failure = ''
        try {
          const reply = await interpretQuestion(question, reference, indicatorMap, bpmCities, last ? toInterpretation(last) : null)
          const understood = parsedFromAi(reply, reference)
          const parsed = understood && mergeParsed(rules, understood, question, reference)
          if (parsed && canAnswer(parsed)) { answerWith(parsed, `Entendi pela IA local: ${interpretationLabel(parsed)}. Confira se é isso.`); return }
          failure = understood ? 'A IA local também não identificou o indicador.' : 'A IA devolveu uma interpretação inválida.'
        } catch {
          failure = 'A IA local não respondeu agora.'
        } finally { setBusy('') }
        show(`${failure} Informe o indicador na pergunta, por exemplo: "roubos em Igaci em outubro comparado a setembro" ou "onde ocorreram mais tentativas este ano?".`)
        return
      }
    }
    if (/cidade|municipio/.test(text)) {
      const top = cities.data?.[0]
      show(top ? `${top.municipality} possui o maior volume importado no recorte: ${top.total.toLocaleString('pt-BR')} registros somados por fonte. Isso não representa ocorrências únicas.` : 'Nenhum município possui registros no recorte atual.')
    } else if (/base|fonte|import/.test(text)) {
      show(`Bases no recorte: CAD ${summary.by_source.mvi_cad}, NEAC ${summary.by_source.mvi_neac}, ocorrências ${summary.by_source.ocorrencias}, armas ${summary.by_source.armas}, drogas ${summary.by_source.drogas} e guarnições ${summary.by_source.guarnicoes}. São contagens independentes.`)
    } else if (/resumo|indicador|situacao|total/.test(text)) show(`Resumo${year ? ` de ${year}` : ''}${municipality ? ` em ${municipality}` : ''}: MVI CAD ${summary.mvi_cad}, MVI NEAC ${summary.mvi_neac}, CVP ${summary.cvp}, tentativas ${summary.tentativas}, TCO ${summary.tco}, mandados ${summary.mandados}, visitas ${summary.visitas} e sossego ${summary.sossego}.`, '', true)
    else if (data) show(answerQuestion(question, data))
    else show('Posso responder sobre resumo, bases, municípios, indicadores por período, onde e quando ocorrem, alertas, séries e projeções. Não consulto pessoas nem envio informações para serviços externos.')
  }
  const rewrite = async () => {
    if (!computed) return
    setBusy('Reescrevendo em texto corrido com a IA local…')
    try {
      const result = await rewriteAnswer(computed.question, computed.answer)
      setAnswer(result.text)
      setNote(result.rewritten ? 'Texto reescrito pela IA local a partir dos números calculados; os números foram conferidos.' : result.note)
    } catch {
      setNote('A IA local não respondeu agora; mantida a resposta calculada.')
    } finally { setBusy('') }
  }
  return <section className="panel local-assistant"><div className="section-head"><div><p className="eyebrow">Soluções IA · Stiven</p><h2>Assistente analítico local</h2></div><span>Sem envio externo</span></div>
    <p className="muted">Interpreta perguntas em português e calcula a resposta no próprio computador, sobre os fatos já processados (indicador, período, município, bairro e horário). Não consulta nomes ou ocorrências individuais.</p>
    <div className="assistant-suggestions">{suggestions.map(([label, text]) => <button type="button" key={label} onClick={() => setQuestion(text)}>{label}</button>)}</div>
    <label>Pergunta<textarea value={question} maxLength={300} placeholder="Ex.: roubos em Igaci nos últimos 30 dias comparado ao período anterior" onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && question.trim() && !busy) { event.preventDefault(); void respond() } }} /></label>
    {aiReady && <label className="assistant-ai-toggle"><input type="checkbox" checked={useAi} onChange={event => setUseAi(event.target.checked)} /> Usar a IA local ({ai.data?.model}) quando as regras não entenderem a pergunta. Em computador com 8 GB de RAM e sem placa de vídeo, pode levar alguns minutos.</label>}
    <div className="assistant-actions"><button type="button" className="primary" disabled={!question.trim() || !!busy} onClick={() => void respond()}>Analisar localmente</button>
      {aiReady && computed && <button type="button" disabled={!!busy} onClick={() => void rewrite()}>Reescrever em texto corrido (IA)</button>}</div>
    {busy && <p className="muted" role="status">{busy}</p>}
    <div className="assistant-answer" role="status" style={{ whiteSpace: 'pre-line' }}>{answer}</div>
    {note && <p className="muted assistant-note">{note}</p>}</section>
}
