import type { ComparisonFact } from './comparison-model'
import { fold } from './report-model'

export const municipalityPoints: Record<string, [number, number]> = {
  'Palmeira dos Índios': [-9.4057, -36.6328],
  Belém: [-9.5705, -36.4904],
  "Tanque d'Arca": [-9.5332, -36.4360],
  Maribondo: [-9.5835, -36.3044],
  Igaci: [-9.5369, -36.6338],
  Quebrangulo: [-9.3185, -36.4722],
  'Paulo Jacinto': [-9.3672, -36.3672],
  'Mar Vermelho': [-9.4474, -36.3881],
  'Estrela de Alagoas': [-9.3909, -36.7644],
  'Minador do Negrão': [-9.3123, -36.8696],
  Cacimbinhas: [-9.4012, -36.9911],
}
const cityNames = new Map(Object.keys(municipalityPoints).map(city => [fold(city), city]))

export const mapLayers = [
  { id: 'mvi', label: 'MVI NEAC', color: '#dc4251' },
  { id: 'cad', label: 'MVI CAD', color: '#e8bd69' },
  { id: 'cvp', label: 'CVP', color: '#e59445' },
  { id: 'tentativas', label: 'Tentativas', color: '#bd73d8' },
  { id: 'domestica', label: 'Violência doméstica', color: '#667ee7' },
  { id: 'tco', label: 'TCO', color: '#3aa0d8' },
  { id: 'mandados', label: 'Mandados', color: '#8d6e63' },
  { id: 'drogas', label: 'Drogas', color: '#2f9e5b' },
  { id: 'armas', label: 'Armas', color: '#4b5563' },
  { id: 'outros', label: 'Outras ocorrências', color: '#48b8a8' },
] as const
export type MapLayerId = typeof mapLayers[number]['id']
export type MapFact = { date: string; city: string; layer: MapLayerId; count: number; nature: string; indicators: string[]; address?: string; street?: string; neighborhood?: string; latitude?: number; longitude?: number
  /** Coordenada emprestada da ocorrência de mesmo número (drogas, armas e MVI sem coordenada própria). */
  linked?: boolean }
export function nearMunicipality(latitude: number, longitude: number, city: string): boolean {
  const center = municipalityPoints[city]
  if (!center || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return false
  const radians = Math.PI / 180
  const deltaLat = (latitude - center[0]) * radians
  const deltaLon = (longitude - center[1]) * radians
  const arc = Math.sin(deltaLat / 2) ** 2 + Math.cos(center[0] * radians) * Math.cos(latitude * radians) * Math.sin(deltaLon / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(arc))) <= 35
}
export const hasExactCoordinates = (fact: MapFact) => nearMunicipality(fact.latitude!, fact.longitude!, fact.city)

export const isMviLayer = (layer: MapLayerId) => layer === 'mvi' || layer === 'cad'
export type MapPrecision = 'exact' | 'street' | 'neighborhood' | 'municipality'
export type PlacedFact = MapFact & { point: [number, number]; precision: MapPrecision }
export const precisionLabels: Record<MapPrecision, string> = {
  exact: 'Coordenada confirmada',
  street: 'Aproximado pela rua',
  neighborhood: 'Aproximado pelo bairro',
  municipality: 'Aproximado pelo centro do município',
}

const placeKey = (city: string, value?: string) => {
  const text = fold(value || '')
  return text && !/^(?:naoinformado|ignorado|sn|semendereco|zonarural|rural|centro)$/.test(text) ? `${city}|${text}` : ''
}
/**
 * Posiciona cada registro (todas as camadas) em um ponto próprio. Sem coordenada válida, usa a média das coordenadas
 * já conhecidas na mesma rua ou no mesmo bairro (qualquer camada, qualquer data) e, por último,
 * o centro do município. Tudo é calculado no navegador; nenhum endereço sai do sistema.
 * Pontos aproximados do mesmo lugar são afastados em espiral para continuarem visíveis.
 */
export function placeFacts(facts: MapFact[], references: MapFact[]): PlacedFact[] {
  const sums = new Map<string, [number, number, number]>()
  const add = (key: string, latitude: number, longitude: number) => {
    if (!key) return
    const sum = sums.get(key) || [0, 0, 0]
    sums.set(key, [sum[0] + latitude, sum[1] + longitude, sum[2] + 1])
  }
  for (const item of references) {
    if (!hasExactCoordinates(item)) continue
    add(`r:${placeKey(item.city, item.street)}`, item.latitude!, item.longitude!)
    add(`b:${placeKey(item.city, item.neighborhood)}`, item.latitude!, item.longitude!)
  }
  const center = (key: string): [number, number] | null => {
    const sum = key.length > 2 ? sums.get(key) : undefined
    return sum ? [sum[0] / sum[2], sum[1] / sum[2]] : null
  }
  const used = new Map<string, number>()
  const spread = { exact: 0, street: 0.00025, neighborhood: 0.0007, municipality: 0.0022 }
  return facts.map(item => {
    if (hasExactCoordinates(item)) return { ...item, point: [item.latitude!, item.longitude!] as [number, number], precision: 'exact' as const }
    const street = `r:${placeKey(item.city, item.street)}`, neighborhood = `b:${placeKey(item.city, item.neighborhood)}`
    const [precision, key, base]: [MapPrecision, string, [number, number]] = center(street) ? ['street', street, center(street)!]
      : center(neighborhood) ? ['neighborhood', neighborhood, center(neighborhood)!]
        : ['municipality', `m:${item.city}`, municipalityPoints[item.city]]
    const index = used.get(key) || 0
    used.set(key, index + 1)
    // Espiral de ângulo áureo: o primeiro ponto fica um pouco afastado da referência.
    const distance = spread[precision] * Math.sqrt(index + 1)
    const angle = index * 2.39996
    const point: [number, number] = [base[0] + distance * Math.sin(angle), base[1] + distance * Math.cos(angle)]
    return { ...item, point, precision }
  })
}

export function mapFacts(rows: ComparisonFact[]): MapFact[] {
  return rows.flatMap<MapFact>(row => {
    const city = cityNames.get(fold(row.city))
    if (!city || !row.eligible || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return []
    const location = { address: row.address || undefined, street: row.street || undefined, neighborhood: row.neighborhood || undefined, indicators: row.indicators,
      latitude: row.latitude ?? undefined, longitude: row.longitude ?? undefined, linked: row.linked || undefined }
    if (row.source === 'mvi_neac') return [{ date: row.date, city, layer: 'mvi' as const, count: row.records, nature: row.category || row.nature, ...location }]
    if (row.source === 'mvi_cad') return [{ date: row.date, city, layer: 'cad' as const, count: row.records, nature: row.category || row.nature,
      ...location }]
    if (row.source === 'drogas' || row.source === 'armas')
      return [{ date: row.date, city, layer: row.source, count: row.records, nature: row.category || row.nature, ...location }]
    if (row.source !== 'ocorrencias' || (fold(row.nature).includes('apoioaojudiciario') && fold(row.nature).includes('fiscalizacaodemedidaprotetiva'))) return []
    const layer: MapLayerId = row.indicators.includes('CVP') ? 'cvp'
      : row.indicators.includes('Tentativa de homicídio') ? 'tentativas'
        : row.indicators.includes('Doméstica') ? 'domestica'
          : row.indicators.includes('TCO') ? 'tco'
            : row.indicators.some(value => value.startsWith('Mandado')) ? 'mandados' : 'outros'
    return [{ date: row.date, city, layer, count: row.records, nature: row.nature || row.category, ...location }]
  })
}

export function mapTotals(facts: MapFact[]) {
  const totals = new Map<string, { city: string; total: number; byLayer: Record<MapLayerId, number> }>()
  for (const fact of facts) {
    const item = totals.get(fact.city) || { city: fact.city, total: 0,
      byLayer: Object.fromEntries(mapLayers.map(layer => [layer.id, 0])) as Record<MapLayerId, number> }
    item.total += fact.count
    item.byLayer[fact.layer] += fact.count
    totals.set(fact.city, item)
  }
  return [...totals.values()].sort((a, b) => b.total - a.total || a.city.localeCompare(b.city, 'pt-BR'))
}

const daysBefore = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10)
export function mapSignal(facts: MapFact[], end: string) {
  const recentStart = daysBefore(end, 89)
  const previousStart = daysBefore(end, 179)
  const previousEnd = daysBefore(end, 90)
  const recent = facts.filter(row => row.date >= recentStart && row.date <= end).reduce((sum, row) => sum + row.count, 0)
  const previous = facts.filter(row => row.date >= previousStart && row.date <= previousEnd).reduce((sum, row) => sum + row.count, 0)
  const enoughHistory = facts.some(row => row.date <= previousEnd) && recent + previous >= 12
  if (!enoughHistory) return { recent, previous, estimate: null, trend: 'Base insuficiente' as const, change: null }
  const change = previous ? Math.round((recent - previous) / previous * 100) : null
  const trend = previous === 0 ? 'Sem referência' : change! >= 20 ? 'Em alta' : change! <= -20 ? 'Em queda' : 'Estável'
  return { recent, previous, estimate: Math.round(recent / 3), trend, change }
}

/** A partir deste zoom os pontos aparecem um a um; abaixo dele, pontos próximos viram grupos. */
export const CLUSTER_MAX_ZOOM = 16
export type MapCluster = { point: [number, number]; count: number; items: PlacedFact[]; byLayer: Partial<Record<MapLayerId, number>>; dominant: MapLayerId }
/**
 * Agrupa pontos que caem na mesma célula da tela (em pixels no zoom atual). Grupos de um só ponto
 * continuam individuais. O centro do grupo é a média dos pontos ponderada pela quantidade de registros.
 */
export function clusterFacts(items: PlacedFact[], project: (point: [number, number]) => [number, number], cell = 56) {
  const cells = new Map<string, PlacedFact[]>()
  for (const item of items) {
    const [x, y] = project(item.point)
    const id = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`
    const list = cells.get(id)
    if (list) list.push(item)
    else cells.set(id, [item])
  }
  const singles: PlacedFact[] = [], clusters: MapCluster[] = []
  for (const list of cells.values()) {
    if (list.length === 1) { singles.push(list[0]); continue }
    let count = 0, lat = 0, lon = 0
    const byLayer: Partial<Record<MapLayerId, number>> = {}
    for (const item of list) {
      count += item.count
      lat += item.point[0] * item.count
      lon += item.point[1] * item.count
      byLayer[item.layer] = (byLayer[item.layer] || 0) + item.count
    }
    const dominant = (Object.entries(byLayer) as [MapLayerId, number][]).sort((a, b) => b[1] - a[1])[0][0]
    clusters.push({ point: [lat / count, lon / count], count, items: list, byLayer, dominant })
  }
  return { singles, clusters }
}
export function clusterText(cluster: MapCluster): string {
  const parts = mapLayers.filter(layer => cluster.byLayer[layer.id]).map(layer => `${layer.label} ${cluster.byLayer[layer.id]}`)
  return `${cluster.count} registro(s) · ${parts.join(' · ')} · clique para aproximar`
}
/** Registros por camada, para os botões e a legenda. */
export function layerTotals(facts: MapFact[]): Record<MapLayerId, number> {
  const totals = Object.fromEntries(mapLayers.map(layer => [layer.id, 0])) as Record<MapLayerId, number>
  for (const fact of facts) totals[fact.layer] += fact.count
  return totals
}
