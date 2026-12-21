/**
 * Estudo criminal e projeção do MVI NEAC sobre os últimos cinco anos completos.
 *
 * Usa somente os fatos agregados da central de inteligência (sem nomes nem relatos).
 * Ferramentas: variação ano a ano, quinquênio atual × anterior, mesmo período,
 * regressão de Poisson com correção de sobredispersão (tendência mensal), teste de
 * Mann-Kendall, inclinação de Theil-Sen, índice sazonal, suavização exponencial de
 * Holt e média recente, combinadas em uma projeção conferida por validação retroativa.
 * As projeções são estimativas estatísticas; não substituem a análise humana.
 */
import { nationalReference, ratePer100k } from './population'
import { dayDiff, fmt, indicatorRows, monthNames, weekdayNames, weekdayOf, type InsightFact } from './insights-model'

export type YearLine = { year: number; total: number; samePeriod: number; change: number | null; index: number | null; rate: number | null }
export type Trend = { annualChange: number; low: number; high: number; p: number; dispersion: number; significant: boolean; direction: 'queda' | 'alta' | 'estável' }
export type MannKendall = { s: number; z: number; p: number; direction: 'queda' | 'alta' | 'sem tendência' }
export type MethodForecast = { id: 'poisson' | 'holt' | 'media'; label: string; value: number }
export type Forecast = { year: number; value: number; low: number; high: number; methods: MethodForecast[]; monthly: { month: number; value: number }[] }
export type Backtest = { year: number; actual: number; predicted: number; error: number; methods: MethodForecast[] }
export type MethodScore = { id: MethodForecast['id']; label: string; error: number; weight: number }
export type CityLine = { city: string; rate: number | null; years: number[]; ytd: number; ytdPrevious: number; fiveYearChange: number | null; trend: number | null; closing: number; next: number; direction: 'queda' | 'alta' | 'estável' }
export type Distribution = { name: string; first: number; last: number; window: number; share: number }
export type MviForecastStudy = {
  reference: string; city: string; currentYear: number; years: number[]; total: number
  rate: { mean: number | null; closing: number | null; next: number | null; national: typeof nationalReference }
  lines: YearLine[]; current: YearLine; currentRank: number
  fiveYearChange: number | null; cagr: number | null; mean: number; deviation: number
  quinquennium: { current: number; previous: number; change: number | null; previousYears: [number, number] }
  ols: { slope: number; r2: number }; theilSen: number
  trend: Trend | null; mannKendall: MannKendall | null
  seasonality: { month: number; mean: number; index: number }[]
  weekdays: { name: string; total: number }[]; bands: { name: string; total: number }[]; hourCoverage: { valid: number; total: number }
  categories: Distribution[]; tags: Distribution[]; cities: CityLine[]
  closing: { value: number; low: number; high: number; methods: { label: string; value: number }[] }
  next: Forecast | null; backtests: Backtest[]; backtestError: number | null; scores: MethodScore[]
  findings: string[]
}

const MONTHS = 12
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
const daysInYear = (year: number) => dayDiff(`${year}-01-01`, `${year}-12-31`) + 1
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const mean = (values: number[]) => values.length ? sum(values) / values.length : 0
const round = (value: number, digits = 1) => Number(value.toFixed(digits))
export const percent = (before: number, after: number): number | null => before === 0 ? (after === 0 ? 0 : null) : (after - before) / before * 100
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Função de distribuição normal padrão (aproximação de Abramowitz-Stegun). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)
  const tail = density * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z >= 0 ? 1 - tail : tail
}
const twoSided = (z: number) => 2 * (1 - normalCdf(Math.abs(z)))

/** Mesmo dia/mês em outro ano; 29/02 vira 28/02 nos anos comuns. */
export function sameDay(reference: string, year: number): string {
  const day = `${year}${reference.slice(4)}`
  return day.endsWith('-02-29') && daysInMonth(year, 2) === 28 ? `${year}-02-28` : day
}

type Series = { months: Map<string, number>; byYear: Map<number, number> }
function series(rows: InsightFact[]): Series {
  const months = new Map<string, number>(), byYear = new Map<number, number>()
  for (const row of rows) {
    const month = row.date.slice(0, 7), year = Number(row.date.slice(0, 4))
    months.set(month, (months.get(month) || 0) + row.records)
    byYear.set(year, (byYear.get(year) || 0) + row.records)
  }
  return { months, byYear }
}
const countBetween = (rows: InsightFact[], start: string, end: string) => rows.reduce((total, row) => total + (row.date >= start && row.date <= end ? row.records : 0), 0)
const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`

// ------------------------------------------------------- Ferramentas estatísticas

export type PoissonFit = { a: number; b: number; varA: number; varB: number; cov: number; dispersion: number; center: number }
/**
 * Regressão de Poisson log-linear (IRLS) com exposição em dias: log μ = a + b·t + log(dias).
 * A dispersão de Pearson corrige os erros-padrão (quase-Poisson) quando há variação extra.
 */
export function poissonTrend(points: { t: number; y: number; exposure: number }[]): PoissonFit | null {
  if (points.length < 3 || sum(points.map(point => point.y)) === 0) return null
  const center = mean(points.map(point => point.t))
  const data = points.map(point => ({ ...point, x: point.t - center }))
  let a = Math.log(sum(data.map(point => point.y)) / sum(data.map(point => point.exposure))), b = 0
  let info = [0, 0, 0]
  for (let iteration = 0; iteration < 50; iteration++) {
    let s0 = 0, s1 = 0, i00 = 0, i01 = 0, i11 = 0
    for (const point of data) {
      const mu = point.exposure * Math.exp(a + b * point.x)
      s0 += point.y - mu; s1 += (point.y - mu) * point.x
      i00 += mu; i01 += mu * point.x; i11 += mu * point.x * point.x
    }
    const determinant = i00 * i11 - i01 * i01
    if (!(determinant > 0)) return null
    const da = (i11 * s0 - i01 * s1) / determinant, db = (i00 * s1 - i01 * s0) / determinant
    a += da; b += db; info = [i00, i01, i11]
    if (Math.abs(da) < 1e-10 && Math.abs(db) < 1e-10) break
  }
  const pearson = sum(data.map(point => { const mu = point.exposure * Math.exp(a + b * point.x); return (point.y - mu) ** 2 / mu }))
  const dispersion = Math.max(1, pearson / Math.max(1, data.length - 2))
  const determinant = info[0] * info[2] - info[1] * info[1]
  return { a, b, varA: dispersion * info[2] / determinant, varB: dispersion * info[0] / determinant, cov: -dispersion * info[1] / determinant, dispersion, center }
}

/** Soma esperada em um conjunto de períodos e sua variância preditiva (parâmetros + contagem). */
function poissonPredict(fit: PoissonFit, points: { t: number; exposure: number }[]) {
  let total = 0, weighted = 0
  for (const point of points) {
    const value = point.exposure * Math.exp(fit.a + fit.b * (point.t - fit.center))
    total += value; weighted += value * (point.t - fit.center)
  }
  const x = total ? weighted / total : 0
  const logVariance = fit.varA + x * x * fit.varB + 2 * x * fit.cov
  return { total, variance: total * total * logVariance + fit.dispersion * total }
}

/** Teste de Mann-Kendall com correção para empates. */
export function mannKendall(values: number[]): MannKendall | null {
  const n = values.length
  if (n < 8) return null
  let s = 0
  for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) s += Math.sign(values[j] - values[i])
  const ties = new Map<number, number>()
  values.forEach(value => ties.set(value, (ties.get(value) || 0) + 1))
  const variance = (n * (n - 1) * (2 * n + 5) - sum([...ties.values()].map(t => t * (t - 1) * (2 * t + 5)))) / 18
  const z = variance > 0 ? (s > 0 ? (s - 1) : s < 0 ? (s + 1) : 0) / Math.sqrt(variance) : 0
  const p = twoSided(z)
  return { s, z: round(z, 2), p: round(p, 4), direction: p < 0.05 ? (z < 0 ? 'queda' : 'alta') : 'sem tendência' }
}

/** Inclinação robusta de Theil-Sen (mediana das inclinações entre pares). */
export function theilSen(values: number[]): number {
  const slopes: number[] = []
  for (let i = 0; i < values.length - 1; i++) for (let j = i + 1; j < values.length; j++) slopes.push((values[j] - values[i]) / (j - i))
  return slopes.length ? median(slopes) : 0
}

/** Mínimos quadrados: inclinação por ano e R². */
export function linearTrend(values: number[]): { slope: number; r2: number } {
  const n = values.length
  if (n < 2) return { slope: 0, r2: 0 }
  const xm = (n - 1) / 2, ym = mean(values)
  const sxy = sum(values.map((value, index) => (index - xm) * (value - ym))), sxx = sum(values.map((_, index) => (index - xm) ** 2))
  const syy = sum(values.map(value => (value - ym) ** 2))
  return { slope: sxx ? sxy / sxx : 0, r2: sxx && syy ? sxy * sxy / (sxx * syy) : 0 }
}

/**
 * Suavização exponencial de Holt com tendência amortecida, um passo à frente.
 * A tendência inicial é a de mínimos quadrados, para um ano atípico não dominar a previsão.
 */
export function holt(values: number[], alpha = 0.5, beta = 0.2, damping = 0.8): number {
  if (!values.length) return 0
  if (values.length === 1) return values[0]
  let level = values[0], trend = linearTrend(values).slope
  for (const value of values.slice(1)) {
    const previous = level
    level = alpha * value + (1 - alpha) * (level + damping * trend)
    trend = beta * (level - previous) + (1 - beta) * damping * trend
  }
  return Math.max(0, level + damping * trend)
}

// --------------------------------------------------------------- Projeções

/** Pontos mensais de Poisson entre dois meses (inclusive), com t contado desde jan/2000. */
function monthlyPoints(months: Map<string, number>, from: [number, number], to: [number, number]) {
  const points: { t: number; y: number; exposure: number }[] = []
  for (let year = from[0], month = from[1]; year < to[0] || (year === to[0] && month <= to[1]); month === 12 ? (year++, month = 1) : month++)
    points.push({ t: (year - 2000) * 12 + month - 1, y: months.get(monthKey(year, month)) || 0, exposure: daysInMonth(year, month) })
  return points
}
const yearPoints = (year: number) => Array.from({ length: MONTHS }, (_, index) => ({ t: (year - 2000) * 12 + index, exposure: daysInMonth(year, index + 1) }))

const methodLabels: Record<MethodForecast['id'], string> = {
  poisson: 'Tendência de Poisson (série mensal)',
  holt: 'Suavização de Holt amortecida (série anual)',
  media: 'Média dos três anos mais recentes',
}
/**
 * Projeta o total de `target` com três métodos e os combina pela média ponderada.
 * `annual` são os cinco anos anteriores ao alvo (o último pode ser o fechamento projetado);
 * `fitUntil` é o último mês completo usado na regressão.
 */
function forecastYear(months: Map<string, number>, target: number, annual: number[], fitUntil: [number, number], weights?: Partial<Record<MethodForecast['id'], number>>): { value: number; variance: number; dispersion: number; methods: MethodForecast[] } | null {
  if (annual.length < 3 || sum(annual) === 0) return null
  const fit = poissonTrend(monthlyPoints(months, [target - annual.length, 1], fitUntil))
  const values: [MethodForecast['id'], number][] = [
    ...(fit ? [['poisson', poissonPredict(fit, yearPoints(target)).total] as [MethodForecast['id'], number]] : []),
    ['holt', holt(annual)], ['media', mean(annual.slice(-3))],
  ]
  const methods = values.map(([id, value]) => ({ id, label: methodLabels[id], value: round(value) }))
  const weight = (id: MethodForecast['id']) => weights?.[id] ?? 1
  const totalWeight = sum(methods.map(method => weight(method.id)))
  const value = sum(methods.map(method => method.value * weight(method.id))) / totalWeight
  const spread = sum(methods.map(method => weight(method.id) * (method.value - value) ** 2)) / totalWeight
  const dispersion = fit?.dispersion || 1
  // Incerteza: contagem com sobredispersão, divergência entre métodos e ±1 desvio da tendência.
  const parameter = fit ? value * value * (12 * 12 * fit.varB) : 0
  return { value, variance: dispersion * value + spread + parameter, dispersion, methods }
}

// ------------------------------------------------------------------- Estudo

const bandName = (hour: number) => { const start = hour - hour % 2; return `${String(start).padStart(2, '0')}h–${String(start + 1).padStart(2, '0')}h59` }

function distributions(rows: InsightFact[], pick: (row: InsightFact) => string[], first: number, last: number, total: number): Distribution[] {
  const groups = new Map<string, Distribution>()
  for (const row of rows) {
    const year = Number(row.date.slice(0, 4))
    if (year < first || year > last) continue
    for (const name of pick(row)) {
      if (!name) continue
      const item = groups.get(name) || { name, first: 0, last: 0, window: 0, share: 0 }
      item.window += row.records
      if (year === first) item.first += row.records
      if (year === last) item.last += row.records
      groups.set(name, item)
    }
  }
  return [...groups.values()].map(item => ({ ...item, share: total ? round(item.window / total * 100) : 0 })).sort((a, b) => b.window - a.window || a.name.localeCompare(b.name, 'pt-BR'))
}

const direction = (low: number, high: number): Trend['direction'] => high < 0 ? 'queda' : low > 0 ? 'alta' : 'estável'

/**
 * Monta o estudo. `rows` são todos os fatos; o filtro MVI NEAC (elegível, 10º BPM e
 * município opcional) é aplicado aqui. `reference` é o último dia coberto pela base NEAC.
 */
export function mviForecastStudy(all: InsightFact[], reference: string, city = '', span = 5): MviForecastStudy | null {
  const rows = indicatorRows(all, 'mvi-neac', city).filter(row => row.date <= reference)
  if (!reference || !rows.length) return null
  // Primeiro ano coberto pela base NEAC inteira: zero num município não é falta de dados.
  const firstYear = Number(indicatorRows(all, 'mvi-neac').reduce((first, row) => row.date < first ? row.date : first, reference).slice(0, 4))
  const currentYear = Number(reference.slice(0, 4))
  const yearClosed = reference.slice(5) === '12-31'
  const lastComplete = yearClosed ? currentYear : currentYear - 1
  const years = Array.from({ length: span }, (_, index) => lastComplete - span + 1 + index)
  const { months, byYear } = series(rows)
  const yearTotal = (year: number) => byYear.get(year) || 0
  const sameUntil = (year: number) => countBetween(rows, `${year}-01-01`, sameDay(reference, year))

  const lineFor = (year: number, previous: number | null, base: number): YearLine => {
    const total = yearTotal(year)
    return { year, total, samePeriod: sameUntil(year), change: previous === null ? null : percent(previous, total), index: base ? round(total / base * 100) : null, rate: ratePer100k(total, city) }
  }
  const base = yearTotal(years[0])
  const lines = years.map((year, index) => lineFor(year, index ? yearTotal(years[index - 1]) : (year - 1 >= firstYear ? yearTotal(year - 1) : null), base))
  const currentTotal = yearClosed ? yearTotal(currentYear) : sameUntil(currentYear)
  const current: YearLine = { year: currentYear, total: currentTotal, samePeriod: currentTotal, change: percent(sameUntil(currentYear - 1), currentTotal), index: null, rate: null }
  const annual = years.map(yearTotal)
  const samePeriods = years.map(sameUntil)
  const currentRank = 1 + samePeriods.filter(value => value < currentTotal).length

  // Fechamento do ano corrente: ritmo × sazonalidade média e tendência de Poisson.
  const lastMonth: [number, number] = (() => {
    const [y, m, d] = reference.split('-').map(Number)
    return d === daysInMonth(y, m) ? [y, m] : m === 1 ? [y - 1, 12] : [y, m - 1]
  })()
  const remainingDays = yearClosed ? 0 : daysInYear(currentYear) - (dayDiff(`${currentYear}-01-01`, reference) + 1)
  const closingMethods: { label: string; value: number }[] = []
  let closingVariance = 0
  if (remainingDays > 0) {
    const restOf = (year: number) => yearTotal(year) - sameUntil(year)
    const meanSame = mean(samePeriods), meanRest = mean(years.map(restOf))
    const ratio = meanSame ? currentTotal / meanSame : 1
    closingMethods.push({ label: 'Ritmo do ano × sazonalidade média de 5 anos', value: round(currentTotal + meanRest * ratio) })
    const fit = poissonTrend(monthlyPoints(months, [years[0], 1], lastMonth))
    if (fit) {
      const cut = new Date(reference + 'T12:00:00Z')
      const rest: { t: number; exposure: number }[] = []
      for (let month = cut.getUTCMonth() + 1; month <= 12; month++) {
        const days = month === cut.getUTCMonth() + 1 ? daysInMonth(currentYear, month) - cut.getUTCDate() : daysInMonth(currentYear, month)
        if (days > 0) rest.push({ t: (currentYear - 2000) * 12 + month - 1, exposure: days })
      }
      const predicted = poissonPredict(fit, rest)
      closingMethods.push({ label: 'Tendência de Poisson para os dias restantes', value: round(currentTotal + predicted.total) })
      closingVariance = predicted.variance
    }
  }
  const closingValue = closingMethods.length ? mean(closingMethods.map(item => item.value)) : currentTotal
  const closingMargin = 1.96 * Math.sqrt(closingVariance + Math.max(0, closingValue - currentTotal))
  const closing = { value: round(closingValue), low: round(Math.max(currentTotal, closingValue - closingMargin)), high: round(closingValue + closingMargin), methods: closingMethods }

  // Próximo ano: cinco anos anteriores, com o corrente pelo fechamento projetado.
  const nextYear = currentYear + 1
  const nextAnnual = yearClosed ? annual : [...annual.slice(1), closing.value]
  // Validação retroativa: prevê cada um dos últimos anos completos só com o passado.
  const backtests: Backtest[] = []
  for (let target = lastComplete - span + 1; target <= lastComplete; target++) {
    if (target - span < firstYear) continue
    const history = Array.from({ length: span }, (_, index) => yearTotal(target - span + index))
    const result = forecastYear(months, target, history, [target - 1, 12])
    if (result) backtests.push({ year: target, actual: yearTotal(target), predicted: round(result.value), error: round(Math.abs(result.value - yearTotal(target)) / Math.max(1, yearTotal(target)) * 100), methods: result.methods })
  }
  const scores: MethodScore[] = (['poisson', 'holt', 'media'] as const).map(id => {
    const errors = backtests.flatMap(item => item.methods.filter(method => method.id === id).map(method => Math.abs(method.value - item.actual) / Math.max(1, item.actual) * 100))
    return { id, label: methodLabels[id], error: errors.length ? round(mean(errors)) : NaN, weight: 0 }
  }).filter(item => Number.isFinite(item.error))
  const inverse = scores.map(item => 1 / Math.max(item.error, 5))
  scores.forEach((item, index) => { item.weight = round(inverse[index] / sum(inverse) * 100) })
  const weights = backtests.length ? Object.fromEntries(scores.map((item, index) => [item.id, inverse[index]])) : undefined
  const nextRaw = forecastYear(months, nextYear, nextAnnual, lastMonth, weights)
  const seasonTotals = Array.from({ length: MONTHS }, (_, index) => sum(years.map(year => months.get(monthKey(year, index + 1)) || 0)))
  const smoothing = sum(seasonTotals) / MONTHS * 0.5
  const shares = seasonTotals.map(value => (value + smoothing) / (sum(seasonTotals) + MONTHS * smoothing))
  const next: Forecast | null = nextRaw && {
    year: nextYear, value: round(nextRaw.value), low: round(Math.max(0, nextRaw.value - 1.96 * Math.sqrt(nextRaw.variance))), high: round(nextRaw.value + 1.96 * Math.sqrt(nextRaw.variance)),
    methods: nextRaw.methods, monthly: shares.map((share, index) => ({ month: index + 1, value: round(nextRaw.value * share) })),
  }

  // Tendência mensal dos cinco anos completos e do ano corrente até o último mês fechado.
  const monthly = monthlyPoints(months, [years[0], 1], lastMonth)
  const fit = poissonTrend(monthly)
  let trend: Trend | null = null
  if (fit) {
    const se = Math.sqrt(fit.varB), change = (Math.exp(12 * fit.b) - 1) * 100
    const low = (Math.exp(12 * (fit.b - 1.96 * se)) - 1) * 100, high = (Math.exp(12 * (fit.b + 1.96 * se)) - 1) * 100
    const p = twoSided(fit.b / se)
    trend = { annualChange: round(change), low: round(low), high: round(high), p: round(p, 4), dispersion: round(fit.dispersion, 2), significant: p < 0.05, direction: direction(low, high) }
  }
  const kendall = mannKendall(monthly.map(point => point.y))

  // Quinquênio atual × anterior.
  const previousYears: [number, number] = [years[0] - span, years[0] - 1]
  const previousQuinquennium = sum(Array.from({ length: span }, (_, index) => yearTotal(previousYears[0] + index)))
  const hasPrevious = previousYears[0] >= firstYear

  // Perfil dos cinco anos.
  const windowRows = rows.filter(row => { const year = Number(row.date.slice(0, 4)); return year >= years[0] && year <= years[span - 1] })
  const windowTotal = sum(annual)
  const weekdayTotals = Array(7).fill(0) as number[], bandTotals = new Map<string, number>()
  let validHours = 0
  for (const row of windowRows) {
    weekdayTotals[weekdayOf(row.date)] += row.records
    if (row.hour !== null && row.hour >= 0 && row.hour <= 23) { validHours += row.records; bandTotals.set(bandName(row.hour), (bandTotals.get(bandName(row.hour)) || 0) + row.records) }
  }
  const monthlyMean = windowTotal / MONTHS
  const seasonality = seasonTotals.map((value, index) => ({ month: index + 1, mean: round(value / span, 2), index: monthlyMean ? round(value / monthlyMean, 2) : 0 }))

  // Municípios.
  const cityNames = [...new Set(rows.map(row => row.city))]
  const cities: CityLine[] = cityNames.map(name => {
    const cityRows = rows.filter(row => row.city === name)
    const cityYears = years.map(year => countBetween(cityRows, `${year}-01-01`, `${year}-12-31`))
    const ytd = countBetween(cityRows, `${currentYear}-01-01`, reference)
    const ytdPrevious = countBetween(cityRows, `${currentYear - 1}-01-01`, sameDay(reference, currentYear - 1))
    const cityFit = poissonTrend(cityYears.map((y, index) => ({ t: index, y, exposure: 1 })))
    const cityTrend = cityFit ? (Math.exp(cityFit.b) - 1) * 100 : null
    const sameAvg = mean(years.map(year => countBetween(cityRows, `${year}-01-01`, sameDay(reference, year))))
    const cityClosing = yearClosed ? ytd : sameAvg ? ytd * mean(cityYears) / sameAvg : ytd + mean(cityYears) * remainingDays / daysInYear(currentYear)
    const nextValue = mean([holt([...cityYears.slice(1), cityClosing]), mean([...cityYears.slice(-2), cityClosing])])
    const se = cityFit ? Math.sqrt(cityFit.varB) : 0
    const cityDirection = cityFit && se ? direction(Math.exp(cityFit.b - 1.96 * se) - 1, Math.exp(cityFit.b + 1.96 * se) - 1) : 'estável'
    return { city: name, rate: ratePer100k(mean(cityYears), name), years: cityYears, ytd, ytdPrevious, fiveYearChange: percent(cityYears[0], cityYears[span - 1]), trend: cityTrend === null ? null : round(cityTrend), closing: round(cityClosing), next: round(nextValue), direction: cityDirection }
  }).filter(item => sum(item.years) + item.ytd > 0).sort((a, b) => sum(b.years) - sum(a.years) || a.city.localeCompare(b.city, 'pt-BR'))

  const study: MviForecastStudy = {
    reference, city, currentYear, years, total: windowTotal, lines, current, currentRank,
    rate: { mean: ratePer100k(mean(annual), city), closing: ratePer100k(closing.value, city), next: nextRaw ? ratePer100k(nextRaw.value, city) : null, national: nationalReference },
    fiveYearChange: percent(annual[0], annual[span - 1]),
    cagr: annual[0] > 0 && annual[span - 1] > 0 ? round((Math.pow(annual[span - 1] / annual[0], 1 / (span - 1)) - 1) * 100) : null,
    mean: round(mean(annual)), deviation: round(Math.sqrt(sum(annual.map(value => (value - mean(annual)) ** 2)) / Math.max(1, span - 1))),
    quinquennium: { current: windowTotal, previous: previousQuinquennium, change: hasPrevious ? percent(previousQuinquennium, windowTotal) : null, previousYears },
    ols: (() => { const result = linearTrend(annual); return { slope: round(result.slope), r2: round(result.r2, 2) } })(),
    theilSen: round(theilSen(annual)), trend, mannKendall: kendall, seasonality,
    weekdays: weekdayNames.map((name, index) => ({ name, total: weekdayTotals[index] })),
    bands: [...bandTotals.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => a.name.localeCompare(b.name)),
    hourCoverage: { valid: validHours, total: windowTotal },
    categories: distributions(rows, row => [row.category || 'Não informada'], years[0], years[span - 1], windowTotal),
    tags: distributions(rows, row => row.tags, years[0], years[span - 1], windowTotal),
    cities, closing, next, backtests, scores,
    backtestError: backtests.length ? round(mean(backtests.map(item => item.error))) : null,
    findings: [],
  }
  study.findings = findings(study)
  return study
}

// ---------------------------------------------------------------- Leitura

export const signed = (value: number | null, digits = 1) => value === null ? 'sem base' : `${value > 0 ? '+' : ''}${fmt(value, digits)}%`
const movement = (value: number | null) => value === null ? 'sem base de comparação' : value < 0 ? `redução de ${fmt(Math.abs(value), 1)}%` : value > 0 ? `aumento de ${fmt(value, 1)}%` : 'estabilidade'
export const dayLabel = (day: string) => day.split('-').reverse().join('/')
export const monthLabel = (month: number) => monthNames[month - 1]

export function findings(study: MviForecastStudy): string[] {
  const { years, lines, current } = study
  const first = years[0], last = years[years.length - 1]
  const out: string[] = []
  const max = lines.reduce((top, line) => line.total > top.total ? line : top, lines[0]), min = lines.reduce((low, line) => line.total < low.total ? line : low, lines[0])
  out.push(`Entre ${first} e ${last}, as vítimas de MVI (NEAC) passaram de ${lines[0].total} para ${lines[lines.length - 1].total}: ${movement(study.fiveYearChange)}${study.cagr !== null ? ` (média de ${signed(study.cagr)} ao ano)` : ''}. Maior total em ${max.year} (${max.total}); menor em ${min.year} (${min.total}).`)
  if (study.quinquennium.change !== null)
    out.push(`O quinquênio ${first}–${last} somou ${study.quinquennium.current} vítimas, contra ${study.quinquennium.previous} em ${study.quinquennium.previousYears[0]}–${study.quinquennium.previousYears[1]}: ${movement(study.quinquennium.change)}.`)
  if (current.year > last) {
    const previous = lines[lines.length - 1].samePeriod
    out.push(`Em ${current.year}, até ${dayLabel(study.reference)}, foram ${current.total} vítimas, ${movement(current.change)} sobre o mesmo período de ${current.year - 1} (${previous}). ${study.currentRank === 1 ? 'É o menor valor' : `É o ${study.currentRank}º menor valor`} para o mesmo período entre ${first} e ${current.year}.`)
    out.push(`Projeção de fechamento de ${current.year}: ${fmt(study.closing.value, 0)} vítimas (faixa provável ${fmt(study.closing.low, 0)}–${fmt(study.closing.high, 0)}), ${movement(percent(lines[lines.length - 1].total, study.closing.value))} sobre ${last} e ${movement(percent(study.mean, study.closing.value))} sobre a média de ${first}–${last} (${fmt(study.mean, 1)}).`)
  }
  if (study.trend) {
    const t = study.trend
    out.push(t.significant
      ? `A tendência mensal (regressão de Poisson) indica ${t.direction === 'queda' ? 'queda' : 'alta'} de ${fmt(Math.abs(t.annualChange), 1)}% ao ano (IC 95%: ${signed(t.low)} a ${signed(t.high)}; p = ${fmt(t.p, 3)}), estatisticamente significativa.`
      : `A tendência mensal (regressão de Poisson) aponta ${signed(t.annualChange)} ao ano, mas sem significância estatística (IC 95%: ${signed(t.low)} a ${signed(t.high)}; p = ${fmt(t.p, 3)}): a variação pode ser oscilação natural.`)
  }
  if (study.mannKendall) out.push(`O teste de Mann-Kendall sobre a série mensal ${study.mannKendall.direction === 'sem tendência' ? 'não confirma tendência monotônica' : `confirma tendência de ${study.mannKendall.direction}`} (Z = ${fmt(study.mannKendall.z, 2)}; p = ${fmt(study.mannKendall.p, 3)}).`)
  if (study.next) {
    const reference = current.year > last ? study.closing.value : lines[lines.length - 1].total
    out.push(`Projeção para ${study.next.year}: ${fmt(study.next.value, 0)} vítimas (faixa provável ${fmt(study.next.low, 0)}–${fmt(study.next.high, 0)}), ${movement(percent(reference, study.next.value))} em relação a ${study.next.year - 1} e ${movement(percent(study.mean, study.next.value))} sobre a média de ${first}–${last}.${study.backtestError !== null ? ` Na validação retroativa (${study.backtests.length} anos previstos só com dados anteriores), a combinação errou em média ${fmt(study.backtestError, 1)}%.` : ''}`)
    if (study.next.value > reference && reference < study.mean)
      out.push(`${study.next.year - 1} ficou abaixo do padrão dos cinco anos. Os métodos tendem a supor retorno parcial à média: manter o resultado exige sustentar as ações que levaram à redução.`)
  }
  if (study.rate.mean !== null)
    out.push(`Taxa média de ${first}–${last}: ${fmt(study.rate.mean, 1)} vítimas por 100 mil habitantes ao ano${study.rate.closing !== null && current.year > last ? `; ${current.year} deve fechar em ${fmt(study.rate.closing, 1)}` : ''}. Referência: ${study.rate.national.label}, ${fmt(study.rate.national.rate, 1)}.`)
  const peaks = [...study.seasonality].sort((a, b) => b.index - a.index).filter(item => item.index >= 1.15).slice(0, 3)
  if (peaks.length) out.push(`Sazonalidade: ${peaks.map(item => `${monthLabel(item.month)} (${fmt(item.index, 2)}× a média)`).join(', ')} concentram mais vítimas no período.`)
  const weekday = [...study.weekdays].sort((a, b) => b.total - a.total)[0]
  const band = [...study.bands].sort((a, b) => b.total - a.total)[0]
  if (weekday?.total) out.push(`Dia da semana com mais vítimas: ${weekday.name.toLowerCase()} (${weekday.total}; ${fmt(weekday.total / Math.max(1, study.total) * 100, 1)}%).${band ? ` Faixa horária mais frequente: ${band.name} (${band.total} de ${study.hourCoverage.valid} com hora informada).` : ''}`)
  const down = study.cities.filter(item => item.fiveYearChange !== null && item.fiveYearChange < 0 && item.years[0] >= 3).sort((a, b) => (a.fiveYearChange! - b.fiveYearChange!))
  const up = study.cities.filter(item => (item.fiveYearChange === null || item.fiveYearChange > 0) && item.years[item.years.length - 1] >= 3).sort((a, b) => (b.years[b.years.length - 1] - b.years[0]) - (a.years[a.years.length - 1] - a.years[0]))
  if (!study.city && down.length) out.push(`Reduções entre ${first} e ${last}: ${down.slice(0, 3).map(item => `${item.city} (${item.years[0]}→${item.years[item.years.length - 1]})`).join(', ')}.`)
  if (!study.city && up.length) out.push(`Aumentos entre ${first} e ${last}: ${up.slice(0, 3).map(item => `${item.city} (${item.years[0]}→${item.years[item.years.length - 1]})`).join(', ')}.`)
  const motives = study.tags.filter(item => item.name.startsWith('Motivação: ') && item.name !== 'Motivação: Não identificada')
  if (motives.length) out.push(`Motivação provável identificada: ${motives.slice(0, 3).map(item => `${item.name.slice(11).toLowerCase()} (${item.window})`).join(', ')}; sem motivação identificada: ${study.tags.find(item => item.name === 'Motivação: Não identificada')?.window ?? 0} de ${study.total}.`)
  const background = study.tags.filter(item => item.name.startsWith('Antecedente: ') && item.name !== 'Antecedente: nada constatado')
  if (background.length) out.push(`Antecedente das vítimas (NEAC): ${background.slice(0, 3).map(item => `${item.name.slice(13)} (${fmt(item.share, 1)}%)`).join(', ')}.`)
  const firearm = study.tags.find(item => item.name === 'Arma de fogo')
  if (firearm) out.push(`Arma de fogo aparece em ${fmt(firearm.share, 1)}% das vítimas do período (${firearm.first} em ${first}; ${firearm.last} em ${last}), conforme o meio informado no NEAC ou no relato.`)
  return out
}
