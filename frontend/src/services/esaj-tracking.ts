import type { EsajOrigin, EsajTracked, EsajTrackingFilter } from './api'
import { restitutionText } from './esaj'

export const trackingFilters: { value: EsajTrackingFilter; label: string }[] = [
  { value: 'todos', label: 'Todos os processos' },
  { value: 'novidades', label: 'Com movimentação nova' },
  { value: 'em_curso', label: 'Em curso' },
  { value: 'encerrados', label: 'Encerrados (arquivado, trânsito, extinto)' },
  { value: 'parados', label: 'Parados há mais de 180 dias' },
  { value: 'com_pedido', label: 'Com pedido de incineração ou destruição' },
  { value: 'restituicao', label: 'Com termo de restituição ou devolução' },
  { value: 'pendentes', label: 'Aguardando leitura ou com falha' },
]

export const sourceLabels: Record<string, string> = {
  tco_cad: 'TCO do CAD', materiais: 'Materiais apreendidos', lista_principal: 'Lista importada', lista_tco: 'Lista de TCO',
}
export const materialLabels: Record<string, string> = {
  drogas: 'Drogas', armas: 'Armas', veiculos: 'Veículos/trânsito', som: 'Som/sossego', outros: 'Outros',
}

/** Cor do status real: encerrado, em fase decisiva, em curso ou sem leitura. */
export function statusTone(code: string): 'closed' | 'decisive' | 'active' | 'muted' {
  if (['arquivado', 'transitado', 'extinto'].includes(code)) return 'closed'
  if (['sentenciado', 'acordo', 'audiencia'].includes(code)) return 'decisive'
  if (['pendente', 'sem_acesso', 'fora_tjal'].includes(code)) return 'muted'
  return 'active'
}

export const brDate = (iso: string) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : ''

export function originText(origin: EsajOrigin): string {
  const parts = [sourceLabels[origin.fonte] || origin.fonte]
  if (origin.ocorrencia) parts.push(`ocorrência ${origin.ocorrencia}`)
  if (origin.data) parts.push(brDate(origin.data))
  return parts.join(' · ')
}

export function idleLabel(days: number | null): string {
  if (days === null) return ''
  if (days < 1) return 'hoje'
  if (days < 60) return `há ${days} dias`
  return days < 730 ? `há ${Math.round(days / 30)} meses` : `há ${Math.floor(days / 365)} anos`
}

/** Planilha CSV (separador ;) do acompanhamento, na ordem da tela. */
export function trackingCsv(items: EsajTracked[]): string {
  const cell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`
  const header = ['Processo', 'Status real', 'Desde', 'Movimentação que define o status', 'Situação no eSAJ', 'Última movimentação',
    'Data da última movimentação', 'Dias sem movimentação', 'Origem', 'Material', 'Data do fato', 'Classe', 'Vara', 'Pedido de destruição', 'Termo de restituição ou devolução']
  const rows = items.map(item => [item.numero, item.status_real.rotulo, brDate(item.status_real.data), item.status_real.detalhe,
    item.situacao, item.ultima_movimentacao?.descricao || '', brDate(item.data_ultima_movimentacao), item.dias_sem_movimentacao ?? '',
    item.origens.map(originText).join(' | '), item.materiais_origem.map(name => materialLabels[name] || name).join(', '),
    brDate(item.data_referencia), item.classe, item.vara, item.pedido_destruicao ? 'Sim' : '', restitutionText(item)].map(cell).join(';'))
  return '﻿' + [header.map(cell).join(';'), ...rows].join('\r\n')
}
