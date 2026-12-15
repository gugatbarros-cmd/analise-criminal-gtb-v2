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

export const placeIdOf = (fact: Pick<CardFact, 'city' | 'neighborhood'>) => `${fact.city}|${fold(fact.neighborhood)}`

/** Bairros (por cidade) ordenados pela soma dos pesos; o ponto do mapa fica na rua mais crítica com coordenada. */
export function rankPlaces(facts: CardFact[]): Place[] {
  const groups = new Map<string, CardFact[]>()
  for (const fact of facts) {
    if (!fact.neighborhood) continue
    const id = placeIdOf(fact)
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
  { id: 'almoco', label: 'Almoço' },
  { id: 'lanche', label: 'Lanche' },
  { id: 'jantar', label: 'Jantar' },
  { id: 'refeicao', label: 'Refeição' },
  { id: 'descanso', label: 'Descanso' },
] as const
export type ActivityId = typeof activities[number]['id']
/** start e size em minutos contados das 08h (0 = 08:00, 1440 = 08:00 do dia seguinte). */
export type PlanRow = { start: number; size: number; activity: ActivityId; placeId: string; custom: string; note: string }
export const SHIFT_MINUTES = SLOTS * 60
export const isStreet = (activity: ActivityId) => activity === 'patrulha' || activity === 'ponto-base'
export const minuteText = (minute: number) => {
  const clock = (SHIFT_START * 60 + minute) % 1440
  return `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`
}
export const rangeText = (start: number, size: number) => `${minuteText(start)} – ${minuteText(start + size)}`
/** "12:30" → minutos desde o início do serviço (08h). */
export const shiftMinute = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return ((hour * 60 + (minute || 0) - SHIFT_START * 60) % 1440 + 1440) % 1440
}

export type MealId = 'almoco' | 'lanche' | 'jantar'
export type ShiftRules = {
  blockSize: number      // horas de cada bloco de patrulha
  maxStreet: number      // minutos seguidos na rua, no máximo
  restSize: number       // minutos de cada descanso gerado pela regra
  nightRest: number      // minutos de descanso extra nas horas de menor necessidade (0 = nenhum)
  meals: { id: MealId; time: string; size: number; on: boolean }[]
}
export const defaultRules: ShiftRules = {
  blockSize: 2, maxStreet: 360, restSize: 60, nightRest: 0,
  meals: [
    { id: 'almoco', time: '12:00', size: 60, on: true },
    { id: 'lanche', time: '16:00', size: 30, on: true },
    { id: 'jantar', time: '19:00', size: 60, on: true },
  ],
}

/** Peso das ocorrências num trecho em minutos, proporcional à parte de cada hora coberta. */
export function rangeScore(bySlot: number[], start: number, size: number): number {
  let total = 0
  for (let slot = Math.floor(start / 60); slot * 60 < start + size && slot < SLOTS; slot++) {
    const overlap = Math.min(start + size, slot * 60 + 60) - Math.max(start, slot * 60)
    if (overlap > 0) total += bySlot[slot] * overlap / 60
  }
  return total
}
type Span = { start: number; size: number; activity: ActivityId }
const overlaps = (a: { start: number; size: number }, b: { start: number; size: number }) => a.start < b.start + b.size && b.start < a.start + a.size
/** Trechos na rua entre as pausas (refeições e descansos). */
function streetSpans(breaks: Span[]): { start: number; size: number }[] {
  const spans: { start: number; size: number }[] = []
  let cursor = 0
  for (const item of [...breaks].sort((a, b) => a.start - b.start)) {
    if (item.start > cursor) spans.push({ start: cursor, size: item.start - cursor })
    cursor = Math.max(cursor, item.start + item.size)
  }
  if (cursor < SHIFT_MINUTES) spans.push({ start: cursor, size: SHIFT_MINUTES - cursor })
  return spans
}

/**
 * Pausas do serviço: refeições nos horários do menu, descanso extra nas horas de menor necessidade
 * e descansos para que a guarnição nunca fique mais que o máximo definido seguida na rua.
 * Cada descanso da regra vai para o horário de menor necessidade dentro do trecho.
 */
export function shiftBreaks(profile: HourProfile, rules: ShiftRules): Span[] {
  const breaks: Span[] = []
  for (const meal of rules.meals) {
    if (!meal.on || meal.size <= 0) continue
    const item = { start: shiftMinute(meal.time), size: meal.size, activity: meal.id as ActivityId }
    if (item.start + item.size <= SHIFT_MINUTES && !breaks.some(other => overlaps(other, item))) breaks.push(item)
  }
  const best = (from: number, to: number, size: number) => {
    let choice: { start: number; score: number } | null = null
    for (let start = from; start + size <= to; start += 30) {
      if (breaks.some(other => overlaps(other, { start, size }))) continue
      const score = rangeScore(profile.score, start, size)
      if (!choice || score < choice.score || (score === choice.score && start > choice.start)) choice = { start, score }
    }
    return choice?.start ?? null
  }
  if (rules.nightRest > 0) {
    const start = best(60, SHIFT_MINUTES, rules.nightRest)
    if (start !== null) breaks.push({ start, size: rules.nightRest, activity: 'descanso' })
  }
  const max = Math.max(60, rules.maxStreet), rest = Math.max(15, rules.restSize)
  for (let guard = 0; guard < 48; guard++) {
    const long = streetSpans(breaks).find(span => span.size > max)
    if (!long) break
    // O descanso começa depois de pelo menos 30 min na rua e no máximo no limite do trecho.
    const latest = Math.min(long.start + max, long.start + long.size - rest)
    const start = best(long.start + 30, latest + rest, rest) ?? Math.max(long.start + 30, latest)
    breaks.push({ start, size: Math.min(rest, long.start + long.size - start), activity: 'descanso' })
  }
  return breaks.sort((a, b) => a.start - b.start)
}

/** Para cada bloco de patrulha, o local com mais peso naqueles horários, evitando repetir o local do bloco anterior. */
export function buildPlan(places: Place[], profile: HourProfile, rules: ShiftRules): PlanRow[] {
  const breaks = shiftBreaks(profile, rules)
  const rows: PlanRow[] = breaks.map(item => ({ ...item, placeId: '', custom: '', note: '' }))
  const block = Math.max(1, rules.blockSize) * 60
  let previous = ''
  for (const span of streetSpans(breaks)) {
    const chunks: { start: number; size: number }[] = []
    for (let start = span.start; start < span.start + span.size; start += block) chunks.push({ start, size: Math.min(block, span.start + span.size - start) })
    // Sobra curta (até 30 min) junta-se ao bloco anterior.
    if (chunks.length > 1 && chunks[chunks.length - 1].size <= 30) { const last = chunks.pop()!; chunks[chunks.length - 1].size += last.size }
    for (const chunk of chunks) {
      const ranked = places.map(place => ({ place, score: rangeScore(place.bySlot, chunk.start, chunk.size) })).filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || b.place.score - a.place.score)
      const choice = (ranked.find(item => item.place.id !== previous) || ranked[0])?.place
        ?? places.find(place => place.id !== previous) ?? places[0]
      previous = choice?.id || ''
      rows.push({ ...chunk, activity: 'patrulha', placeId: choice?.id || '', custom: '', note: '' })
    }
  }
  return rows.sort((a, b) => a.start - b.start)
}

/** Trechos em que a guarnição passa do máximo seguido na rua (por exemplo, depois de edições manuais). */
export function longStreetRuns(rows: PlanRow[], maxStreet: number): { start: number; size: number }[] {
  const runs: { start: number; size: number }[] = []
  let run: { start: number; size: number } | null = null
  for (const row of [...rows].sort((a, b) => a.start - b.start)) {
    if (isStreet(row.activity)) { if (run && run.start + run.size === row.start) run.size += row.size; else { if (run) runs.push(run); run = { start: row.start, size: row.size } } }
    else { if (run) runs.push(run); run = null }
  }
  if (run) runs.push(run)
  return runs.filter(item => item.size > maxStreet)
}

/** Número de cada local no mapa, na ordem em que aparece no roteiro. */
export function planNumbers(rows: PlanRow[]): Map<string, number> {
  const numbers = new Map<string, number>()
  for (const row of rows) if (row.placeId && isStreet(row.activity) && !numbers.has(row.placeId)) numbers.set(row.placeId, numbers.size + 1)
  return numbers
}

export const patrolTeams = [...teamAreas.filter(area => /^RP \d{2}$|^PELOPES/.test(area.team)).map(area => area.team), ...teamsWithoutFixedCity]
export function teamDefaultCities(team: string): string[] {
  const area = teamAreas.find(item => item.team === team)
  return area ? area.cities : [...bpmCities]
}
export const cityCenter = (city: string) => municipalityPoints[city] ?? null

/** Ocorrências mais frequentes num bloco de horário, no local indicado ou em toda a área. */
export function slotNatures(facts: CardFact[], start: number, size: number, placeId = '', limit = 3) {
  const counts = new Map<string, number>()
  for (const fact of facts) {
    if (fact.slot < start || fact.slot >= start + size) continue
    if (placeId && placeIdOf(fact) !== placeId) continue
    counts.set(fact.nature, (counts.get(fact.nature) || 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).slice(0, limit).map(([name, count]) => ({ name, count }))
}

export const needLevels = ['Baixa', 'Média', 'Alta', 'Muito alta'] as const
/** Nível de necessidade de patrulhamento pela proporção do maior valor (0 a 1). */
export function needLevel(ratio: number): typeof needLevels[number] {
  return needLevels[ratio >= 0.75 ? 3 : ratio >= 0.5 ? 2 : ratio >= 0.25 ? 1 : 0]
}

/**
 * Move um item do roteiro para outra posição da sequência. Cada atividade mantém a sua duração
 * (o almoço continua com 1h) e os horários são recalculados a partir das 08h.
 */
export function movePlanRow(rows: PlanRow[], from: number, to: number): PlanRow[] {
  if (from === to || !rows[from] || !rows[to]) return rows
  const next = rows.map(row => ({ ...row }))
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  let start = 0
  for (const row of next) { row.start = start; start += row.size }
  return next
}
