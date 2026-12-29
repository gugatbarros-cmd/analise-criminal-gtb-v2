/**
 * Cálculos da central de inteligência sobre fatos sem identificadores pessoais.
 *
 * Tudo é estatística descritiva e simples: médias, desvios, proporções e projeções
 * por ritmo. Os resultados apontam onde olhar; não substituem a análise humana.
 */
import type { Source } from './api'
import { bpmCities, fold } from './report-model'

export type InsightFact = {
  source: Source; date: string; hour: number | null; city: string; neighborhood: string; street: string
  latitude: number | null; longitude: number | null; nature: string; category: string; eligible: boolean
  indicators: string[]; teamGroup: string; tags: string[]; records: number; points: number
}
export type Goal = { indicator: string; year: number; city: string; change_percent: number; updated_by: string; updated_at: string }
export type InsightsDataset = { rows: InsightFact[]; goals: Goal[]; updatedAt: string | null }
export type Range = { start: string; end: string }

export const insightIndicators = [
  { id: 'cvp', label: 'CVP', crime: true },
  { id: 'tentativas', label: 'Tentativas de homicídio', crime: true },
  { id: 'mvi-cad', label: 'MVI CAD', crime: true },
  { id: 'mvi-neac', label: 'MVI NEAC', crime: true },
  { id: 'domestica', label: 'Violência doméstica', crime: true },
  { id: 'tco', label: 'TCO', crime: true },
  { id: 'ocorrencias', label: 'Ocorrências', crime: false },
  { id: 'sossego', label: 'Perturbação do sossego', crime: true },
  { id: 'mandados', label: 'Mandados cumpridos', crime: false },
  { id: 'veiculos', label: 'Veículos apreendidos e recuperados', crime: false },
  { id: 'visitas', label: 'Visitas orientativas', crime: false },
  { id: 'armas', label: 'Armas apreendidas', crime: false },
  { id: 'drogas', label: 'Apreensões de drogas', crime: false },
] as const
export type IndicatorId = typeof insightIndicators[number]['id']
export const indicatorLabel = (id: string) => insightIndicators.find(item => item.id === id)?.label || id
export const crimeIndicators = insightIndicators.filter(item => item.crime).map(item => item.id) as IndicatorId[]

const indicatorNames: Record<string, string> = { cvp: 'CVP', tentativas: 'Tentativa de homicídio', tco: 'TCO', mandados: 'Mandados', veiculos: 'Veiculos', visitas: 'Visitas', sossego: 'Sossego', domestica: 'Doméstica' }
const bpm = new Set(bpmCities.map(fold))
export const weekdayNames = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']
export const monthNames = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

export function sourceOf(id: string): Source {
  return id.startsWith('mvi-') ? id.replace('-', '_') as Source : ['armas', 'drogas', 'guarnicoes'].includes(id) ? id as Source : 'ocorrencias'
}

/** Mesmas regras dos comparativos: fonte do indicador, elegível e cidades do 10º BPM. */
export function indicatorRows(rows: InsightFact[], id: string, city = ''): InsightFact[] {
  const source = sourceOf(id), name = indicatorNames[id]
  return rows.filter(row => row.source === source && row.eligible && bpm.has(fold(row.city))
    && (!city || fold(row.city) === fold(city))
    && (!name || row.indicators.includes(name))
    && (id !== 'ocorrencias' || !(fold(row.nature).includes('apoioaojudiciario') && fold(row.nature).includes('fiscalizacaodemedidaprotetiva'))))
}

export const total = (rows: InsightFact[]) => rows.reduce((sum, row) => sum + row.records, 0)
export const inRange = (rows: InsightFact[], range: Range) => rows.filter(row => row.date >= range.start && row.date <= range.end)

export function addDays(day: string, days: number): string {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export const dayDiff = (start: string, end: string) => Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400000)
export const weekdayOf = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay()
export const dateLabel = (day: string) => day.split('-').reverse().join('/')
export const rangeLabel = (range: Range) => `${dateLabel(range.start)} a ${dateLabel(range.end)}`
export const fmt = (value: number, digits = 0) => value.toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: 0 })
export function percentChange(previous: number, current: number): number | null {
  return previous === 0 ? current === 0 ? 0 : null : (current - previous) / previous * 100
}
export function signedPercent(value: number | null): string {
  return value === null ? 'sem base anterior' : `${value > 0 ? '+' : ''}${fmt(value, 1)}%`
}

/** Último dia com registro: a referência das janelas é a base, não o relógio. */
export function referenceDay(rows: InsightFact[]): string {
  return rows.reduce((latest, row) => row.date > latest ? row.date : latest, '') || new Date().toISOString().slice(0, 10)
}

// ---------------------------------------------------------------- 1. Alertas

export type Alert = {
  indicator: IndicatorId; label: string; scope: string; level: 'Batalhão' | 'Município' | 'Bairro'
  current: number; mean: number; z: number; ratio: number | null; severity: 'alta' | 'moderada'; range: Range
}

/** Compara a janela recente com as 12 janelas anteriores de mesmo tamanho. */
export function detectAlerts(rows: InsightFact[], options: { reference?: string; windowDays?: number; minimum?: number } = {}): Alert[] {
  const windowDays = options.windowDays || 14, minimum = options.minimum ?? 3
  const reference = options.reference || referenceDay(rows)
  const current: Range = { start: addDays(reference, 1 - windowDays), end: reference }
  const historyStart = addDays(current.start, -12 * windowDays)
  const alerts: Alert[] = []
  for (const indicator of crimeIndicators) {
    const selected = indicatorRows(rows, indicator).filter(row => row.date >= historyStart && row.date <= reference)
    const scopes = new Map<string, { level: Alert['level']; rows: InsightFact[] }>([['10º BPM', { level: 'Batalhão', rows: selected }]])
    for (const row of selected) {
      const city = row.city
      scopes.set(city, scopes.get(city) || { level: 'Município', rows: [] })
      scopes.get(city)!.rows.push(row)
      if (row.neighborhood) {
        const name = `${row.neighborhood} · ${city}`
        scopes.set(name, scopes.get(name) || { level: 'Bairro', rows: [] })
        scopes.get(name)!.rows.push(row)
      }
    }
    for (const [scope, entry] of scopes) {
      const windows = Array(12).fill(0)
      let now = 0
      for (const row of entry.rows) {
        if (row.date >= current.start) { now += row.records; continue }
        const index = Math.floor(dayDiff(row.date, addDays(current.start, -1)) / windowDays)
        if (index >= 0 && index < 12) windows[index] += row.records
      }
      if (now < minimum) continue
      const mean = windows.reduce((a, b) => a + b, 0) / 12
      const variance = windows.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 11
      // Contagens pequenas variam muito: o desvio nunca é menor que o de Poisson.
      const deviation = Math.max(Math.sqrt(variance), Math.sqrt(Math.max(mean, 1)))
      const z = (now - mean) / deviation
      const ratio = mean > 0 ? now / mean : null
      if (z >= 2 && (ratio === null || ratio >= 1.5))
        alerts.push({ indicator, label: indicatorLabel(indicator), scope, level: entry.level, current: now, mean: Number(mean.toFixed(2)), z: Number(z.toFixed(2)), ratio, severity: z >= 3 ? 'alta' : 'moderada', range: current })
    }
  }
  return alerts.sort((a, b) => b.z - a.z || b.current - a.current)
}
export function alertText(alert: Alert, windowDays = 14): string {
  const base = alert.ratio === null ? 'sem registros na média anterior' : `${fmt(alert.ratio, 1)}× a média (${fmt(alert.mean, 1)})`
  return `${alert.label} em ${alert.scope}: ${fmt(alert.current)} nos últimos ${windowDays} dias, ${base}.`
}

// ---------------------------------------------------------- 2. Dia × hora

export type DayHourMatrix = { cells: number[][]; unknownHour: number; max: number; total: number; peak: { day: number; hour: number; total: number } | null }
export function dayHourMatrix(rows: InsightFact[]): DayHourMatrix {
  const cells = Array.from({ length: 7 }, () => Array(24).fill(0) as number[])
  let unknownHour = 0, max = 0, sum = 0
  let peak: DayHourMatrix['peak'] = null
  for (const row of rows) {
    sum += row.records
    if (row.hour === null || row.hour < 0 || row.hour > 23) { unknownHour += row.records; continue }
    const day = weekdayOf(row.date)
    cells[day][row.hour] += row.records
    if (cells[day][row.hour] > max) { max = cells[day][row.hour]; peak = { day, hour: row.hour, total: max } }
  }
  return { cells, unknownHour, max, total: sum, peak }
}
/** Faixas de 4 horas com mais registros: base para escala de patrulha. */
export function peakWindows(matrix: DayHourMatrix, limit = 5) {
  const result: { day: number; start: number; total: number }[] = []
  for (let day = 0; day < 7; day++) for (let start = 0; start < 24; start += 2) {
    const value = [0, 1, 2, 3].reduce((sum, offset) => sum + matrix.cells[(day + Math.floor((start + offset) / 24)) % 7][(start + offset) % 24], 0)
    if (value) result.push({ day, start, total: value })
  }
  return result.sort((a, b) => b.total - a.total).slice(0, limit)
}

// --------------------------------------------------------- 3. Pontos quentes

export type HotspotLevel = 'neighborhood' | 'street' | 'area'
export type Hotspot = { key: string; place: string; city: string; current: number; previous: number; difference: number; percent: number | null; latitude: number | null; longitude: number | null }
const CELL = 0.005 // cerca de 550 m na latitude de Alagoas
export function placeKey(row: InsightFact, level: HotspotLevel): { key: string; place: string } | null {
  if (level === 'neighborhood') return row.neighborhood ? { key: fold(row.city) + '|' + fold(row.neighborhood), place: row.neighborhood } : null
  if (level === 'street') return row.street ? { key: fold(row.city) + '|' + fold(row.street), place: row.street } : null
  if (row.latitude === null || row.longitude === null) return null
  const lat = Math.floor(row.latitude / CELL), lon = Math.floor(row.longitude / CELL)
  return { key: `${lat}|${lon}`, place: '' }
}
export function hotspots(rows: InsightFact[], current: Range, previous: Range, level: HotspotLevel): Hotspot[] {
  const groups = new Map<string, Hotspot & { streets: Map<string, number>; latSum: number; lonSum: number; points: number }>()
  for (const row of rows) {
    const inCurrent = row.date >= current.start && row.date <= current.end
    const inPrevious = row.date >= previous.start && row.date <= previous.end
    if (!inCurrent && !inPrevious) continue
    const place = placeKey(row, level)
    if (!place) continue
    const item = groups.get(place.key) || { key: place.key, place: place.place, city: row.city, current: 0, previous: 0, difference: 0, percent: null, latitude: null, longitude: null, streets: new Map(), latSum: 0, lonSum: 0, points: 0 }
    if (inCurrent) item.current += row.records
    if (inPrevious) item.previous += row.records
    if (row.street) item.streets.set(row.street, (item.streets.get(row.street) || 0) + row.records)
    if (row.latitude !== null && row.longitude !== null) { item.latSum += row.latitude * row.records; item.lonSum += row.longitude * row.records; item.points += row.records }
    groups.set(place.key, item)
  }
  return [...groups.values()].map(({ streets, latSum, lonSum, points, ...item }) => {
    const mainStreet = [...streets.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    return { ...item, place: item.place || (mainStreet ? `Área de ${mainStreet}` : 'Área sem rua informada'),
      latitude: points ? latSum / points : null, longitude: points ? lonSum / points : null,
      difference: item.current - item.previous, percent: percentChange(item.previous, item.current) }
  }).sort((a, b) => b.current - a.current || b.difference - a.difference || a.place.localeCompare(b.place, 'pt-BR'))
}
export const previousRange = (range: Range): Range => {
  const days = dayDiff(range.start, range.end) + 1
  return { start: addDays(range.start, -days), end: addDays(range.start, -1) }
}

// ----------------------------------------------------- 7. Projeção e metas

export type Projection = { year: number; actual: number; projected: number; low: number; high: number; previousYear: number; previousSamePeriod: number; elapsedDays: number; method: string; monthly: { month: number; actual: number | null; projected: number; previous: number }[] }
const daysInYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** Projeta o ano pelo ritmo atual corrigido pela sazonalidade do ano anterior. */
export function projectYear(rows: InsightFact[], year: number, reference: string): Projection {
  const cut = reference.slice(0, 4) === String(year) ? reference : `${year}-12-31`
  const sameDayLastYear = `${year - 1}${cut.slice(4)}`.replace('-02-29', '-02-28')
  const months = Array.from({ length: 12 }, (_, index) => index + 1)
  const sum = (filter: (row: InsightFact) => boolean) => rows.reduce((value, row) => value + (filter(row) ? row.records : 0), 0)
  const actual = sum(row => row.date >= `${year}-01-01` && row.date <= cut)
  const previousYear = sum(row => row.date.startsWith(`${year - 1}-`))
  const previousSamePeriod = sum(row => row.date >= `${year - 1}-01-01` && row.date <= sameDayLastYear)
  const elapsedDays = dayDiff(`${year}-01-01`, cut) + 1
  const remainingDays = daysInYear(year) - elapsedDays
  let projected: number, method: string
  if (remainingDays <= 0) { projected = actual; method = 'Ano encerrado na base' }
  else if (previousYear > 0 && previousSamePeriod > 0) {
    projected = actual + (previousYear - previousSamePeriod) * (actual / previousSamePeriod)
    method = 'Ritmo do ano corrigido pela sazonalidade do ano anterior'
  } else {
    projected = elapsedDays ? actual / elapsedDays * daysInYear(year) : 0
    method = 'Ritmo médio diário do ano'
  }
  const remaining = Math.max(0, projected - actual)
  const margin = 1.96 * Math.sqrt(remaining)
  const monthly = months.map(month => {
    const prefix = `${year}-${String(month).padStart(2, '0')}`
    const previous = sum(row => row.date.startsWith(`${year - 1}-${String(month).padStart(2, '0')}`))
    const closed = `${prefix}-${String(daysInMonth(year, month)).padStart(2, '0')}` <= cut
    const started = `${prefix}-01` <= cut
    const value = sum(row => row.date.startsWith(prefix) && row.date <= cut)
    let estimate = value
    if (!closed) {
      const ratio = previousSamePeriod > 0 ? actual / previousSamePeriod : null
      const rate = elapsedDays ? actual / elapsedDays : 0
      const monthDays = daysInMonth(year, month)
      const elapsedInMonth = started ? dayDiff(`${prefix}-01`, cut) + 1 : 0
      estimate = value + (ratio !== null && previous ? previous * ratio * (monthDays - elapsedInMonth) / monthDays : rate * (monthDays - elapsedInMonth))
    }
    return { month, actual: started ? value : null, projected: Number(estimate.toFixed(1)), previous }
  })
  return { year, actual, projected: Number(projected.toFixed(1)), low: Number(Math.max(actual, projected - margin).toFixed(1)), high: Number((projected + margin).toFixed(1)), previousYear, previousSamePeriod, elapsedDays, method, monthly }
}

export type GoalStatus = { goal: Goal; label: string; target: number; projection: Projection; expectedToDate: number; status: 'no rumo' | 'atenção' | 'fora da meta' | 'sem base' }
/** Uma meta de redução (negativa) ou aumento (positiva) sobre o ano anterior. */
export function goalStatus(rows: InsightFact[], goal: Goal, reference: string): GoalStatus {
  const selected = indicatorRows(rows, goal.indicator, goal.city)
  const projection = projectYear(selected, goal.year, reference)
  const target = projection.previousYear * (1 + goal.change_percent / 100)
  const expectedToDate = projection.previousSamePeriod * (1 + goal.change_percent / 100)
  const reduce = goal.change_percent < 0
  let status: GoalStatus['status'] = 'sem base'
  if (projection.previousYear > 0) {
    const good = reduce ? projection.projected <= target : projection.projected >= target
    const close = reduce ? projection.projected <= target * 1.05 : projection.projected >= target * 0.95
    status = good ? 'no rumo' : close ? 'atenção' : 'fora da meta'
  }
  return { goal, label: indicatorLabel(goal.indicator), target: Number(target.toFixed(1)), projection, expectedToDate: Number(expectedToDate.toFixed(1)), status }
}

// ------------------------------------------- 6. Policiamento × criminalidade

export type CoverageRow = { name: string; crimes: number; crimeShare: number; policing: number; policingShare: number; gap: number }
/** Compara a distribuição dos crimes com a das ocorrências atendidas pela escala. */
export function policingCoverage(rows: InsightFact[], range: Range, by: 'city' | 'hour'): CoverageRow[] {
  const crimes = new Map<string, number>(), policing = new Map<string, number>()
  const label = (row: InsightFact) => by === 'city' ? row.city : row.hour === null ? null : `${String(Math.floor(row.hour / 4) * 4).padStart(2, '0')}h–${String(Math.floor(row.hour / 4) * 4 + 4).padStart(2, '0')}h`
  const crimeRows = inRange([...indicatorRows(rows, 'cvp'), ...indicatorRows(rows, 'tentativas'), ...indicatorRows(rows, 'mvi-cad')], range)
  const teamRows = inRange(rows.filter(row => row.source === 'guarnicoes' && row.eligible && row.teamGroup === 'roster' && bpm.has(fold(row.city))), range)
  for (const row of crimeRows) { const name = label(row); if (name) crimes.set(name, (crimes.get(name) || 0) + row.records) }
  for (const row of teamRows) { const name = label(row); if (name) policing.set(name, (policing.get(name) || 0) + row.records) }
  const crimeTotal = [...crimes.values()].reduce((a, b) => a + b, 0), policingTotal = [...policing.values()].reduce((a, b) => a + b, 0)
  const names = new Set([...crimes.keys(), ...policing.keys()])
  return [...names].map(name => {
    const crimeShare = crimeTotal ? (crimes.get(name) || 0) / crimeTotal * 100 : 0
    const policingShare = policingTotal ? (policing.get(name) || 0) / policingTotal * 100 : 0
    return { name, crimes: crimes.get(name) || 0, crimeShare, policing: policing.get(name) || 0, policingShare, gap: crimeShare - policingShare }
  }).sort((a, b) => by === 'hour' ? a.name.localeCompare(b.name) : b.gap - a.gap)
}

// ------------------------------------------------ 10. Leitura dos relatos

export function tagDistribution(rows: InsightFact[]): { name: string; total: number }[] {
  const counts = new Map<string, number>()
  for (const row of rows) for (const tag of row.tags) counts.set(tag, (counts.get(tag) || 0) + row.records)
  return [...counts.entries()].map(([name, value]) => ({ name, total: value })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

// --------------------------------------------- 11. Possíveis séries criminais

export type CrimeSeries = { indicator: IndicatorId; label: string; city: string; place: string; cases: number; start: string; end: string; hours: string; tags: string[]; nature: string }
/**
 * Agrupa casos do mesmo indicador e local (bairro ou área de ~550 m), com até 21 dias
 * entre um caso e o seguinte e horários próximos. Indício para análise, não conclusão.
 */
export function crimeSeries(rows: InsightFact[], range: Range, options: { gapDays?: number; minimum?: number } = {}): CrimeSeries[] {
  const gapDays = options.gapDays || 21, minimum = options.minimum || 3
  const result: CrimeSeries[] = []
  for (const indicator of ['cvp', 'tentativas', 'mvi-cad', 'domestica'] as IndicatorId[]) {
    const groups = new Map<string, InsightFact[]>()
    for (const row of inRange(indicatorRows(rows, indicator), range)) {
      const place = placeKey(row, row.neighborhood ? 'neighborhood' : 'area')
      if (!place) continue
      const list = groups.get(place.key) || []
      for (let copy = 0; copy < row.records; copy++) list.push(row)
      groups.set(place.key, list)
    }
    for (const cases of groups.values()) {
      cases.sort((a, b) => a.date.localeCompare(b.date))
      let chain: InsightFact[] = []
      const flush = () => {
        if (chain.length >= minimum) {
          const hours = chain.map(item => item.hour).filter((hour): hour is number => hour !== null)
          const tagCounts = new Map<string, number>()
          for (const item of chain) for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
          const natures = new Map<string, number>()
          for (const item of chain) natures.set(item.nature || item.category, (natures.get(item.nature || item.category) || 0) + 1)
          const streets = new Map<string, number>()
          for (const item of chain) if (item.street) streets.set(item.street, (streets.get(item.street) || 0) + 1)
          const first = chain[0]
          result.push({ indicator, label: indicatorLabel(indicator), city: first.city,
            place: first.neighborhood || `Área de ${[...streets.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'rua não informada'}`,
            cases: chain.length, start: first.date, end: chain[chain.length - 1].date,
            hours: hours.length ? `${String(Math.min(...hours)).padStart(2, '0')}h–${String(Math.max(...hours)).padStart(2, '0')}h${hours.length < chain.length ? ` (${hours.length} de ${chain.length} com hora)` : ''}` : 'sem hora informada',
            tags: [...tagCounts.entries()].filter(([, value]) => value >= 2).sort((a, b) => b[1] - a[1]).map(([name]) => name),
            nature: [...natures.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '' })
        }
        chain = []
      }
      for (const item of cases) {
        const last = chain[chain.length - 1]
        const close = last && dayDiff(last.date, item.date) <= gapDays
          && (last.hour === null || item.hour === null || Math.min(Math.abs(last.hour - item.hour), 24 - Math.abs(last.hour - item.hour)) <= 4)
        if (!close) flush()
        chain.push(item)
      }
      flush()
    }
  }
  return result.sort((a, b) => b.cases - a.cases || b.end.localeCompare(a.end))
}

// ---------------------------------------------------- 4. Boletim semanal

export type BulletinLine = { indicator: IndicatorId; label: string; current: number; previous: number; average: number; change: number | null }
export type Bulletin = { week: Range; previous: Range; lines: BulletinLine[]; cities: { name: string; total: number }[]; neighborhoods: { name: string; total: number }[]; alerts: Alert[]; peak: string | null }

/** Semana fechada de segunda a domingo que termina antes da referência. */
export function lastClosedWeek(reference: string): Range {
  const day = weekdayOf(reference)
  const end = day === 0 ? reference : addDays(reference, -day)
  return { start: addDays(end, -6), end }
}
export function buildBulletin(rows: InsightFact[], week: Range): Bulletin {
  const previous = previousRange(week)
  const lines = insightIndicators.filter(item => item.id !== 'ocorrencias').map(item => {
    const selected = indicatorRows(rows, item.id)
    const current = total(inRange(selected, week)), before = total(inRange(selected, previous))
    const average = [1, 2, 3, 4].reduce((sum, back) => sum + total(inRange(selected, { start: addDays(week.start, -7 * back), end: addDays(week.end, -7 * back) })), 0) / 4
    return { indicator: item.id, label: item.label, current, previous: before, average, change: percentChange(before, current) }
  })
  const crimes = inRange(crimeIndicators.filter(id => id !== 'mvi-neac').flatMap(id => indicatorRows(rows, id)), week)
  const rank = (key: (row: InsightFact) => string) => {
    const counts = new Map<string, number>()
    for (const row of crimes) { const name = key(row); if (name) counts.set(name, (counts.get(name) || 0) + row.records) }
    return [...counts.entries()].map(([name, value]) => ({ name, total: value })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, 5)
  }
  const matrix = dayHourMatrix(crimes)
  const window = peakWindows(matrix, 1)[0]
  return { week, previous, lines, cities: rank(row => row.city), neighborhoods: rank(row => row.neighborhood ? `${row.neighborhood} (${row.city})` : ''),
    alerts: detectAlerts(rows, { reference: week.end, windowDays: 7 }).slice(0, 5),
    peak: window ? `${weekdayNames[window.day]}, ${String(window.start).padStart(2, '0')}h–${String((window.start + 4) % 24).padStart(2, '0')}h` : null }
}
const arrow = (change: number | null) => change === null ? '\u{1F195}' : change > 0 ? '\u{1F53A}' : change < 0 ? '\u{1F53B}' : '\u{2796}'
export function bulletinWhatsapp(bulletin: Bulletin, issued = new Date()): string {
  const lines = [
    '\u{1F4CA} *10º BPM | PMAL*',
    '\u{1F4F0} *BOLETIM SEMANAL DE INDICADORES*',
    `\u{1F4C5} Semana: ${rangeLabel(bulletin.week)}`,
    `\u{1F552} Emissão: ${issued.toLocaleDateString('pt-BR')}`,
    '--------------------',
    '*Indicadores (semana × semana anterior)*',
    ...bulletin.lines.filter(line => line.current || line.previous).map(line => `${arrow(line.change)} ${line.label}: *${line.current}* (antes ${line.previous}; ${signedPercent(line.change)})`),
  ]
  if (bulletin.cities.length) lines.push('--------------------', '\u{1F4CD} *Municípios com mais crimes*', ...bulletin.cities.map(item => `- ${item.name}: *${item.total}*`))
  if (bulletin.neighborhoods.length) lines.push('\u{1F3D8}\u{FE0F} *Bairros com mais crimes*', ...bulletin.neighborhoods.map(item => `- ${item.name}: *${item.total}*`))
  if (bulletin.peak) lines.push(`\u{23F0} Faixa de maior incidência: *${bulletin.peak}*`)
  if (bulletin.alerts.length) lines.push('--------------------', '\u{26A0}\u{FE0F} *Alertas de aumento*', ...bulletin.alerts.map(alert => `- ${alertText(alert, 7)}`))
  lines.push('--------------------', '\u{1F4DD} Dados agregados do GTB 2.0, sem dados pessoais. Sujeitos à conferência das bases oficiais.')
  return lines.join('\n')
}

// --------------------------------------------------- 9. Assistente analítico

const cityAliases = bpmCities.map(city => ({ city, key: fold(city) }))
const indicatorWords: [RegExp, IndicatorId][] = [
  // A ordem importa: a primeira expressão que casar define o indicador.
  [/(veiculo|moto|carro|automove).*(recuper|apreen|recolhid)|(recuper|apreen|recolhid).*(veiculo|moto|carro|automove)/, 'veiculos'],
  [/tentativa/, 'tentativas'], [/neac/, 'mvi-neac'],
  [/mvi|homicid|morte|assassin|latrocin|feminicid|\bmatar|mataram|\bmortos?\b|executad/, 'mvi-cad'],
  [/cvp|roubo|furto|patrimon|assalt|arromb|saidinha/, 'cvp'],
  [/domestic|mulher|maria da penha|briga de casal|companheir|esposa|marido/, 'domestica'], [/tco|termo circunstanciado/, 'tco'],
  [/sossego|barulho|som alto|paredao|perturbac/, 'sossego'], [/mandado|foragid/, 'mandados'],
  [/visita/, 'visitas'], [/arma|revolver|pistola|espingarda/, 'armas'], [/droga|entorpecente|maconha|cocaina|crack|trafico/, 'drogas'], [/ocorrencia/, 'ocorrencias'],
]
export type ParsedQuestion = { indicator: IndicatorId | null; city: string; range: Range; compare: Range | null; periodLabel: string; intent: 'total' | 'where' | 'when' | 'alerts' | 'series' | 'projection' }

export function parseQuestion(question: string, reference: string): ParsedQuestion {
  const text = question.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const compact = fold(question)
  const indicator = indicatorWords.find(([pattern]) => pattern.test(text))?.[1] || null
  const city = cityAliases.filter(item => compact.includes(item.key)).sort((a, b) => b.key.length - a.key.length)[0]?.city || ''
  const year = Number(text.match(/\b(20\d{2})\b/)?.[1]) || Number(reference.slice(0, 4))
  const monthMatches = [...text.matchAll(/\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/g)].map(match => ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'].indexOf(match[1]) + 1)
  const monthRange = (month: number, y = year): Range => ({ start: `${y}-${String(month).padStart(2, '0')}-01`, end: `${y}-${String(month).padStart(2, '0')}-${String(daysInMonth(y, month)).padStart(2, '0')}` })
  let range: Range, periodLabel: string, compare: Range | null = null
  if (monthMatches.length) {
    range = monthRange(monthMatches[0]); periodLabel = `${monthNames[monthMatches[0] - 1]} de ${year}`
    if (monthMatches[1]) compare = monthRange(monthMatches[1])
  } else if (/semana passada|ultima semana/.test(text)) { range = lastClosedWeek(reference); periodLabel = `a semana de ${rangeLabel(range)}` }
  else if (/esta semana|nesta semana|semana atual/.test(text)) { range = { start: addDays(reference, -((weekdayOf(reference) + 6) % 7)), end: reference }; periodLabel = 'a semana atual' }
  else if (/mes passado|ultimo mes/.test(text)) { const m = Number(reference.slice(5, 7)) - 1 || 12; const y = m === 12 ? Number(reference.slice(0, 4)) - 1 : Number(reference.slice(0, 4)); range = monthRange(m, y); periodLabel = `${monthNames[m - 1]} de ${y}` }
  else if (/este mes|neste mes|mes atual/.test(text)) { range = { start: reference.slice(0, 8) + '01', end: reference }; periodLabel = 'o mês atual' }
  else if (/ultimos (\d+) dias/.test(text)) { const days = Number(text.match(/ultimos (\d+) dias/)![1]); range = { start: addDays(reference, 1 - days), end: reference }; periodLabel = `os últimos ${days} dias` }
  else { range = { start: `${year}-01-01`, end: String(year) === reference.slice(0, 4) ? reference : `${year}-12-31` }; periodLabel = `${year}` }
  if (!compare && /compar|versus|\bx\b|em relacao|anterior|aument|diminu|cresc|cai|caiu|redu/.test(text)) compare = /ano passado|ano anterior/.test(text)
    ? { start: `${Number(range.start.slice(0, 4)) - 1}${range.start.slice(4)}`, end: `${Number(range.end.slice(0, 4)) - 1}${range.end.slice(4)}`.replace('-02-29', '-02-28') } : previousRange(range)
  const intent: ParsedQuestion['intent'] = /alerta|anormal|fora do padrao|incomum/.test(text) ? 'alerts'
    : /serie|semelhan|parecid|padrao|modus/.test(text) ? 'series'
    : /projec|previs|tendencia|fechar o ano|vai terminar|meta/.test(text) ? 'projection'
    : /onde|bairro|local|rua|area|municipio com mais|cidade com mais/.test(text) ? 'where'
    : /quando|horario|hora|dia da semana|turno/.test(text) ? 'when' : 'total'
  return { indicator, city, range, compare, periodLabel, intent }
}

/** Parâmetros devolvidos pela IA local, já conferidos pelo servidor. */
export type AiInterpretation = { indicator: string | null; city: string; start: string; end: string; compare: 'none' | 'previous' | 'last_year' | 'custom'; compare_start: string; compare_end: string; intent: 'total' | 'where' | 'when' | 'alerts' | 'series' | 'projection' }

const validDay = (value: string) => {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T12:00:00Z') : NaN
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}
const lastYear = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`.replace('-02-29', '-02-28')

/** Rótulo do período em português: mês inteiro, ano inteiro ou intervalo de datas. */
export function periodName(range: Range, reference: string): string {
  const [year, month] = [Number(range.start.slice(0, 4)), Number(range.start.slice(5, 7))]
  if (range.start.slice(0, 7) === range.end.slice(0, 7) && range.start.endsWith('-01')
    && (range.end === `${range.start.slice(0, 8)}${String(daysInMonth(year, month)).padStart(2, '0')}` || range.end === reference)) return `${monthNames[month - 1]} de ${year}`
  if (range.start === `${year}-01-01` && (range.end === `${year}-12-31` || range.end === reference)) return `${year}`
  return rangeLabel(range)
}

/** Converte a interpretação da IA; devolve null se algo não for aceitável, e o Stiven usa as regras. */
export function parsedFromAi(ai: AiInterpretation, reference: string): ParsedQuestion | null {
  const indicator = ai.indicator === null ? null : insightIndicators.find(item => item.id === ai.indicator)?.id
  if (indicator === undefined) return null
  if (ai.city && !bpmCities.includes(ai.city)) return null
  if (!validDay(ai.start) || !validDay(ai.end) || ai.start > ai.end) return null
  if (!['total', 'where', 'when', 'alerts', 'series', 'projection'].includes(ai.intent)) return null
  const range = { start: ai.start, end: ai.end }
  let compare: Range | null = null
  if (ai.compare === 'previous') compare = previousRange(range)
  else if (ai.compare === 'last_year') compare = { start: lastYear(range.start), end: lastYear(range.end) }
  else if (ai.compare === 'custom') {
    if (!validDay(ai.compare_start) || !validDay(ai.compare_end) || ai.compare_start > ai.compare_end) return null
    compare = { start: ai.compare_start, end: ai.compare_end }
  } else if (ai.compare !== 'none') return null
  return { indicator, city: ai.city, range, compare, periodLabel: periodName(range, reference), intent: ai.intent }
}

const intentNames: Record<ParsedQuestion['intent'], string> = { total: 'quantidade', where: 'onde ocorre', when: 'quando ocorre', alerts: 'alertas', series: 'possíveis séries', projection: 'projeção' }

/** Resumo do que foi entendido, para o analista conferir a interpretação. */
export function interpretationLabel(parsed: ParsedQuestion): string {
  return [parsed.indicator ? indicatorLabel(parsed.indicator) : 'todos os indicadores', parsed.city || '10º BPM',
    rangeLabel(parsed.range), parsed.compare ? `comparado a ${rangeLabel(parsed.compare)}` : '', intentNames[parsed.intent]]
    .filter(Boolean).join(' · ')
}

export function answerQuestion(question: string, data: InsightsDataset): string {
  return answerParsed(parseQuestion(question, referenceDay(data.rows)), data)
}

/** Sinônimos enviados à IA: o analista escreve "roubos" e "homicídios", não "CVP" e "MVI". */
export const aiIndicatorHints: Record<IndicatorId, string> = {
  cvp: 'CVP: roubos, furtos, assaltos, crimes contra o patrimônio',
  tentativas: 'Tentativas de homicídio, feminicídio ou latrocínio',
  'mvi-cad': 'MVI CAD: homicídios, mortes violentas, assassinatos, latrocínios, feminicídios (padrão para homicídios)',
  'mvi-neac': 'MVI NEAC: homicídios pela base do NEAC, só quando a pergunta citar NEAC',
  domestica: 'Violência doméstica: violência contra a mulher, Maria da Penha',
  tco: 'TCO: termos circunstanciados', ocorrencias: 'Ocorrências: total de ocorrências atendidas',
  sossego: 'Perturbação do sossego: som alto, barulho', mandados: 'Mandados cumpridos, prisões por mandado',
  veiculos: 'Veículos apreendidos, recolhidos ou recuperados de roubo e furto',
  visitas: 'Visitas orientativas, visitas comunitárias', armas: 'Armas apreendidas', drogas: 'Apreensões de drogas: maconha, cocaína, crack',
}

const periodWords = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|20\d{2})\b|semana|\bmes\b|ultimos \d+ dias|este ano|neste ano|ano atual/
const compareWords = /compar|versus|\bx\b|em relacao|aument|diminu|cresc|\bcai|caiu|redu/
const plainText = (question: string) => question.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Pergunta curta que continua a anterior: "e em Igaci?", "e no mês anterior?", "agora só tentativas". */
export function isFollowUp(question: string): boolean {
  const text = plainText(question).trim()
  return text.length <= 60 && /^(e|agora|so|somente|apenas|e se|mas)\b/.test(text)
}

const fullMonth = (range: Range) => range.start.endsWith('-01') && range.start.slice(0, 7) === range.end.slice(0, 7)
  && range.end === `${range.start.slice(0, 8)}${String(daysInMonth(Number(range.start.slice(0, 4)), Number(range.start.slice(5, 7)))).padStart(2, '0')}`
const fullYear = (range: Range) => range.start.endsWith('-01-01') && range.end === `${range.start.slice(0, 4)}-12-31`

/** Período imediatamente anterior, respeitando mês e ano civis. */
export function periodBefore(range: Range): Range {
  if (fullMonth(range)) {
    const year = Number(range.start.slice(0, 4)), month = Number(range.start.slice(5, 7))
    const [y, m] = month === 1 ? [year - 1, 12] : [year, month - 1]
    return { start: `${y}-${String(m).padStart(2, '0')}-01`, end: `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth(y, m)).padStart(2, '0')}` }
  }
  if (fullYear(range)) { const y = Number(range.start.slice(0, 4)) - 1; return { start: `${y}-01-01`, end: `${y}-12-31` } }
  return previousRange(range)
}

/** Continuação: herda a pergunta anterior e troca só o que foi dito agora, sem IA. */
export function followUp(previous: ParsedQuestion, question: string, reference: string): ParsedQuestion {
  const text = plainText(question)
  const rules = parseQuestion(question, reference)
  // "e no mês anterior?" volta a partir da pergunta anterior; mês ou ano citado vale como período novo.
  const relative = /anterior|antes/.test(text) && !/\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|20\d{2})\b/.test(text)
  const explicitPeriod = !relative && periodWords.test(text)
  const range = relative ? periodBefore(previous.range) : explicitPeriod ? rules.range : previous.range
  const compare = explicitPeriod && rules.compare ? rules.compare
    : compareWords.test(text) ? periodBefore(range)
    : range === previous.range ? previous.compare : null
  return { indicator: rules.indicator || previous.indicator, city: rules.city || previous.city, range, compare,
    periodLabel: periodName(range, reference), intent: rules.intent !== 'total' ? rules.intent : previous.intent }
}

/** Pergunta anterior no formato da IA, para dar contexto a uma nova interpretação. */
export function toInterpretation(parsed: ParsedQuestion): AiInterpretation {
  return { indicator: parsed.indicator, city: parsed.city, start: parsed.range.start, end: parsed.range.end,
    compare: parsed.compare ? 'custom' : 'none', compare_start: parsed.compare?.start || '', compare_end: parsed.compare?.end || '', intent: parsed.intent }
}

/** O que as regras viram explicitamente prevalece; a IA só completa o que faltou. */
export function mergeParsed(rules: ParsedQuestion, ai: ParsedQuestion, question: string, reference: string): ParsedQuestion {
  const text = plainText(question)
  const explicitPeriod = periodWords.test(text)
  const range = explicitPeriod ? rules.range : ai.range
  const compare = explicitPeriod && rules.compare ? rules.compare : ai.compare ?? (compareWords.test(text) ? periodBefore(range) : null)
  return { indicator: rules.indicator ?? ai.indicator, city: rules.city || ai.city, range, compare,
    periodLabel: periodName(range, reference), intent: rules.intent !== 'total' ? rules.intent : ai.intent }
}

/** Resposta calculada a partir dos parâmetros já interpretados, por regras ou pela IA. */
export function answerParsed(parsed: ParsedQuestion, data: InsightsDataset): string {
  const reference = referenceDay(data.rows)
  const place = parsed.city ? ` em ${parsed.city}` : ' no 10º BPM'
  if (parsed.intent === 'alerts') {
    const alerts = detectAlerts(data.rows, { reference }).filter(alert => !parsed.city || alert.scope.includes(parsed.city)).filter(alert => !parsed.indicator || alert.indicator === parsed.indicator)
    return alerts.length ? `Alertas de aumento fora do padrão${place} (até ${dateLabel(reference)}):\n${alerts.slice(0, 6).map(alert => '• ' + alertText(alert)).join('\n')}` : `Nenhum aumento fora do padrão${place} nas últimas duas semanas da base (até ${dateLabel(reference)}).`
  }
  if (parsed.intent === 'series') {
    const series = crimeSeries(data.rows, { start: addDays(reference, -89), end: reference }).filter(item => (!parsed.city || fold(item.city) === fold(parsed.city)) && (!parsed.indicator || item.indicator === parsed.indicator))
    return series.length ? `Possíveis séries nos últimos 90 dias${place}:\n${series.slice(0, 5).map(item => `• ${item.label}: ${item.cases} casos em ${item.place} (${item.city}), de ${dateLabel(item.start)} a ${dateLabel(item.end)}, ${item.hours}${item.tags.length ? `; em comum: ${item.tags.join(', ')}` : ''}`).join('\n')}\nSão indícios para análise; confirme nos registros.` : `Nenhuma concentração de 3 ou mais casos semelhantes nos últimos 90 dias${place}.`
  }
  if (!parsed.indicator) return 'Informe o indicador na pergunta, por exemplo: "roubos em Palmeira dos Índios em outubro comparado a setembro", "onde ocorreram mais tentativas este ano?", "quando acontecem os CVP?" ou "projeção de MVI para o ano".'
  const label = indicatorLabel(parsed.indicator)
  const selected = indicatorRows(data.rows, parsed.indicator, parsed.city)
  if (parsed.intent === 'projection') {
    const year = Number(parsed.range.start.slice(0, 4))
    const projection = projectYear(selected, year, reference)
    return `${label}${place} em ${year}: ${fmt(projection.actual)} registros até ${dateLabel(reference)}. Projeção para o ano: ${fmt(projection.projected, 0)} (faixa provável ${fmt(projection.low, 0)}–${fmt(projection.high, 0)}); ${year - 1} teve ${fmt(projection.previousYear)}. Método: ${projection.method.toLowerCase()}.`
  }
  const current = inRange(selected, parsed.range)
  const count = total(current)
  if (parsed.intent === 'where') {
    const counts = new Map<string, number>()
    for (const row of current) { const name = parsed.city ? row.neighborhood || 'Bairro não informado' : row.city; counts.set(name, (counts.get(name) || 0) + row.records) }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    return count ? `${label}${place} em ${parsed.periodLabel}: ${fmt(count)} registros. ${parsed.city ? 'Bairros' : 'Municípios'} com mais registros: ${top.map(([name, value]) => `${name} (${value})`).join(', ')}.` : `Nenhum registro de ${label}${place} em ${parsed.periodLabel}.`
  }
  if (parsed.intent === 'when') {
    const matrix = dayHourMatrix(current)
    const windows = peakWindows(matrix, 3)
    const days = weekdayNames.map((name, index) => [name, matrix.cells[index].reduce((a, b) => a + b, 0)] as const).sort((a, b) => b[1] - a[1])
    return count ? `${label}${place} em ${parsed.periodLabel}: ${fmt(count)} registros, ${fmt(count - matrix.unknownHour)} com hora informada. Dias com mais registros: ${days.slice(0, 2).map(([name, value]) => `${name} (${value})`).join(', ')}. Faixas de 4 horas mais críticas: ${windows.map(item => `${weekdayNames[item.day]} ${String(item.start).padStart(2, '0')}h–${String((item.start + 4) % 24).padStart(2, '0')}h (${item.total})`).join('; ') || 'sem hora suficiente'}.` : `Nenhum registro de ${label}${place} em ${parsed.periodLabel}.`
  }
  let answer = `${label}${place} em ${parsed.periodLabel}: ${fmt(count)} registros.`
  if (parsed.compare) {
    const before = total(inRange(selected, parsed.compare))
    answer += ` No período de comparação (${rangeLabel(parsed.compare)}): ${fmt(before)}. Variação: ${signedPercent(percentChange(before, count))} (${count - before > 0 ? '+' : ''}${count - before}).`
  }
  if (parsed.range.end > reference) answer += ` A base vai até ${dateLabel(reference)}.`
  return answer
}

// ------------------------------------------- 10. Explicação dos alertas

export type AlertDriver = { name: string; current: number; baseline: number }
export type AlertExplanation = { headline: string; history: Range; groups: { title: string; items: AlertDriver[] }[] }

const dayPeriods = [['madrugada (0h–6h)', 0], ['manhã (6h–12h)', 6], ['tarde (12h–18h)', 12], ['noite (18h–24h)', 18]] as const
const dayPeriod = (hour: number | null) => hour === null ? '' : dayPeriods.filter(([, start]) => hour >= start).at(-1)![0]

/** Onde, quando e em que naturezas a janela do alerta passou da média das 12 janelas anteriores. */
export function explainAlert(rows: InsightFact[], alert: Alert, windowDays = 14): AlertExplanation {
  const history: Range = { start: addDays(alert.range.start, -12 * windowDays), end: addDays(alert.range.start, -1) }
  const scoped = indicatorRows(rows, alert.indicator).filter(row => alert.level === 'Batalhão' || (alert.level === 'Município'
    ? row.city === alert.scope : `${row.neighborhood} · ${row.city}` === alert.scope))
  const now = inRange(scoped, alert.range), before = inRange(scoped, history)
  const drivers = (key: (row: InsightFact) => string | string[]) => {
    const counts = new Map<string, { current: number; previous: number }>()
    const add = (list: InsightFact[], field: 'current' | 'previous') => {
      for (const row of list) for (const name of [key(row)].flat()) {
        if (!name) continue
        const entry = counts.get(name) || { current: 0, previous: 0 }
        entry[field] += row.records
        counts.set(name, entry)
      }
    }
    add(now, 'current'); add(before, 'previous')
    return [...counts.entries()].map(([name, value]) => ({ name, current: value.current, baseline: Number((value.previous / 12).toFixed(1)) }))
      .filter(item => item.current >= 2 && item.current - item.baseline >= 1)
      .sort((a, b) => (b.current - b.baseline) - (a.current - a.baseline) || b.current - a.current || a.name.localeCompare(b.name)).slice(0, 3)
  }
  const place = alert.level === 'Batalhão' ? { title: 'Municípios', key: (row: InsightFact) => row.city }
    : alert.level === 'Município' ? { title: 'Bairros', key: (row: InsightFact) => row.neighborhood }
      : { title: 'Ruas', key: (row: InsightFact) => row.street }
  const groups = [
    { title: place.title, items: drivers(place.key) },
    { title: 'Naturezas', items: drivers(row => row.nature || row.category) },
    { title: 'Dias da semana', items: drivers(row => weekdayNames[weekdayOf(row.date)]) },
    { title: 'Faixas do dia', items: drivers(row => dayPeriod(row.hour)) },
    { title: 'Marcadores dos relatos', items: drivers(row => row.tags) },
  ].filter(group => group.items.length)
  return { headline: alertText(alert, windowDays), history, groups }
}

/** Fatos em texto simples: a base do rascunho da IA e o que o analista confere. */
export function alertFacts(explanation: AlertExplanation): string {
  return [
    `Alerta: ${explanation.headline}`,
    `Média anterior calculada sobre ${rangeLabel(explanation.history)}, em janelas do mesmo tamanho.`,
    ...explanation.groups.map(group => `${group.title} que mais subiram: ${group.items.map(item =>
      `${item.name} (${fmt(item.current)} agora; média anterior ${fmt(item.baseline, 1)})`).join('; ')}.`),
  ].join('\n')
}

/** Resumo do boletim por regras: só os destaques, cada número junto do seu indicador. */
export function bulletinSummary(bulletin: Bulletin): string {
  const moved = bulletin.lines.filter(line => line.current || line.previous)
  const change = (line: BulletinLine) => `${line.label} de ${line.previous} para ${line.current}${line.change === null ? '' : ` (${signedPercent(line.change)})`}`
  const up = moved.filter(line => line.current > line.previous).sort((a, b) => (b.current - b.previous) - (a.current - a.previous))
  const down = moved.filter(line => line.current < line.previous).sort((a, b) => (a.current - a.previous) - (b.current - b.previous))
  const same = moved.filter(line => line.current === line.previous)
  const parts = [
    !moved.length ? 'Nenhum registro nos indicadores nesta semana e na anterior.' : '',
    up.length ? `Aumentos em relação à semana anterior: ${up.map(change).join('; ')}.` : '',
    down.length ? `Quedas: ${down.map(change).join('; ')}.` : '',
    same.length ? `Sem variação: ${same.map(line => `${line.label} (${line.current})`).join('; ')}.` : '',
    bulletin.cities[0] ? `Município com mais crimes: ${bulletin.cities[0].name} (${bulletin.cities[0].total}).` : '',
    bulletin.peak ? `Faixa de 4 horas com mais crimes: ${bulletin.peak}.` : '',
    bulletin.alerts.length ? `Alerta de aumento: ${bulletin.alerts.map(alert => alertText(alert, 7)).join(' ')}` : moved.length ? 'Nenhum alerta de aumento fora do padrão na semana.' : '',
  ]
  return parts.filter(Boolean).join(' ')
}
