/** Converte o destino do menu (ou do endereço #) na tela correspondente. */
export function pageForTarget(target: string): string {
  if (!target || ['dashboard', 'indicadores', 'andamento'].includes(target)) return 'dashboard'
  if (['mvi', 'mvi-cad', 'mvi-neac'].includes(target)) return 'mvi'
  if (target === 'operacoes') return 'mandados'
  if (target in intelligenceTargets) return 'inteligencia'
  return target
}

/** Telas sem os filtros de ano e município do painel. */
export const pagesWithoutFilters = new Set(['importacoes', 'perfil', 'online-sync', 'usuarios', 'armazenamento', 'materiais-apreendidos', 'painel-tv', 'checagem-iml', 'homicidios', 'cad-ao-vivo', 'esaj', 'cartao-programa'])

/** Itens do menu que abrem a central de inteligência já na aba correspondente. */
export const intelligenceTargets: Record<string, 'alertas' | 'boletim' | 'tendencia'> = {
  inteligencia: 'alertas', 'boletim-semanal': 'boletim', 'metas-indicadores': 'tendencia',
}

/** Área da tela onde o item do menu deve abrir (o id do elemento); sem id, abre no início. */
export function areaForTarget(target: string): string {
  if (target in intelligenceTargets) return 'inteligencia'
  return target
}
