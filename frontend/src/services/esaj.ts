import type { EsajFilter, EsajProcess, EsajState } from './api'

export const esajFilters: { value: EsajFilter; label: string }[] = [
  { value: 'com_pedido', label: 'Com pedido de incineração ou destruição' },
  { value: 'incineracao', label: 'Somente incineração' },
  { value: 'destruicao', label: 'Somente destruição' },
  { value: 'sem_pedido', label: 'Consultados sem pedido' },
  { value: 'pendentes', label: 'Não consultados ou com falha' },
  { value: 'todos', label: 'Todos os processos' },
]

export const esajStateLabels: Record<EsajState, string> = {
  pendente: 'Aguardando consulta', consultado: 'Consultado', nao_encontrado: 'Não encontrado',
  restrito: 'Acesso restrito', fora_tjal: 'Fora do TJAL', erro: 'Falha na consulta',
}

const kindLabels: Record<string, string> = { incineracao: 'Incineração', destruicao: 'Destruição' }
const materialLabels: Record<string, string> = { drogas: 'Drogas', armas: 'Armas' }

export function requestLabel(item: Pick<EsajProcess, 'tipos' | 'materiais'>): string {
  if (!item.tipos.length) return ''
  const kinds = item.tipos.map(kind => kindLabels[kind] || kind).join(' e ')
  const materials = item.materiais.map(material => materialLabels[material] || material).join(', ')
  return materials ? `${kinds} · ${materials}` : kinds
}

/** Planilha CSV (separador ;) dos processos escolhidos, para encaminhar a incineração. */
export function esajCsv(items: EsajProcess[]): string {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`
  const header = ['Processo', 'Situação', 'Classe', 'Vara', 'Pedido', 'Data do pedido', 'Movimentação do pedido', 'Consultado em']
  const rows = items.map(item => {
    const hit = item.movimentos_destruicao[0]
    return [item.numero, item.situacao, item.classe, item.vara, requestLabel(item), hit?.data || '', hit?.descricao || '',
      item.consultado_em ? new Date(item.consultado_em).toLocaleString('pt-BR') : ''].map(cell).join(';')
  })
  return '﻿' + [header.map(cell).join(';'), ...rows].join('\r\n')
}

export function progressPercent(done: number, total: number): number {
  return total ? Math.min(100, Math.round((done / total) * 100)) : 0
}
