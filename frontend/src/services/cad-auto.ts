import type { CadStatus } from './api'

const ENTERING = ['opening', 'token', 'verifying']
const IDLE = ['ready', 'complete', 'error', 'cancelled']

/** Dia local no formato AAAA-MM-DD, o mesmo que o backend grava em auto_day. */
export function localDay(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Quando pedir ao backend a verificação automática do CAD: sempre ao abrir o sistema
 * (reaproveita o token em vigor) e, com a sessão aberta e parada, uma vez a cada novo dia.
 */
export function shouldRunCadAuto(status: CadStatus | undefined, today: string, opening: boolean): boolean {
  if (status && ENTERING.includes(status.phase)) return false
  if (opening) return true
  return !!status?.session_active && IDLE.includes(status.phase) && status.auto_day !== today
}
