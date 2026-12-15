/**
 * Cartão-programa das guarnições: sugere horários de patrulha, descanso e locais
 * a partir das ocorrências ponderadas pelo peso de cada crime.
 *
 * O serviço vai das 08h às 08h do dia seguinte: uma ocorrência às 03h de 16/12
 * pertence ao serviço iniciado em 15/12. Tudo é calculado no navegador.
 */
import { municipalityPoints, nearMunicipality } from './crime-map-model'
import type { InsightFact } from './insights-model'
import { bpmCities, fold } from './report-model'
import { teamAreas, teamsWithoutFixedCity } from './team-areas'

export const SHIFT_START = 8
export const SLOTS = 24
export const slotHour = (slot: number) => (SHIFT_START + slot) % 24
export const hourSlot = (hour: number) => (hour - SHIFT_START + 24) % 24
export const hourText = (hour: number) => `${String(hour).padStart(2, '0')}h`
export const slotRangeText = (start: number, size: number) => `${hourText(slotHour(start))} – ${hourText(slotHour(start + size))}`

export const weightCategories = [
  { id: 'mvi', label: 'Homicídio, latrocínio e feminicídio', weight: 10 },
  { id: 'tentativa', label: 'Tentativa de homicídio', weight: 8 },
  { id: 'cvp', label: 'Roubo (CVP)', weight: 7 },
  { id: 'armas', label: 'Arma de fogo e disparo', weight: 5 },
  { id: 'domestica', label: 'Violência doméstica', weight: 5 },
  { id: 'drogas', label: 'Drogas', weight: 4 },
  { id: 'pessoa', label: 'Lesão, ameaça e vias de fato', weight: 3 },
  { id: 'patrimonio', label: 'Furto, dano e arrombamento', weight: 3 },
  { id: 'sossego', label: 'Perturbação do sossego', weight: 2 },
  { id: 'transito', label: 'Trânsito', weight: 1 },
  { id: 'outros', label: 'Outras ocorrências', weight: 1 },
] as const
export type WeightId = typeof weightCategories[number]['id']
export type Weights = Record<WeightId, number>
export const defaultWeights = Object.fromEntries(weightCategories.map(item => [item.id, item.weight])) as Weights

/** Texto sem acento, minúsculo, com espaços simples (mantém as palavras separadas). */
const plain = (value: string) => ` ${value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/** Atividade da própria polícia (mandado, visita, apoio, abordagem): não indica onde o crime acontece. */
const policeActivity = /mandado|visita|apoio a|apoio ao|policiamento|abordagem|averiguac|diligenc|orientac|escolta|fiscalizacao|recolhimento|operacao|programa na base/

/** Categoria de peso da ocorrência; null quando não entra no cálculo. Usa só a base de ocorrências, para não contar o mesmo fato duas vezes. */
export function factCategory(fact: Pick<InsightFact, 'source' | 'nature' | 'indicators' | 'eligible'>): WeightId | null {
  if (fact.source !== 'ocorrencias' || !fact.eligible) return null
  const nature = plain(fact.nature)
  if (fact.indicators.includes('Tentativa de homicídio')) return 'tentativa'
  if (/homicidio|latrocinio|feminicidio|seguida de morte/.test(nature) && !/tentativa/.test(nature)) return 'mvi'
  if (fact.indicators.includes('CVP') || /\broubo\b/.test(nature)) return 'cvp'
  if (fact.indicators.includes('Doméstica')) return 'domestica'
  if (policeActivity.test(nature)) return null
  if (/arma de fogo|disparo/.test(nature)) return 'armas'
  if (/trafico|entorpecente|droga/.test(nature)) return 'drogas'
  if (fact.indicators.includes('Sossego') || /perturbacao/.test(nature)) return 'sossego'
  if (/lesao|ameaca|vias de fato|agressao|rixa|arma branca|violencia contra a mulher|medida protetiva/.test(nature)) return 'pessoa'
  if (/furto|dano|arromba|receptac|invasao|violacao de domicilio|estelionato/.test(nature)) return 'patrimonio'
  if (/transito|colisao|acidente|veiculo|inabilitad|embriaguez|atropel/.test(nature)) return 'transito'
  return 'outros'
}

const addDays = (day: string, days: number) => {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
/** Dia em que começou o serviço que atendeu a ocorrência. */
export const shiftDate = (date: string, hour: number) => hour < SHIFT_START ? addDays(date, -1) : date
export const weekdayOf = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay()
export const weekdayNames = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']

export type CardFact = {
  shiftDay: string; slot: number; city: string; neighborhood: string; street: string
  point: [number, number] | null; category: WeightId; weight: number; nature: string
}
export type CardFilter = { cities: string[]; start: string; end: string; weekday?: number | null }

const cityName = new Map(bpmCities.map(city => [fold(city), city]))
const clean = (value: string) => {
  const text = value.trim().replace(/\s+/g, ' ')
  return text && !/^ (nao informado|ignorado|s n|sn|sem endereco|nao consta)? $/.test(plain(text)) ? text : ''
}
/** "Zona rural" não serve de ponto: usa o sítio ou povoado informado na rua. */
const placeName = (neighborhood: string, street: string) => /^ (zona rural|rural|area rural|zona urbana|centro urbano)? $/.test(plain(neighborhood)) ? street || neighborhood : neighborhood

export function cardFacts(rows: InsightFact[], weights: Weights, filter: CardFilter): CardFact[] {
  const wanted = new Set(filter.cities.map(fold))
  return rows.flatMap(row => {
    if (row.hour === null || row.hour < 0 || row.hour > 23 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return []
    const city = cityName.get(fold(row.city))
    if (!city || !wanted.has(fold(city))) return []
    const category = factCategory(row)
    if (!category || !(weights[category] > 0)) return []
    const day = shiftDate(row.date, row.hour)
    if (day < filter.start || day > filter.end) return []
    if (filter.weekday != null && weekdayOf(day) !== filter.weekday) return []
    const point = row.latitude !== null && row.longitude !== null && nearMunicipality(row.latitude, row.longitude, city)
      ? [row.latitude, row.longitude] as [number, number] : null
    const street = clean(row.street)
    return [{ shiftDay: day, slot: hourSlot(row.hour), city, neighborhood: placeName(clean(row.neighborhood), street), street,
      point, category, weight: weights[category] * (row.records || 1), nature: row.nature }]
  })
}

export type HourProfile = { score: number[]; count: number[] }
export function hourProfile(facts: CardFact[]): HourProfile {
  const score = Array(SLOTS).fill(0), count = Array(SLOTS).fill(0)
  for (const fact of facts) { score[fact.slot] += fact.weight; count[fact.slot] += 1 }
  return { score, count }
}

export type Place = {
  id: string; city: string; neighborhood: string; score: number; count: number; bySlot: number[]
  streets: { name: string; score: number }[]; natures: { name: string; count: number }[]
  point: [number, number] | null; peakSlots: number[]
}
const average = (points: [number, number][]): [number, number] | null => points.length
  ? [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length] : null

/** Bairros (por cidade) ordenados pela soma dos pesos; o ponto do mapa fica na rua mais crítica com coordenada. */
export function rankPlaces(facts: CardFact[]): Place[] {
  const groups = new Map<string, CardFact[]>()
  for (const fact of facts) {
    if (!fact.neighborhood) continue
    const id = `${fact.city}|${fold(fact.neighborhood)}`
    groups.set(id, [...(groups.get(id) || []), fact])
  }
  return [...groups.entries()].map(([id, items]) => {
    const bySlot = Array(SLOTS).fill(0)
    const streets = new Map<string, { name: string; score: number; points: [number, number][] }>()
    const natures = new Map<string, number>()
    for (const item of items) {
      bySlot[item.slot] += item.weight
      if (item.street) {
        const key = fold(item.street)
        const street = streets.get(key) || { name: item.street, score: 0, points: [] }
        street.score += item.weight
        if (item.point) street.points.push(item.point)
        streets.set(key, street)
      }
      natures.set(item.nature, (natures.get(item.nature) || 0) + 1)
    }
    const rankedStreets = [...streets.values()].sort((a, b) => b.score - a.score)
    const point = average(rankedStreets.find(street => street.points.length)?.points || [])
      ?? average(items.flatMap(item => item.point ? [item.point] : []))
    const peakSlots = bySlot.map((value, slot) => [value, slot]).filter(([value]) => value > 0)
      .sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, slot]) => slot).sort((a, b) => a - b)
    return { id, city: items[0].city, neighborhood: items[0].neighborhood, score: bySlot.reduce((sum, value) => sum + value, 0), count: items.length, bySlot,
      streets: rankedStreets.slice(0, 3).map(({ name, score }) => ({ name, score })),
      natures: [...natures.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => ({ name, count })), point, peakSlots }
  }).sort((a, b) => b.score - a.score || a.neighborhood.localeCompare(b.neighborhood, 'pt-BR'))
}

export const activities = [
  { id: 'patrulha', label: 'Patrulhamento' },
  { id: 'ponto-base', label: 'Ponto-base (parado e visível)' },
  { id: 'refeicao', label: 'Refeição' },
  { id: 'descanso', label: 'Descanso' },
] as const
export type ActivityId = typeof activities[number]['id']
export type PlanRow = { start: number; size: number; activity: ActivityId; placeId: string; custom: string; note: string }

export function blockScores(profile: HourProfile, size: number): number[] {
  return Array.from({ length: SLOTS / size }, (_, block) => profile.score.slice(block * size, block * size + size).reduce((sum, value) => sum + value, 0))
}

/** Blocos de descanso: os de menor peso, sem usar o primeiro bloco (rendição e saída do quartel). */
export function suggestRest(scores: number[], restBlocks: number): number[] {
  return scores.map((score, block) => ({ score, block })).filter(item => item.block > 0)
    .sort((a, b) => a.score - b.score || b.block - a.block).slice(0, Math.max(0, restBlocks)).map(item => item.block).sort((a, b) => a - b)
}

const placeBlockScore = (place: Place, start: number, size: number) => place.bySlot.slice(start, start + size).reduce((sum, value) => sum + value, 0)

/** Para cada bloco de patrulha, o local com mais peso naqueles horários, evitando repetir o local do bloco anterior. */
export function buildPlan(places: Place[], profile: HourProfile, size: number, restBlocks: number): PlanRow[] {
  const rest = new Set(suggestRest(blockScores(profile, size), restBlocks))
  let previous = ''
  return Array.from({ length: SLOTS / size }, (_, block) => {
    const start = block * size
    if (rest.has(block)) return { start, size, activity: 'descanso' as const, placeId: '', custom: '', note: '' }
    const ranked = places.map(place => ({ place, score: placeBlockScore(place, start, size) })).filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || b.place.score - a.place.score)
    const choice = (ranked.find(item => item.place.id !== previous) || ranked[0])?.place
      ?? places.find(place => place.id !== previous) ?? places[0]
    previous = choice?.id || ''
    return { start, size, activity: 'patrulha' as const, placeId: choice?.id || '', custom: '', note: '' }
  })
}

/** Número de cada local no mapa, na ordem em que aparece no roteiro. */
export function planNumbers(rows: PlanRow[]): Map<string, number> {
  const numbers = new Map<string, number>()
  for (const row of rows) if (row.placeId && row.activity !== 'descanso' && !numbers.has(row.placeId)) numbers.set(row.placeId, numbers.size + 1)
  return numbers
}

export const patrolTeams = [...teamAreas.filter(area => /^RP \d{2}$|^PELOPES/.test(area.team)).map(area => area.team), ...teamsWithoutFixedCity]
export function teamDefaultCities(team: string): string[] {
  const area = teamAreas.find(item => item.team === team)
  return area ? area.cities : [...bpmCities]
}
export const cityCenter = (city: string) => municipalityPoints[city] ?? null
