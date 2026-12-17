import type { EsajHistory, EsajMovement, EsajTracked, EsajTracking } from '../services/api'

/** Arquivo gerado por scripts/gerar-demo-esaj.py: somente processos fictícios. */
export type EsajDemoData = {
  aviso: string
  referencia: string
  acompanhamento: EsajTracking
  detalhes: Record<string, { movimentos: EsajMovement[]; historico: EsajHistory[] }>
}

const CLOSED = new Set(['arquivado', 'transitado', 'extinto'])
const STALE_DAYS = 180
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const isoDay = (day: Date) => day.toISOString().slice(0, 10)
const daysBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86400000)

/** Os dias "em curso" e "sem movimentação" seguem a data de hoje, não a da geração dos dados. */
export function refreshDays(item: EsajTracked, today: Date): EsajTracked {
  const day = isoDay(today)
  const idle = item.data_ultima_movimentacao ? Math.max(0, daysBetween(item.data_ultima_movimentacao, day)) : null
  if (item.prazos.em_aberto === null || !item.marcos.entrada) return { ...item, dias_sem_movimentacao: idle }
  const open = Math.max(0, daysBetween(item.marcos.entrada, day))
  return { ...item, dias_sem_movimentacao: idle, prazos: { ...item.prazos, em_aberto: open, total: open } }
}

function matches(item: EsajTracked, filter: string): boolean {
  const code = item.status_real.codigo
  if (filter === 'novidades') return item.novidades.length > 0
  if (filter === 'com_pedido') return item.pedido_destruicao
  if (filter === 'restituicao') return !!item.restituicao
  if (filter === 'pendentes') return item.estado !== 'consultado'
  if (filter === 'encerrados') return CLOSED.has(code)
  if (filter === 'em_curso') return item.estado === 'consultado' && !CLOSED.has(code)
  if (filter === 'parados') return !CLOSED.has(code) && item.dias_sem_movimentacao !== null && item.dias_sem_movimentacao >= STALE_DAYS
  return true
}

/** Mesmos filtros e ordem do acompanhamento do GTB (backend gtb.esaj.tracking). */
export function demoTracking(data: EsajDemoData, params: URLSearchParams, today: Date): EsajTracking {
  const filter = params.get('filter') || 'todos'
  const source = params.get('source') || ''
  const material = params.get('material') || ''
  const status = params.get('status') || ''
  const term = fold((params.get('term') || '').trim()).slice(0, 120)
  const rows = data.acompanhamento.items.map(item => refreshDays(item, today)).filter(item => {
    if (source && !item.fontes.includes(source)) return false
    if (material && !item.materiais_origem.includes(material)) return false
    if (status && item.status_real.codigo !== status) return false
    if (!matches(item, filter)) return false
    if (!term) return true
    const moves = (data.detalhes[item.numero]?.movimentos || []).slice(0, 30).map(move => move.descricao)
    const text = [item.numero, item.situacao, item.classe, item.vara, ...item.origens.map(origin => `${origin.ocorrencia} ${origin.descricao} ${origin.cidade}`), ...moves].join(' ')
    return fold(text).includes(term)
  })
  const key = params.get('order') === 'fato'
    ? (item: EsajTracked) => `${item.data_referencia}|${item.data_ultima_movimentacao}`
    : (item: EsajTracked) => `${item.data_ultima_movimentacao}|${item.data_referencia}`
  rows.sort((a, b) => key(b).localeCompare(key(a)))
  return { ...data.acompanhamento, items: rows }
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Responde às chamadas da API do eSAJ com os dados fictícios; tudo o mais é recusado (somente consulta). */
export function esajDemoFetch(data: EsajDemoData, today = () => new Date()): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input), 'http://demo.local')
    if (init?.method && init.method !== 'GET') return reply({ detail: 'Demonstração somente para consulta.' }, 403)
    if (url.pathname === '/esaj/status') {
      return reply({ phase: 'idle', message: 'Demonstração com dados fictícios.', done: 0, total: 0, current: '', owner: '', list: '', session_active: false })
    }
    if (url.pathname === '/esaj/tracking') return reply(demoTracking(data, url.searchParams, today()))
    const detail = url.pathname.match(/^\/esaj\/processes\/([^/]+)$/)
    if (detail) {
      const numero = decodeURIComponent(detail[1])
      const item = data.acompanhamento.items.find(row => row.numero === numero)
      if (!item) return reply({ detail: 'Processo não encontrado.' }, 404)
      return reply({ ...refreshDays(item, today()), ...data.detalhes[numero] })
    }
    return reply({ detail: 'Indisponível na demonstração.' }, 404)
  }
}
