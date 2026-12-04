import type { AiJob, AiStatus } from './api'

export const aiInstruments = ['Arma de fogo', 'Arma branca', 'Outros meios', 'Não identificado'] as const

/** Rótulo do modelo com tamanho em GB, para escolher pelo que cabe na memória. */
export function modelLabel(model: AiStatus['models'][number]): string {
  const size = model.size ? ` · ${(model.size / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB` : ''
  return `${model.name}${model.parameters ? ` (${model.parameters})` : ''}${size}`
}

/** Modelos acima de 6 GB costumam travar computadores de 8 GB de RAM sem placa de vídeo. */
export function heavyModel(model: AiStatus['models'][number] | undefined): boolean {
  return !!model && model.size > 6 * 1024 ** 3
}

export function jobPercent(job: AiJob): number {
  return job.total ? Math.min(100, Math.round((job.processed / job.total) * 100)) : job.state === 'done' ? 100 : 0
}

export function confidenceLabel(value: number): string {
  if (value >= 0.85) return `alta (${Math.round(value * 100)}%)`
  if (value >= 0.6) return `média (${Math.round(value * 100)}%)`
  return `baixa (${Math.round(value * 100)}%)`
}
