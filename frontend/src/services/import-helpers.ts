import type { Source } from './api'

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Base provável pelo nome do arquivo exportado (nomes das grades do CAD e da planilha do NEAC). */
export function sourceFromFilename(name: string): Source | null {
  const text = fold(name)
  if (text.includes('envolvidos_pesquisa')) return 'mvi_cad'
  if (text.includes('cvli') || text.includes('neac')) return 'mvi_neac'
  if (text.includes('droga')) return 'drogas'
  if (text.includes('arma')) return 'armas'
  if (text.includes('guarnic')) return 'guarnicoes'
  if (text.includes('tb_ocor_consulta') || text.includes('ocorrenc')) return 'ocorrencias'
  return null
}

export type PeriodPreset = 'last7' | 'month' | 'lastMonth'
export const periodPresets: { id: PeriodPreset; label: string }[] = [
  { id: 'last7', label: 'Últimos 7 dias' }, { id: 'month', label: 'Mês atual' }, { id: 'lastMonth', label: 'Mês anterior' },
]
const iso = (date: Date) => date.toISOString().slice(0, 10)

/** Intervalo pronto a partir de hoje (AAAA-MM-DD, data local). */
export function periodRange(preset: PeriodPreset, today: string): { start: string; end: string } {
  const day = new Date(`${today}T00:00:00Z`)
  if (preset === 'last7') return { start: iso(new Date(day.getTime() - 6 * 86400000)), end: today }
  if (preset === 'month') return { start: `${today.slice(0, 8)}01`, end: today }
  const firstOfMonth = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1))
  const lastOfPrevious = new Date(firstOfMonth.getTime() - 86400000)
  return { start: `${iso(lastOfPrevious).slice(0, 8)}01`, end: iso(lastOfPrevious) }
}

export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export const cadSteps = ['Bases e período', 'Acesso ao CAD', 'Consulta e download', 'Importação'] as const

/** Etapa atual da importação do CAD: 0 a 3 em andamento, 4 concluída. */
export function cadStep(phase?: string): number {
  if (!phase || ['idle', 'ready', 'error', 'cancelled', 'disconnecting'].includes(phase)) return 0
  if (['opening', 'token', 'verifying'].includes(phase)) return 1
  if (['filtering', 'downloading'].includes(phase)) return 2
  if (['validating', 'importing'].includes(phase)) return 3
  return phase === 'complete' ? 4 : 0
}
