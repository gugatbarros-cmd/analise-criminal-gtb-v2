/**
 * Ferramentas de análise criminal sobre os fatos agregados da central (sem nomes):
 * efeito de operações, risco do terreno, repetição próxima, sinais antecedentes e taxas.
 * Tudo roda no navegador, no GTB local e na consulta online.
 */
import { bpmCities, fold } from './report-model'
import { addDays, dayDiff, indicatorRows, type InsightFact } from './insights-model'
import { normalCdf } from './mvi-forecast-model'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const mean = (values: number[]) => values.length ? sum(values) / values.length : 0
const round = (value: number, digits = 2) => Number(value.toFixed(digits))
const twoSided = (z: number) => 2 * (1 - normalCdf(Math.abs(z)))
const count = (rows: InsightFact[], start: string, end: string) => rows.reduce((total, row) => total + (row.date >= start && row.date <= end ? row.records : 0), 0)
const bpm = new Set(bpmCities.map(fold))
const inBpm = (row: InsightFact) => bpm.has(fold(row.city))

export { nationalReference, population2022, populationOf, populationSource, ratePer100k } from './population'

// ------------------------------------------------- 2. Efeito de operações

export type Operation = { id: string; name: string; indicator: string; city: string; neighborhood: string; start: string; end: string }
export type Impact = {
  days: number; pre: { start: string; end: string }; post: { start: string; end: string }
  treated: { pre: number; post: number; change: number | null }
  control: { pre: number; post: number; change: number | null; label: string }
  lastYear: { post: number; change: number | null }
  effect: number | null; low: number | null; high: number | null; p: number | null; verdict: string
  displacement: { label: string; pre: number; post: number; wdq: number | null; reading: string } | null
  weekly: { week: string; treated: number; control: number; phase: 'antes' | 'durante' }[]
}
const changeOf = (before: number, after: number) => before === 0 ? null : round((after - before) / before * 100, 1)

/**
 * Antes × durante na área da operação, comparado com o restante do batalhão
 * (diferença-em-diferenças em razão de taxas de Poisson). Com bairro escolhido,
 * mede também deslocamento para o restante do município (WDQ de Bowers e Johnson).
 */
export function operationImpact(rows: InsightFact[], operation: Operation, reference: string): Impact | null {
  const end = operation.end && operation.end < reference ? operation.end : reference
  if (!operation.start || operation.start > end) return null
  const days = dayDiff(operation.start, end) + 1
  const pre = { start: addDays(operation.start, -days), end: addDays(operation.start, -1) }
  const post = { start: operation.start, end }
  const selected = indicatorRows(rows, operation.indicator)
  const sameCity = (row: InsightFact) => fold(row.city) === fold(operation.city)
  const inArea = (row: InsightFact) => sameCity(row) && (!operation.neighborhood || fold(row.neighborhood) === fold(operation.neighborhood))
  const area = selected.filter(inArea), control = selected.filter(row => inBpm(row) && !sameCity(row))
  const a0 = count(area, pre.start, pre.end), a1 = count(area, post.start, post.end)
  const c0 = count(control, pre.start, pre.end), c1 = count(control, post.start, post.end)
  const lastYearPost = count(area, addDays(post.start, -364), addDays(post.end, -364))
  // Razão das razões com correção de continuidade; variância de Poisson do log.
  const ratio = ((a1 + 0.5) / (a0 + 0.5)) / ((c1 + 0.5) / (c0 + 0.5))
  const se = Math.sqrt(1 / (a1 + 0.5) + 1 / (a0 + 0.5) + 1 / (c1 + 0.5) + 1 / (c0 + 0.5))
  const enough = a0 + a1 >= 4 && c0 + c1 >= 4
  const effect = enough ? round((ratio - 1) * 100, 1) : null
  const low = enough ? round((Math.exp(Math.log(ratio) - 1.96 * se) - 1) * 100, 1) : null
  const high = enough ? round((Math.exp(Math.log(ratio) + 1.96 * se) - 1) * 100, 1) : null
  const p = enough ? round(twoSided(Math.log(ratio) / se), 4) : null
  const verdict = !enough ? 'Poucos registros para avaliar com segurança: acompanhe por mais tempo.'
    : p! < 0.05 ? (effect! < 0 ? 'Redução maior que a do restante do batalhão, estatisticamente significativa.' : 'Aumento maior que o do restante do batalhão, estatisticamente significativo.')
      : 'A variação na área não difere de forma significativa da variação do restante do batalhão.'
  let displacement: Impact['displacement'] = null
  if (operation.neighborhood) {
    const buffer = selected.filter(row => sameCity(row) && fold(row.neighborhood) !== fold(operation.neighborhood))
    const b0 = count(buffer, pre.start, pre.end), b1 = count(buffer, post.start, post.end)
    const success = c1 && c0 ? a1 / c1 - a0 / c0 : null
    const wdq = success && c1 && c0 ? round((b1 / c1 - b0 / c0) / success, 2) : null
    const reading = wdq === null ? 'Sem base para medir deslocamento.'
      : success! >= 0 ? 'A área da operação não melhorou em relação ao controle; o WDQ não se aplica.'
        : wdq > 0 ? 'Difusão de benefícios: o restante do município também melhorou.'
          : wdq < -1 ? 'Deslocamento maior que o ganho: o crime parece ter migrado para o restante do município.'
            : wdq < 0 ? 'Deslocamento parcial para o restante do município, menor que o ganho na área.' : 'Sem deslocamento aparente.'
    displacement = { label: `Restante de ${operation.city}`, pre: b0, post: b1, wdq, reading }
  }
  const weekly: Impact['weekly'] = []
  for (let start = pre.start; start <= post.end; start = addDays(start, 7)) {
    const stop = addDays(start, 6) < post.end ? addDays(start, 6) : post.end
    weekly.push({ week: start, treated: count(area, start, stop), control: count(control, start, stop), phase: start < post.start ? 'antes' : 'durante' })
  }
  return { days, pre, post, treated: { pre: a0, post: a1, change: changeOf(a0, a1) }, control: { pre: c0, post: c1, change: changeOf(c0, c1), label: 'Demais municípios do 10º BPM' },
    lastYear: { post: lastYearPost, change: changeOf(lastYearPost, a1) }, effect, low, high, p, verdict, displacement, weekly }
}

// --------------------------------------------------- 3. Risco do terreno

export const CELL = 0.005 // cerca de 550 m
export type RiskFactor = { id: string; label: string; match: (row: InsightFact) => boolean }
const natureHas = (pattern: RegExp) => (row: InsightFact) => row.source === 'ocorrencias' && pattern.test(fold(row.nature))
export const riskFactors: RiskFactor[] = [
  { id: 'drogas', label: 'Ocorrências de drogas', match: natureHas(/drog|entorpecente|trafico/) },
  { id: 'armas', label: 'Armas e disparos', match: natureHas(/arma|disparo|municao/) },
  { id: 'sossego', label: 'Perturbação do sossego (bares, festas)', match: row => row.source === 'ocorrencias' && row.indicators.includes('Sossego') },
  { id: 'brigas', label: 'Brigas, rixas e lesões', match: natureHas(/rixa|viasdefato|lesaocorporal|briga/) },
  { id: 'cvp', label: 'Roubos (CVP)', match: row => row.source === 'ocorrencias' && row.indicators.includes('CVP') },
  { id: 'domestica', label: 'Violência doméstica', match: row => row.source === 'ocorrencias' && row.indicators.includes('Doméstica') },
]
export const riskTargets = {
  letal: { label: 'Violência letal e tentativas (MVI CAD + tentativas)', ids: ['mvi-cad', 'tentativas'] },
  cvp: { label: 'Roubos (CVP)', ids: ['cvp'] },
} as const
export type RiskTarget = keyof typeof riskTargets
export type RiskCell = { key: string; place: string; city: string; score: number; factors: string[]; past: number; latitude: number; longitude: number }
export type RiskModel = {
  factors: { id: string; label: string; rr: number; p: number; exposed: number; used: boolean }[]
  cells: RiskCell[]; universe: number
  validation: { trainEnd: string; testStart: string; testEvents: number; rtmHit: number | null; hotspotHit: number | null } | null
}
const cellOf = (row: InsightFact) => row.latitude === null || row.longitude === null ? null : `${Math.floor(row.latitude / CELL)}|${Math.floor(row.longitude / CELL)}`
const neighbors = (key: string) => { const [a, b] = key.split('|').map(Number); const out: string[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(`${a + i}|${b + j}`); return out }

function fitRisk(rows: InsightFact[], targetRows: InsightFact[], start: string, end: string, factors: RiskFactor[]) {
  const universe = new Set<string>(), targets = new Map<string, number>()
  const present = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.date < start || row.date > end || !inBpm(row)) continue
    const cell = cellOf(row); if (!cell) continue
    universe.add(cell)
    for (const factor of factors) if (factor.match(row)) {
      // Influência espacial: a célula do fator e as oito vizinhas.
      for (const near of neighbors(cell)) { if (!present.has(near)) present.set(near, new Set()); present.get(near)!.add(factor.id) }
    }
  }
  for (const row of targetRows) {
    if (row.date < start || row.date > end) continue
    const cell = cellOf(row); if (!cell) continue
    universe.add(cell); targets.set(cell, (targets.get(cell) || 0) + row.records)
  }
  const cells = [...universe]
  // Regressão de Poisson com todos os fatores juntos: fatores que andam juntos não somam risco em dobro.
  const candidates = factors.filter(factor => { const exposed = cells.filter(cell => present.get(cell)?.has(factor.id)).length; return exposed > 0 && exposed < cells.length })
  const y = cells.map(cell => targets.get(cell) || 0)
  const fit = candidates.length && sum(y) >= 5 ? poissonRegression(y, candidates.map(factor => cells.map(cell => present.get(cell)?.has(factor.id) ? 1 : 0))) : null
  const results = factors.map(factor => {
    const index = candidates.indexOf(factor)
    const exposed = cells.filter(cell => present.get(cell)?.has(factor.id)).length
    if (!fit || index < 0 || !fit.se[index + 1]) return { id: factor.id, label: factor.label, rr: 1, p: 1, exposed, used: false }
    const beta = fit.beta[index + 1], p = twoSided(beta / fit.se[index + 1])
    return { id: factor.id, label: factor.label, rr: round(Math.exp(beta)), p: round(p, 4), exposed, used: beta > 0 && p < 0.05 }
  })
  const score = (cell: string) => results.filter(item => item.used && present.get(cell)?.has(item.id)).reduce((value, item) => value * item.rr, 1)
  return { cells, targets, present, results, score }
}

/** Mapa de risco do terreno com fatores da própria base e validação no período mais recente. */
export function riskTerrain(rows: InsightFact[], target: RiskTarget, reference: string, months = 24): RiskModel | null {
  const targetRows = riskTargets[target].ids.flatMap(id => indicatorRows(rows, id))
  const factors = riskFactors.filter(factor => !(target === 'cvp' && factor.id === 'cvp'))
  const start = addDays(reference, -months * 30)
  const model = fitRisk(rows, targetRows, start, reference, factors)
  if (!model.cells.length) return null
  // Validação: ajusta até seis meses antes da referência e testa nos seis meses finais.
  const testStart = addDays(reference, -182), trainEnd = addDays(testStart, -1)
  const train = fitRisk(rows, targetRows, start, trainEnd, factors)
  let validation: RiskModel['validation'] = null
  const testEvents = targetRows.filter(row => row.date >= testStart && row.date <= reference && cellOf(row))
  const testTotal = sum(testEvents.map(row => row.records))
  if (train.cells.length >= 20 && testTotal >= 5) {
    const top = Math.max(1, Math.round(train.cells.length * 0.1))
    const byRisk = new Set([...train.cells].sort((a, b) => train.score(b) - train.score(a) || (train.targets.get(b) || 0) - (train.targets.get(a) || 0)).slice(0, top))
    const byHotspot = new Set([...train.cells].sort((a, b) => (train.targets.get(b) || 0) - (train.targets.get(a) || 0)).slice(0, top))
    const hits = (set: Set<string>) => round(sum(testEvents.filter(row => set.has(cellOf(row)!)).map(row => row.records)) / testTotal * 100, 1)
    validation = { trainEnd, testStart, testEvents: testTotal, rtmHit: hits(byRisk), hotspotHit: hits(byHotspot) }
  }
  const labels = new Map<string, { streets: Map<string, number>; city: string; lat: number; lon: number; n: number }>()
  for (const row of rows) {
    const cell = cellOf(row); if (!cell || row.date < start || !inBpm(row)) continue
    const item = labels.get(cell) || { streets: new Map(), city: row.city, lat: 0, lon: 0, n: 0 }
    const name = row.street || row.neighborhood
    if (name) item.streets.set(name, (item.streets.get(name) || 0) + row.records)
    item.lat += row.latitude!; item.lon += row.longitude!; item.n++
    labels.set(cell, item)
  }
  const cells = model.cells.map(cell => {
    const label = labels.get(cell)
    const place = label ? [...label.streets.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Área sem rua informada' : 'Área sem rua informada'
    const [a, b] = cell.split('|').map(Number)
    return { key: cell, place, city: label?.city || '', score: round(model.score(cell)), past: model.targets.get(cell) || 0,
      factors: model.results.filter(item => item.used && model.present.get(cell)?.has(item.id)).map(item => item.label),
      latitude: label?.n ? round(label.lat / label.n, 5) : round((a + 0.5) * CELL, 5), longitude: label?.n ? round(label.lon / label.n, 5) : round((b + 0.5) * CELL, 5) }
  }).filter(cell => cell.score > 1).sort((a, b) => b.score - a.score || b.past - a.past).slice(0, 30)
  return { factors: model.results, cells, universe: model.cells.length, validation }
}

// ------------------------------------------------ 4. Repetição próxima (Knox)

export const knoxSpace = [250, 500, 1000] as const // metros
export const knoxTime = [7, 14, 30, 60] as const // dias
export type KnoxCell = { space: number; time: number; observed: number; expected: number; ratio: number | null; p: number }
export type KnoxResult = { events: number; permutations: number; cells: KnoxCell[]; significant: KnoxCell[]; active: { date: string; place: string; city: string; until: string; latitude: number; longitude: number }[] }

/** Gerador pseudoaleatório determinístico (mulberry32): o mesmo resultado a cada abertura. */
export function seeded(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}
const timeBin = (days: number) => knoxTime.findIndex(limit => days <= limit)

/** Teste de Knox: pares de fatos próximos no espaço e no tempo, contra datas embaralhadas. */
export function knoxTest(rows: InsightFact[], ids: string[], reference: string, options: { months?: number; permutations?: number; maxEvents?: number; city?: string } = {}): KnoxResult | null {
  const months = options.months ?? 24, permutations = options.permutations ?? 99, maxEvents = options.maxEvents ?? 900
  const start = addDays(reference, -months * 30)
  const events: { day: number; lat: number; lon: number; date: string; place: string; city: string }[] = []
  for (const row of ids.flatMap(id => indicatorRows(rows, id, options.city))) {
    if (row.date < start || row.date > reference || row.latitude === null || row.longitude === null) continue
    for (let copy = 0; copy < row.records; copy++) events.push({ day: dayDiff(start, row.date), lat: row.latitude, lon: row.longitude, date: row.date, place: row.street || row.neighborhood || 'Local sem rua informada', city: row.city })
  }
  if (events.length < 10) return null
  events.sort((a, b) => b.day - a.day)
  const used = events.slice(0, maxEvents)
  // Pares próximos no espaço: calculados uma vez; só as datas mudam nas permutações.
  const close: { i: number; j: number; space: number }[] = []
  for (let i = 0; i < used.length; i++) for (let j = i + 1; j < used.length; j++) {
    const meters = distanceMeters(used[i].lat, used[i].lon, used[j].lat, used[j].lon)
    const space = knoxSpace.findIndex(limit => meters <= limit)
    if (space >= 0) close.push({ i, j, space })
  }
  const tally = (days: number[]) => {
    const table = knoxSpace.map(() => knoxTime.map(() => 0))
    for (const pair of close) { const time = timeBin(Math.abs(days[pair.i] - days[pair.j])); if (time >= 0) table[pair.space][time]++ }
    return table
  }
  const observed = tally(used.map(event => event.day))
  const random = seeded(20261221)
  const sums = knoxSpace.map(() => knoxTime.map(() => 0)), above = knoxSpace.map(() => knoxTime.map(() => 0))
  const days = used.map(event => event.day)
  for (let run = 0; run < permutations; run++) {
    for (let index = days.length - 1; index > 0; index--) { const swap = Math.floor(random() * (index + 1)); [days[index], days[swap]] = [days[swap], days[index]] }
    const table = tally(days)
    table.forEach((line, s) => line.forEach((value, t) => { sums[s][t] += value; if (value >= observed[s][t]) above[s][t]++ }))
  }
  const cells: KnoxCell[] = []
  knoxSpace.forEach((space, s) => knoxTime.forEach((time, t) => {
    const expected = sums[s][t] / permutations
    cells.push({ space, time, observed: observed[s][t], expected: round(expected), ratio: expected ? round(observed[s][t] / expected) : null, p: round((above[s][t] + 1) / (permutations + 1), 3) })
  }))
  const significant = cells.filter(cell => cell.p <= 0.05 && (cell.ratio ?? 0) >= 1.2 && cell.observed >= 3)
  // Zonas ativas: fatos recentes dentro da janela significativa mais curta.
  const window = significant.filter(cell => cell.space <= 500).sort((a, b) => a.time - b.time)[0]
  const active = window ? used.filter(event => dayDiff(event.date, reference) < window.time).map(event => ({ date: event.date, place: event.place, city: event.city, until: addDays(event.date, window.time), latitude: event.lat, longitude: event.lon })) : []
  return { events: used.length, permutations, cells, significant, active }
}

// ------------------------------- 4b. Alertas de reforço por repetição próxima

export const REINFORCEMENT_HOURS = 48
export const lethalIndicators = ['mvi-cad', 'tentativas'] as const
export type ReinforcementAlert = {
  indicator: string; date: string; hour: number | null; place: string; city: string; latitude: number; longitude: number
  radius: number; deadline: string; events: number
}
export type ReinforcementResult = { pattern: KnoxCell | null; alerts: ReinforcementAlert[]; base: number }

const pad = (value: number) => String(value).padStart(2, '0')
/** Momento do fato no fuso local; sem hora, considera o fim do dia (a janela nunca termina antes do devido). */
function factTime(date: string, hour: number | null): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day, hour ?? 23, hour === null ? 59 : 0)
}
const localStamp = (moment: Date) => `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}T${pad(moment.getHours())}:${pad(moment.getMinutes())}`
const localDay = (moment: Date) => localStamp(moment).slice(0, 10)

/** Escolhe o padrão de Knox que orienta o reforço: a janela de tempo mais curta e, nela, o menor raio. */
export function reinforcementPattern(result: KnoxResult | null): KnoxCell | null {
  if (!result?.significant.length) return null
  return [...result.significant].sort((a, b) => a.time - b.time || a.space - b.space)[0]
}

/**
 * Alertas de reforço: cada homicídio (MVI CAD) ou tentativa das últimas 48 horas gera reforço no raio
 * em que o teste de Knox comprovou repetição próxima. Sem padrão significativo, não há alerta: a
 * repetição costuma ser superestimada, por isso o teste vem antes do aviso.
 */
export function nearRepeatAlerts(rows: InsightFact[], now: Date, options: { city?: string; hours?: number; knox?: KnoxResult | null } = {}): ReinforcementResult {
  const hours = options.hours ?? REINFORCEMENT_HOURS
  const today = localDay(now)
  const knox = options.knox !== undefined ? options.knox : knoxTest(rows, [...lethalIndicators], today, { city: options.city })
  const pattern = reinforcementPattern(knox)
  const base = knox?.events ?? 0
  if (!pattern) return { pattern: null, alerts: [], base }
  const alerts: ReinforcementAlert[] = []
  for (const indicator of lethalIndicators) {
    for (const row of indicatorRows(rows, indicator, options.city)) {
      if (row.latitude === null || row.longitude === null || row.date > today) continue
      const start = factTime(row.date, row.hour)
      const deadline = new Date(start.getTime() + hours * 3600000)
      if (deadline <= now) continue
      // Fatos no mesmo raio formam um só alerta, com o prazo do mais recente.
      const near = alerts.find(alert => distanceMeters(alert.latitude, alert.longitude, row.latitude!, row.longitude!) <= pattern.space)
      const stamp = localStamp(deadline)
      if (near) {
        near.events += row.records
        if (stamp > near.deadline) Object.assign(near, { indicator, date: row.date, hour: row.hour, deadline: stamp })
        continue
      }
      alerts.push({ indicator, date: row.date, hour: row.hour, place: row.street || row.neighborhood || 'Local sem rua informada', city: row.city,
        latitude: row.latitude, longitude: row.longitude, radius: pattern.space, deadline: stamp, events: row.records })
    }
  }
  alerts.sort((a, b) => b.deadline.localeCompare(a.deadline))
  return { pattern, alerts, base }
}

/** Texto curto do alerta de reforço. */
export function reinforcementText(alert: ReinforcementAlert, pattern: KnoxCell): string {
  const [day, time] = alert.deadline.split('T')
  const what = alert.indicator === 'mvi-cad' ? 'MVI' : 'Tentativa de homicídio'
  const more = alert.events > 1 ? ` (${alert.events} fatos no raio)` : ''
  return `${what} em ${alert.place}, ${alert.city}${more}: reforço no raio de ${alert.radius} m até ${day.split('-').reverse().slice(0, 2).join('/')} às ${time}. `
    + `Na base, novos fatos até ${pattern.space} m em até ${pattern.time} dias ocorrem ${String(pattern.ratio ?? 0).replace('.', ',')}× mais que o acaso.`
}

// --------------------------------------------- 6. Sinais antecedentes das MVI

export type Predictor = { id: string; label: string; select: (rows: InsightFact[]) => InsightFact[] }
export const predictors: Predictor[] = [
  { id: 'tentativas', label: 'Tentativas de homicídio', select: rows => indicatorRows(rows, 'tentativas') },
  { id: 'disparos', label: 'Disparos de arma de fogo', select: rows => indicatorRows(rows, 'ocorrencias').filter(row => /disparo/.test(fold(row.nature))) },
  { id: 'cvp', label: 'Roubos (CVP)', select: rows => indicatorRows(rows, 'cvp') },
  { id: 'armas', label: 'Armas apreendidas', select: rows => indicatorRows(rows, 'armas') },
  { id: 'drogas', label: 'Apreensões de drogas', select: rows => indicatorRows(rows, 'drogas') },
  { id: 'sossego', label: 'Perturbação do sossego', select: rows => indicatorRows(rows, 'sossego') },
  { id: 'domestica', label: 'Violência doméstica', select: rows => indicatorRows(rows, 'domestica') },
]
export type Signal = { id: string; label: string; lag: number; rr: number; low: number; high: number; p: number; strong: boolean; recent: number; usual: number; elevated: boolean }

/** Regressão de Poisson por IRLS com qualquer número de colunas (pequeno). */
export function poissonRegression(y: number[], columns: number[][]): { beta: number[]; se: number[] } | null {
  const k = columns.length + 1, n = y.length
  const x = (row: number, col: number) => col === 0 ? 1 : columns[col - 1][row]
  const beta = Array(k).fill(0); beta[0] = Math.log(Math.max(mean(y), 1e-6))
  let info: number[][] = []
  for (let iteration = 0; iteration < 60; iteration++) {
    const grad = Array(k).fill(0); info = Array.from({ length: k }, () => Array(k).fill(0))
    for (let row = 0; row < n; row++) {
      let eta = 0; for (let col = 0; col < k; col++) eta += beta[col] * x(row, col)
      const mu = Math.exp(Math.min(eta, 30))
      for (let a = 0; a < k; a++) { grad[a] += (y[row] - mu) * x(row, a); for (let b = 0; b < k; b++) info[a][b] += mu * x(row, a) * x(row, b) }
    }
    const step = solve(info, grad); if (!step) return null
    let change = 0; for (let col = 0; col < k; col++) { beta[col] += step[col]; change = Math.max(change, Math.abs(step[col])) }
    if (change < 1e-9) break
  }
  let pearson = 0
  for (let row = 0; row < n; row++) { let eta = 0; for (let col = 0; col < k; col++) eta += beta[col] * x(row, col); const mu = Math.exp(eta); pearson += (y[row] - mu) ** 2 / mu }
  const dispersion = Math.max(1, pearson / Math.max(1, n - k))
  const inverse = invert(info); if (!inverse) return null
  return { beta, se: inverse.map((line, index) => Math.sqrt(Math.max(0, line[index] * dispersion))) }
}
function solve(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length, a = matrix.map((line, index) => [...line, vector[index]])
  for (let col = 0; col < n; col++) {
    let pivot = col; for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row
    if (Math.abs(a[pivot][col]) < 1e-12) return null
    const swap = a[col]; a[col] = a[pivot]; a[pivot] = swap
    for (let row = 0; row < n; row++) if (row !== col) { const factor = a[row][col] / a[col][col]; for (let c = col; c <= n; c++) a[row][c] -= factor * a[col][c] }
  }
  return a.map((line, index) => line[n] / line[index])
}
function invert(matrix: number[][]): number[][] | null {
  const n = matrix.length, columns: number[][] = []
  for (let col = 0; col < n; col++) { const unit = Array(n).fill(0); unit[col] = 1; const result = solve(matrix, unit); if (!result) return null; columns.push(result) }
  return matrix.map((_, row) => columns.map(column => column[row]))
}

const weekIndex = (start: string, day: string) => Math.floor(dayDiff(start, day) / 7)
function weeklySeries(rows: InsightFact[], start: string, weeks: number): number[] {
  const series = Array(weeks).fill(0) as number[]
  for (const row of rows) { const index = weekIndex(start, row.date); if (index >= 0 && index < weeks) series[index] += row.records }
  return series
}

/**
 * Para cada indicador candidato, procura a defasagem (1 a 8 semanas) em que ele mais
 * antecipa as MVI, com regressão de Poisson controlando a tendência. Mostra também se o
 * candidato está elevado nas últimas quatro semanas.
 */
export function leadingSignals(rows: InsightFact[], target: 'mvi-neac' | 'mvi-cad', reference: string, city = '', weeks = 156): { weeks: number; targetTotal: number; signals: Signal[] } | null {
  const start = addDays(reference, -weeks * 7 + 1)
  const targetSeries = weeklySeries(indicatorRows(rows, target, city), start, weeks)
  if (sum(targetSeries) < 10) return null
  const maxLag = 8, signals: Signal[] = []
  const trend = Array.from({ length: weeks - maxLag }, (_, index) => (index - (weeks - maxLag) / 2) / weeks)
  for (const predictor of predictors) {
    const chosen = predictor.select(rows).filter(row => !city || fold(row.city) === fold(city))
    const series = weeklySeries(chosen, start, weeks)
    const sd = Math.sqrt(mean(series.map(value => (value - mean(series)) ** 2)))
    if (!sd || sum(series) < 10) continue
    let best: Signal | null = null, bestZ = -Infinity
    for (let lag = 1; lag <= maxLag; lag++) {
      const y = targetSeries.slice(maxLag), x = series.slice(maxLag - lag, weeks - lag).map(value => (value - mean(series)) / sd)
      const fit = poissonRegression(y, [trend, x]); if (!fit || !fit.se[2]) continue
      const z = fit.beta[2] / fit.se[2], p = twoSided(z)
      // Escolhe pela estatística z (p satura em zero quando o sinal é muito forte).
      if (!best || z > bestZ) bestZ = z, best = { id: predictor.id, label: predictor.label, lag, rr: round(Math.exp(fit.beta[2])), low: round(Math.exp(fit.beta[2] - 1.96 * fit.se[2])), high: round(Math.exp(fit.beta[2] + 1.96 * fit.se[2])), p: round(p, 4), strong: false, recent: 0, usual: 0, elevated: false }
    }
    if (!best) continue
    const recent = sum(series.slice(-4)), usual = mean(Array.from({ length: 12 }, (_, index) => sum(series.slice(weeks - 4 * (index + 2), weeks - 4 * (index + 1)))))
    // Bonferroni sobre as oito defasagens testadas: evita achar sinal por acaso.
    best.strong = best.rr > 1 && best.p < 0.05 / maxLag
    best.recent = recent; best.usual = round(usual, 1)
    best.elevated = recent > usual + 2 * Math.sqrt(Math.max(usual, 1))
    signals.push(best)
  }
  return { weeks, targetTotal: sum(targetSeries), signals: signals.sort((a, b) => a.p - b.p) }
}
