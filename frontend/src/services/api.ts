import type { LegacySummaryFields } from './legacy-summary'
import { demoFetch } from './static-demo'
import { cloudFetch, isCloud } from './cloud'
import { getSessionToken } from './auth'
import { localApiBase } from './local-api'

export async function getInsightsDataset(): Promise<import('./insights-model').InsightsDataset> {
  return json(await apiFetch(`${baseUrl}/insights/dataset`))
}
export async function saveGoal(indicator: string, year: number, city: string, changePercent: number | null): Promise<{ items: import('./insights-model').Goal[] }> {
  return json(await apiFetch(`${baseUrl}/insights/goals`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ indicator, year, city, change_percent: changePercent }) }))
}
export type SeizedFollowup = { status: string; note: string; updated_by: string; updated_at: string }
export async function getSeizedFollowups(): Promise<{ items: Record<string, SeizedFollowup>; localOnly?: boolean }> {
  return json(await apiFetch(`${baseUrl}/seized/followups`))
}
export async function saveSeizedFollowup(itemId: string, status: string, note: string): Promise<{ items: Record<string, SeizedFollowup> }> {
  return json(await apiFetch(`${baseUrl}/seized/followups/${encodeURIComponent(itemId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, note }) }))
}
export async function getComparisonDataset(): Promise<import('./comparison-model').ComparisonDataset> {
  return json(await apiFetch(`${baseUrl}/comparisons/dataset`))
}

export type Source = 'mvi_cad' | 'mvi_neac' | 'ocorrencias' | 'armas' | 'drogas' | 'guarnicoes'
export type Summary = LegacySummaryFields & { mvi_cad: number; mvi_neac: number; cvp: number; tentativas: number; tco: number; mandados: number; veiculos?: number; veiculos_recuperados?: number; visitas: number; sossego: number; domestica: number; by_source: Record<Source, number>; monthly: Record<string, Partial<Record<Source, number>>>; categories: Partial<Record<Source, Record<string, number>>>; quarantined_rows: number; last_imported_at?: Partial<Record<Source, string | null>>; period_end?: string | null }
export type Batch = { id: string; source: Source; filename: string; imported_at: string; row_count: number; inserted: number; updated: number; unchanged: number; quarantined: number; differences: number; status: string }
export type BatchPage = AuditPage<Batch>
export type RestorePoint = { id: string; source: Source; created_at: string; label: string; kind: 'batch' | 'safety' }
export type RestoreResult = { source: Source; restored_records: number; safety_point: string }
export type AuditPage<T> = { items: T[]; total: number; page: number; size: number }
export type BatchAudit = {
  divergences: AuditPage<{ source: Source; natural_key: string; reason: string }>
  quarantine: AuditPage<{ row_number: number; reason: string; fields: Record<string, string> }>
}
export type ImportResult = Pick<Batch, 'id' | 'row_count' | 'inserted' | 'updated' | 'unchanged' | 'quarantined' | 'differences' | 'status'> & { repeated: boolean }
export type ImportValidation = { filename: string; source: Source; sha256: string; row_count: number; accepted: number; eligible: number; ineligible: number; quarantined: number; reasons: { reason: string; count: number }[] }
export type CadStatus = { phase: string; message: string; progress: number; session_active: boolean; token_valid_until?: string | null; login_required?: boolean; auto_day?: string; result: null | { kind?: 'iml' | 'menu' | 'seized'; row_count: number; inserted: number; updated: number; quarantined: number; repeated: boolean; checked?: number; deaths?: number; errors?: number; total?: number } }
export type RecordItem = { natural_key: string; event_date: string; municipality: string; occurrence: string; victim: string; nature: string; category: string; eligible: boolean; reason: string; version: number; solution: string; instrument: string; action_evidence: string; indicators: string[]; arm_quantity?: number; arm_situation?: string; arm_caliber?: string; arm_seized?: boolean; arm_restricted?: boolean; drug_quantity?: number; drug_unit?: string; drug_weight_grams?: number; drug_location?: string; drug_procedure?: string; team_score?: number; team_role?: string; team_group?: 'roster' | 'extra' | 'unlisted'; team_officers?: { name: string; registration: string; role: string }[] }
export type RecordPage = { total: number; page: number; size: number; items: RecordItem[] }
export type ConsolidatedRecord = Pick<RecordItem, 'natural_key' | 'event_date' | 'municipality' | 'occurrence' | 'victim' | 'nature' | 'category' | 'eligible' | 'reason' | 'version'> & { source: Source }
export type ConsolidatedPage = { total: number; page: number; size: number; items: ConsolidatedRecord[] }
export type MunicipalityOverview = { municipality: string; total: number; ocorrencias: number; mvi_cad: number; mvi_neac: number; armas: number; drogas: number; guarnicoes: number }
export type TcoAnalysis = { total: number; monthly: { period: string; total: number }[]; municipalities: { name: string; total: number }[]; natures: { name: string; total: number }[] }
export type OperationalKind = 'Mandados' | 'Visitas' | 'Sossego' | 'Veiculos'
export type WarrantOutcome = { status: string; label: string; total: number }
export type OperationalAnalysis = TcoAnalysis & {
  instruments?: { name: string; total: number }[]
  outcomes?: WarrantOutcome[]; kinds?: { name: string; total: number; attempts: number }[]
  attempts?: number; success_rate?: number | null
  vehicles?: { recovered: number; seized: number; total: number }
  seizure_reasons?: { name: string; total: number }[]; vehicle_types?: { name: string; total: number }[]
  vehicle_monthly?: { period: string; recovered: number; seized: number }[]
}
export type DomesticAnalysis = TcoAnalysis & { reviews: { pending: number; excluded: number; outside: number } }
export type ArmsAnalysis = { total: number; seized: number; restricted: number; records: number; available_types: string[]; available_situations: string[]; monthly: { period: string; total: number }[]; municipalities: { name: string; total: number }[]; types: { name: string; total: number }[]; calibers: { name: string; total: number }[]; situations: { name: string; total: number }[] }
export type ArmsFilters = { month?: number; startDate?: string; endDate?: string; armType?: string; situation?: string }
export type DrugsAnalysis = { total: number; total_weight_grams: number; weighted_records: number; available_types: string[]; available_procedures: string[]; linked_occurrences: boolean; procedures: { name: string; total: number }[]; monthly: { period: string; total: number }[]; municipalities: { name: string; total: number }[]; types: { name: string; total: number }[]; locations: { name: string; total: number }[]; weights_by_type: { name: string; grams: number }[] }
export type DrugsFilters = { month?: number; startDate?: string; endDate?: string; drugType?: string; procedures?: string[] }
export type TeamsAnalysis = { roster_occurrences: number; weighted_points: number; teams: number; officers: number; extra_occurrences: number; unlisted_occurrences: number; available_teams: string[]; available_natures: string[]; available_officers: string[]; ranking: { name: string; occurrences: number; points: number }[]; officer_ranking: { name: string; registration: string; occurrences: number; points: number }[]; natures: { name: string; total: number }[] }
export type TeamsFilters = { month?: number; startDate?: string; endDate?: string; teamName?: string; officerRegistration?: string; natureFilter?: string }
export type MviSource = 'mvi_cad' | 'mvi_neac'
export type MviAnalysis = { source: MviSource; total: number; yearly: { year: number; total: number }[]; monthly: { period: string; total: number }[]; weekdays: { name: string; total: number }[]; municipalities: { name: string; total: number }[]; classifications: { name: string; total: number }[]; instruments: { name: string; total: number }[]; time_coverage: { valid: number; total: number }; time_bands: { name: string; total: number }[]; city_time_bands: { municipality: string; total: number; valid: number; top_band: string | null; top_band_total: number; top_category: string | null }[] }
export type MviComparison = { cad_total: number; neac_total: number; candidate_pairs: number; cad_only: number; neac_only: number; ambiguous: number; examples: { cad: { natural_key: string; occurrence: string; victim: string; date: string; municipality: string; category: string }; neac: { natural_key: string; occurrence: string; victim: string; date: string; municipality: string; category: string }; same_date: boolean; same_municipality: boolean }[] }
export type MviRecordDetail = { source: MviSource; natural_key: string; occurrence: string; victim: string; event_date: string; municipality: string; category: string; eligible: boolean; reason: string; version: number; batch_id: string; is_current: boolean; fields: Record<string, string> }
export type MviRecordVersion = { version: number; is_current: boolean; valid_from: string; valid_to: string | null; batch_id: string; eligible: boolean; category: string }
export type MviCadReviewCase = { natural_key: string; row_hash: string; occurrence: string; victim: string; event_date: string; municipality: string; nature: string; category: string; eligible: boolean; reason: string; decision: string | null; reviewer: string | null; reviewed_at: string | null; attempted: boolean; death_signal: boolean; evidence_note: string | null; death_date: string | null; neac_candidates: { occurrence: string; event_date: string; municipality: string; category: string; same_occurrence: boolean }[]; narratives: string[] }
export type MapLocationReviewCase = { source: 'mvi_cad' | 'mvi_neac' | 'ocorrencias'; natural_key: string; row_hash: string; occurrence: string; event_date: string; municipality: string; nature: string; street: string; latitude: number | null; longitude: number | null; reviewer: string | null; reviewed_at: string | null }
export async function getMapLocationReviews(page = 1, status = 'pending'): Promise<AuditPage<MapLocationReviewCase>> {
  return json(await apiFetch(`${baseUrl}/map/location-reviews?page=${page}&status=${status}`))
}
export async function saveMapLocationReview(item: MapLocationReviewCase, latitude: number | null, longitude: number | null): Promise<void> {
  await json(await apiFetch(`${baseUrl}/map/location-reviews/${item.source}/${encodeURIComponent(item.natural_key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ row_hash: item.row_hash, latitude, longitude }),
  }))
}
export async function getMviCadReviewCases(page = 1, status = 'pending', focus = 'all'): Promise<AuditPage<MviCadReviewCase>> {
  return json(await apiFetch(`${baseUrl}/mvi/cad/reviews?page=${page}&status=${status}&focus=${focus}`))
}
export async function reviewMviCad(naturalKey: string, rowHash: string, decision: 'confirmed' | 'rejected' | 'pending', category?: string, evidenceNote?: string, deathDate?: string): Promise<void> {
  await json(await apiFetch(`${baseUrl}/mvi/cad/reviews/${encodeURIComponent(naturalKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ row_hash: rowHash, decision, category, evidence_note: evidenceNote, death_date: deathDate }),
  }))
}
export type AiInstrument = 'Arma de fogo' | 'Arma branca' | 'Outros meios' | 'Não identificado'
export type AiJob = { state: 'idle' | 'running' | 'done' | 'cancelled' | 'error'; message: string; model: string | null; processed: number; total: number; agreements: number; disagreements: number; failures: number; started_at: string | null; finished_at: string | null }
export type AiStatus = { available: boolean; message: string; host: string; version: string; models: { name: string; size: number; parameters: string; thinking: boolean }[]; model: string | null; job: AiJob; summary: { classified: number; agreements: number; pending: number; reviewed: number } }
export type AiNarrativeCase = { source: MviSource | 'ocorrencias'; natural_key: string; row_hash: string; occurrence: string; event_date: string; municipality: string; category: string; rule_instrument: AiInstrument; ai_instrument: AiInstrument; confidence: number; evidence: string; evidence_found: boolean; model: string; decision: AiInstrument | null; reviewer: string | null; reviewed_at: string | null; narratives: string[] }
export async function getAiStatus(): Promise<AiStatus> {
  return json(await apiFetch(`${baseUrl}/ai/status`))
}
export async function saveAiModel(model: string): Promise<{ model: string }> {
  return json(await apiFetch(`${baseUrl}/ai/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) }))
}
export async function startAiClassification(limit?: number): Promise<AiJob> {
  return json(await apiFetch(`${baseUrl}/ai/narratives/classify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: limit || null }) }))
}
export async function cancelAiClassification(): Promise<AiJob> {
  return json(await apiFetch(`${baseUrl}/ai/narratives/cancel`, { method: 'POST' }))
}
export async function getAiNarrativeReviews(page = 1, status = 'pending'): Promise<AuditPage<AiNarrativeCase>> {
  return json(await apiFetch(`${baseUrl}/ai/narratives/reviews?page=${page}&status=${status}`))
}
export type AiInstrumentRef = { source: MviSource | 'ocorrencias'; natural_key: string; row_hash: string }
export async function reviewAiInstrument(ref: AiInstrumentRef, instrument: AiInstrument | null): Promise<void> {
  await json(await apiFetch(`${baseUrl}/ai/narratives/reviews/${ref.source}/${encodeURIComponent(ref.natural_key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ row_hash: ref.row_hash, instrument }),
  }))
}
export async function reviewAiNarrative(item: AiNarrativeCase, instrument: AiInstrument | null): Promise<void> {
  return reviewAiInstrument(item, instrument)
}
export type AiUnidentifiedCase = { source: MviSource | 'ocorrencias'; natural_key: string; row_hash: string; occurrence: string; event_date: string; municipality: string; category: string; ai_instrument: AiInstrument | null; ai_read: boolean; model: string | null; narratives: string[] }
export async function getAiUnidentifiedCases(page = 1, source = 'all'): Promise<AuditPage<AiUnidentifiedCase>> {
  return json(await apiFetch(`${baseUrl}/ai/narratives/unidentified?page=${page}&source=${source}`))
}
export async function getAssistantStatus(): Promise<{ available: boolean; model: string | null }> {
  return json(await apiFetch(`${baseUrl}/assistant/status`))
}
export async function interpretQuestion(question: string, reference: string, indicators: Record<string, string>, cities: string[],
  previous: import('./insights-model').AiInterpretation | null): Promise<import('./insights-model').AiInterpretation> {
  return json(await apiFetch(`${baseUrl}/assistant/interpret`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, reference, indicators, cities, previous }) }))
}
export async function rewriteAnswer(question: string, answer: string): Promise<{ text: string; rewritten: boolean; note: string }> {
  return json(await apiFetch(`${baseUrl}/assistant/rewrite`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, answer }) }))
}
const baseUrl = localApiBase()
export async function getReportDataset(): Promise<import('./report-model').ReportDataset> {
  return json(await apiFetch(`${baseUrl}/reports/dataset`))
}
// Páginas à parte (como a demonstração do eSAJ) respondem às chamadas da API com os próprios dados.
let apiOverride: typeof fetch | undefined
export function setApiOverride(handler: typeof fetch | undefined): void {
  apiOverride = handler
}
const apiFetch: typeof fetch = (input, init) => {
  if (apiOverride) return apiOverride(input, init)
  if (isCloud) return cloudFetch(String(input), init)
  if (import.meta.env.VITE_STATIC_DEMO === '1') return demoFetch(String(input), init)
  const token = getSessionToken()
  if (!token) return fetch(input, init)
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${token}`)
  return fetch(input, { ...init, headers }).then(response => {
    if (response.status === 401) window.dispatchEvent(new Event('gtb-session-expired'))
    return response
  })
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string }
    throw new Error(body.detail || `Falha HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

export async function getCadStatus(): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/status`))
}

export type CadSource = 'ocorrencias' | 'drogas' | 'armas' | 'mvi_cad'
export async function startCadImport(cpf: string, password: string, startDate: string, endDate: string,
  sources: CadSource[]): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf, password, start_date: startDate, end_date: endDate, sources }) }))
}

export type ImlEntry = { cod_obito?: string; tipo_morte?: string; tipo_entrada?: string; nome?: string; cpf?: string; rg?: string; mae?: string; pai?: string;
  data_entrada?: string; hora_entrada?: string; data_obito?: string; hora_obito?: string; idade?: number | ''; bo_pm?: string; bo_pc?: string;
  exact_name?: boolean; age_match?: boolean | null; days_after?: number | null; death?: boolean; notes?: string[] }
export type ImlVerdict = 'tentativa_evoluiu' | 'mvi_fora_neac' | 'mvi_sem_iml' | 'mvi_nao_confirmado' | 'ambiguo' | 'confirmado_manual' | 'confirmado' | 'confirmado_neac' | 'tentativa_sem_obito' | 'pendente'
export type NeacMatch = { natural_key: string; occurrence: string; victim: string; event_date: string; municipality: string; category: string; age: number | null; exact_name?: boolean; same_city?: boolean; fuzzy_name?: boolean; days_after?: number }
/** `revisao`: decisão que altera o MVI (tentativas e relatos); `corroboracao`: conferência de um MVI já contado. */
export type ImlManualReview = { decision: 'confirmed' | 'rejected'; category: string | null; note: string; death_date: string | null; reviewer: string; reviewed_at: string; origin: 'revisao' | 'corroboracao' }
export type ImlCaseDetail = { natural_key: string; row_hash: string; reason: string; narratives: { source: string; text: string; death_signal: boolean }[]
  people: { name: string; role: string; age: number | null; death: string }[]; highlights: { label: string; value: string }[]; fields: { label: string; value: string }[] }
export async function getImlCase(naturalKey: string): Promise<ImlCaseDetail> {
  return json(await apiFetch(`${baseUrl}/cad/iml/case?natural_key=${encodeURIComponent(naturalKey)}`))
}
export type ImlCheckItem = { natural_key: string; row_hash: string; occurrence: string; victim: string; event_date: string; municipality: string; nature: string; category: string;
  kind: 'mvi' | 'tentativa'; age: number | null; verdict: ImlVerdict; verdict_label: string; review: string | null; manual?: ImlManualReview | null; neac: NeacMatch | null
  iml: null | { checked_at: string; checked_by: string; status: string; confidence: string; summary: string; match: ImlEntry | null; entries: ImlEntry[]; count: number | null; truncated: boolean } }
export type ImlCheckReport = { items: ImlCheckItem[]; neac_only: NeacMatch[]; totals: Record<ImlVerdict, number>; checked: number; total: number; verdict_labels: Record<ImlVerdict, string> }
export async function getImlCheck(startDate: string, endDate: string): Promise<ImlCheckReport> {
  return json(await apiFetch(`${baseUrl}/cad/iml/results?start_date=${startDate}&end_date=${endDate}`))
}
export async function startImlCheck(cpf: string, password: string, startDate: string, endDate: string, onlyPending: boolean): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/iml/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf, password, start_date: startDate, end_date: endDate, only_pending: onlyPending }) }))
}

export async function submitCadToken(token: string): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }) }))
}

export async function disconnectCad(): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/disconnect`, { method: 'POST' }))
}

export async function cancelCadImport(): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/cancel`, { method: 'POST' }))
}

export type CadLiveChange = { at: string; field: string; before: string; after: string }
export type CadLiveEntry = { occurrence: string; date: string; time: string; nature: string; municipality: string; neighborhood: string; status: string; team: string; first_seen: string; new: boolean
  address?: string; complement?: string; reference?: string; establishment?: string; environment?: string; unit?: string; general_nature?: string
  attendance_nature?: string; dispatch_status?: string; dispatch_role?: string; solution?: string; closed_at?: string; elapsed?: string
  materials?: Record<string, string>; summary?: string; latitude?: number | null; longitude?: number | null; updated_at?: string; history?: CadLiveChange[] }
export type CadLive = { enabled: boolean; interval_minutes: number; business_hours_only: boolean; business_hours: [number, number]; session_active: boolean; running: boolean; in_hours: boolean
  day: string; last_poll: string | null; next_poll: string | null; message: string; error: string; last_new: number; total: number; new_count: number; entries: CadLiveEntry[] }
export async function getCadLive(): Promise<CadLive> {
  return json(await apiFetch(`${baseUrl}/cad/live`))
}
export async function configureCadLive(settings: { enabled: boolean; interval_minutes: number; business_hours_only: boolean; cpf?: string; password?: string }): Promise<CadLive> {
  return json(await apiFetch(`${baseUrl}/cad/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) }))
}
export async function acknowledgeCadLive(): Promise<CadLive> {
  return json(await apiFetch(`${baseUrl}/cad/live/ack`, { method: 'POST' }))
}

export type CadScreen = { path: string; label: string; seized: boolean; kind: 'grade' | 'formulario' | 'outra' }
export type CadMenu = { mapped_at: string | null; screens: CadScreen[]; seized_screen: CadScreen | null }
export async function getCadMenu(): Promise<CadMenu> {
  return json(await apiFetch(`${baseUrl}/cad/menu`))
}
/** Apaga a sessão do CAD guardada neste computador: a próxima entrada pede senha e token. */
export async function forgetCadSession(): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/session/forget`, { method: 'POST' }))
}
/** Só entra no CAD e deixa a sessão aberta (atalho do dashboard). */
/** Dashboard aberto: reaproveita o token em vigor, liga o tempo real e atualiza as bases do CAD. */
export async function startCadAuto(): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/auto`, { method: 'POST' }))
}
export async function startCadSession(cpf: string, password: string): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, password }) }))
}
export async function startCadMenu(cpf: string, password: string): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/menu`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, password }) }))
}
export async function chooseSeizedScreen(path: string): Promise<CadMenu> {
  return json(await apiFetch(`${baseUrl}/cad/menu/seized-screen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }))
}

export type CadSeizedRecord = { source: 'drogas' | 'armas' | 'cad'; occurrence: string; occurrence_key: string; date: string; municipality: string; category: string; description: string; quantity: string; situation: string }
export type CadSeized = { records: CadSeizedRecord[]; screen: CadScreen | null; fetched_at: string | null; grid_period: [string | null, string | null] }
export async function getCadSeized(startDate: string, endDate: string): Promise<CadSeized> {
  return json(await apiFetch(`${baseUrl}/cad/seized?start_date=${startDate}&end_date=${endDate}`))
}
export async function startCadSeized(cpf: string, password: string, startDate: string, endDate: string): Promise<CadStatus> {
  return json(await apiFetch(`${baseUrl}/cad/seized`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf, password, start_date: startDate, end_date: endDate }) }))
}

export async function getSummary(year?: number, municipality?: string): Promise<Summary> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  params.set('bpm_only', 'true')
  return json(await apiFetch(`${baseUrl}/indicators/summary?${params}`))
}

export async function getCrimeAnalysis(kind: 'CVP' | 'Tentativa de homicídio', year?: number, municipality?: string): Promise<OperationalAnalysis> {
  const params = new URLSearchParams({ kind })
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/crimes/analysis?${params}`))
}

export async function getTcoAnalysis(year?: number, municipality?: string): Promise<TcoAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/tco/analysis?${params}`))
}

export async function getDomesticAnalysis(year?: number, municipality?: string): Promise<DomesticAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/domestic/analysis?${params}`))
}

export async function getArmsAnalysis(year?: number, municipality?: string, filters: ArmsFilters = {}): Promise<ArmsAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  if (filters.month) params.set('month', String(filters.month))
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.armType) params.set('arm_type', filters.armType)
  if (filters.situation) params.set('situation', filters.situation)
  return json(await apiFetch(`${baseUrl}/indicators/arms/analysis?${params}`))
}

export async function getDrugsAnalysis(year?: number, municipality?: string, filters: DrugsFilters = {}): Promise<DrugsAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  if (filters.month) params.set('month', String(filters.month))
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.drugType) params.set('drug_type', filters.drugType)
  for (const procedure of filters.procedures || []) params.append('procedure', procedure)
  return json(await apiFetch(`${baseUrl}/indicators/drugs/analysis?${params}`))
}

export async function getTeamsAnalysis(year?: number, municipality?: string, filters: TeamsFilters = {}): Promise<TeamsAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  if (filters.month) params.set('month', String(filters.month))
  if (filters.startDate) params.set('start_date', filters.startDate)
  if (filters.endDate) params.set('end_date', filters.endDate)
  if (filters.teamName) params.set('team_name', filters.teamName)
  if (filters.officerRegistration) params.set('officer_registration', filters.officerRegistration)
  if (filters.natureFilter) params.set('nature_filter', filters.natureFilter)
  return json(await apiFetch(`${baseUrl}/indicators/teams/analysis?${params}`))
}

export async function getOperationalAnalysis(kind: OperationalKind, year?: number, municipality?: string): Promise<OperationalAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/operations/${kind}/analysis?${params}`))
}

export async function getMviAnalysis(source: MviSource, year?: number, municipality?: string): Promise<MviAnalysis> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/mvi/${source}/analysis?${params}`))
}

export async function getMviComparison(year?: number, municipality?: string): Promise<MviComparison> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/mvi/comparison?${params}`))
}

export async function getMviRecordDetail(source: MviSource, naturalKey: string, version?: number): Promise<MviRecordDetail> {
  const url = `${baseUrl}/mvi/${source}/records/${encodeURIComponent(naturalKey)}`
  return json(await apiFetch(version === undefined ? url : `${url}?version=${version}`))
}

export async function getMviRecordVersions(source: MviSource, naturalKey: string): Promise<MviRecordVersion[]> {
  const response = await json<{ items: MviRecordVersion[] }>(await apiFetch(`${baseUrl}/mvi/${source}/records/${encodeURIComponent(naturalKey)}/versions`))
  return response.items
}

export async function getBatches(page = 1): Promise<BatchPage> {
  return json(await apiFetch(`${baseUrl}/imports?page=${page}&size=20`))
}

export async function getRestorePoints(source: Source): Promise<RestorePoint[]> {
  const response = await json<{ items: RestorePoint[] }>(await apiFetch(`${baseUrl}/imports/checkpoints/${source}`))
  return response.items
}

export async function restorePoint(source: Source, pointId: string): Promise<RestoreResult> {
  return json(await apiFetch(`${baseUrl}/imports/checkpoints/${source}/${encodeURIComponent(pointId)}/restore`, {
    method: 'POST',
  }))
}

export async function getBatchAudit(batchId: string, quarantinePage = 1, divergencePage = 1): Promise<BatchAudit> {
  const prefix = `${baseUrl}/imports/${encodeURIComponent(batchId)}`
  const [divergences, quarantine] = await Promise.all([
    json<BatchAudit['divergences']>(await apiFetch(`${prefix}/divergences?page=${divergencePage}&size=100`)),
    json<BatchAudit['quarantine']>(await apiFetch(`${prefix}/quarantine?page=${quarantinePage}&size=100`)),
  ])
  return { divergences, quarantine }
}

export async function getRecords(source: Source, page: number, year?: number, municipality?: string, victim?: string, categoryPrefix?: string, indicator?: string, startDate?: string, endDate?: string, month?: number, armType?: string, situation?: string, drugType?: string, teamName?: string, officerRegistration?: string, natureFilter?: string, procedures?: string[]): Promise<RecordPage> {
  const params = new URLSearchParams({ page: String(page), size: '20', eligible_only: 'true' })
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  if (victim) params.set('victim', victim)
  if (categoryPrefix) params.set('category_prefix', categoryPrefix)
  if (indicator) params.set('indicator', indicator)
  if (startDate) params.set('start_date', startDate)
  if (endDate) params.set('end_date', endDate)
  if (month) params.set('month', String(month))
  if (armType) params.set('arm_type', armType)
  if (situation) params.set('situation', situation)
  if (drugType) params.set('drug_type', drugType)
  if (teamName) params.set('team_name', teamName)
  if (officerRegistration) params.set('officer_registration', officerRegistration)
  if (natureFilter) params.set('nature_filter', natureFilter)
  for (const procedure of procedures || []) params.append('procedure', procedure)
  return json(await apiFetch(`${baseUrl}/records/${source}?${params}`))
}

export async function getConsolidatedRecords(page = 1, source?: Source, year?: number, municipality?: string, search?: string): Promise<ConsolidatedPage> {
  const params = new URLSearchParams({ page: String(page), size: '50' })
  if (source) params.set('source', source)
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  if (search) params.set('search', search)
  return json(await apiFetch(`${baseUrl}/consolidated-records?${params}`))
}

export async function getMunicipalityOverview(year?: number): Promise<MunicipalityOverview[]> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  return (await json<{ items: MunicipalityOverview[] }>(await apiFetch(`${baseUrl}/municipalities/overview?${params}`))).items
}

export async function upload(source: Source, file: File, scope: 'partial' | 'complete'): Promise<ImportResult> {
  return json(await apiFetch(`${baseUrl}/imports/${source}?scope=${scope}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file,
  }))
}

export async function validateUpload(source: Source, file: File): Promise<ImportValidation> {
  return json(await apiFetch(`${baseUrl}/imports/${source}/validate`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file,
  }))
}

export type ActivityAction = 'report_generated' | 'report_printed' | 'csv_exported' | 'xlsx_exported' | 'whatsapp_shared' | 'map_printed' | 'cad_iml_check'
export type ActivityItem = { at: string; username: string; action: ActivityAction; label: string; detail: string }

/** Registra no aplicativo local quem gerou ou exportou documentos. Falhas não interrompem a exportação. */
export function logActivity(action: ActivityAction, detail = ''): void {
  if (isCloud || import.meta.env.VITE_STATIC_DEMO === '1' || !getSessionToken()) return
  void apiFetch(`${baseUrl}/audit/activity`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, detail: detail.slice(0, 300) }) }).catch(() => undefined)
}

export async function getActivity(page = 1): Promise<AuditPage<ActivityItem>> {
  return json(await apiFetch(`${baseUrl}/audit/activity?page=${page}&size=50`))
}
export type SimilarSource = 'ocorrencias' | 'mvi_cad' | 'mvi_neac'
export type SimilarCase = { source: SimilarSource; natural_key: string; occurrence: string; event_date: string; municipality: string; nature: string; category: string; similarity: number | null; narratives: string[] }
export type SimilarSeries = { municipality: string; cases: SimilarCase[]; start: string; end: string; natures: string[] }
export type EmbeddingJob = { state: AiJob['state']; message: string; model: string | null; processed: number; total: number; failures: number; started_at: string | null; finished_at: string | null }
export type SimilarStatus = { available: boolean; models: { name: string; size: number; parameters: string }[]; model: string | null; job: EmbeddingJob; summary: { indexed: number } }
export async function getSimilarStatus(): Promise<SimilarStatus> {
  return json(await apiFetch(`${baseUrl}/ai/similar/status`))
}
export async function saveEmbeddingModel(model: string): Promise<{ model: string }> {
  return json(await apiFetch(`${baseUrl}/ai/similar/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) }))
}
export async function startEmbeddingIndex(limit?: number): Promise<EmbeddingJob> {
  return json(await apiFetch(`${baseUrl}/ai/similar/index`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: limit || null }) }))
}
export async function cancelEmbeddingIndex(): Promise<EmbeddingJob> {
  return json(await apiFetch(`${baseUrl}/ai/similar/cancel`, { method: 'POST' }))
}
export async function searchSimilarCases(filters: { text: string; source?: SimilarSource; city?: string; start?: string; end?: string; limit?: number }): Promise<{ model: string; items: SimilarCase[] }> {
  const body = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== '' && value !== undefined))
  return json(await apiFetch(`${baseUrl}/ai/similar/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
}
export async function getSimilarToRecord(item: Pick<SimilarCase, 'source' | 'natural_key'>, limit = 10): Promise<{ model: string; items: SimilarCase[] }> {
  return json(await apiFetch(`${baseUrl}/ai/similar/records/${item.source}/${encodeURIComponent(item.natural_key)}?limit=${limit}`))
}
export async function getSimilarSeries(days = 90, threshold = 0.8): Promise<{ model: string; items: SimilarSeries[] }> {
  return json(await apiFetch(`${baseUrl}/ai/similar/series?days=${days}&threshold=${threshold}`))
}
export async function draftText(kind: 'alert' | 'bulletin', facts: string): Promise<{ text: string; drafted: boolean; note: string }> {
  return json(await apiFetch(`${baseUrl}/assistant/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, facts }) }))
}

export type EsajPhase = 'idle' | 'opening' | 'certificate' | 'verifying' | 'token' | 'ready' | 'reading' | 'cancelling' | 'error'
export type EsajListName = 'principal' | 'tco' | 'acompanhamento'
export type EsajStatus = { phase: EsajPhase; message: string; done: number; total: number; current: string; owner: string; list: EsajListName | ''; diagnostic?: string; extension?: boolean; session_active: boolean }
export type EsajMovement = { data: string; descricao: string; tipos?: string[]; link?: string; chave?: string }
export type EsajDocument = { id: string; tipo?: 'destruicao' | 'restituicao' | 'avulso'; data: string; descricao: string; origem: 'pdf' | 'captura'; tamanho: number }
export type EsajState = 'pendente' | 'consultado' | 'nao_encontrado' | 'restrito' | 'fora_tjal' | 'erro'
export type EsajFilter = 'todos' | 'com_pedido' | 'incineracao' | 'destruicao' | 'restituicao' | 'sem_pedido' | 'pendentes'
export type EsajProcess = {
  numero: string; estado: EsajState; situacao: string; classe: string; assunto: string; foro: string; vara: string
  ultima_movimentacao: EsajMovement | null; pedido_destruicao: boolean; tipos: string[]; materiais: string[]
  movimentos_destruicao: EsajMovement[]; documentos?: EsajDocument[]; consultado_em: string | null; erro: string
  restituicao?: boolean; movimentos_restituicao?: EsajMovement[]; url?: string; pasta_digital?: string
  total_movimentos: number; movimentos_termo: EsajMovement[]
}
type EsajSummary = {
  file_name: string | null; imported_at: string | null; imported_by: string | null; total: number; consultados: number
  pendentes: number; com_pedido: number; com_restituicao?: number; situacoes: string[]
}
export type EsajList = EsajSummary & { items: EsajProcess[] }
export type EsajExport = EsajSummary & {
  colunas: string[]; linhas: { valores: Record<string, string>; numero: string }[]; processos: Record<string, EsajProcess>
}
export async function getEsajStatus(): Promise<EsajStatus> {
  return json(await apiFetch(`${baseUrl}/esaj/status`))
}
async function esajPost<T>(path: string, body?: unknown): Promise<T> {
  return json(await apiFetch(`${baseUrl}/esaj/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}) }))
}
export const openEsaj = (cpf: string, password: string) => esajPost<EsajStatus>('session', { cpf, password })
/** Entrada pelo Chrome do usuário (certificado digital), com a extensão GTB eSAJ. */
export const openEsajChrome = () => esajPost<EsajStatus>('session/chrome')
/** O usuário avisa que já entrou no eSAJ: o GTB confere de novo. */
export const recheckEsaj = () => esajPost<EsajStatus>('session/recheck')
/** Grava a extensão do Chrome e abre a pasta e a página de extensões. */
export const installEsajExtension = () => esajPost<{ path: string }>('extension')
export const submitEsajToken = (token: string) => esajPost<EsajStatus>('session/token', { token })
export const closeEsaj = () => esajPost<EsajStatus>('session/close')
export const consultEsaj = (list: EsajListName, onlyPending: boolean) => esajPost<EsajStatus>('consult', { list, only_pending: onlyPending })
export const cancelEsaj = () => esajPost<EsajStatus>('consult/cancel')
export async function importEsajList(list: EsajListName, file: File): Promise<EsajList> {
  return json(await apiFetch(`${baseUrl}/esaj/list?list=${list}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file,
  }))
}
export async function getEsajProcesses(list: EsajListName, filter: EsajFilter, situacao: string, term: string): Promise<EsajList> {
  const query = new URLSearchParams({ list, filter, situacao, term })
  return json(await apiFetch(`${baseUrl}/esaj/processes?${query}`))
}
export async function getEsajProcess(list: EsajListName, numero: string): Promise<EsajProcess & { movimentos: EsajMovement[] }> {
  return json(await apiFetch(`${baseUrl}/esaj/processes/${encodeURIComponent(numero)}?list=${list}`))
}
/** Abre a última tela do eSAJ guardada numa falha de login ou token. */
export async function openEsajDiagnostic(stage: string): Promise<void> {
  const target = window.open('', '_blank')
  const response = await apiFetch(`${baseUrl}/esaj/diagnostic/${encodeURIComponent(stage)}.png`)
  if (!response.ok) {
    target?.close()
    const body = await response.json().catch(() => ({})) as { detail?: string }
    throw new Error(body.detail || 'Não foi possível abrir a tela capturada.')
  }
  const url = URL.createObjectURL(await response.blob())
  if (target) target.location.href = url
  else window.location.assign(url)
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export async function getEsajExport(list: EsajListName): Promise<EsajExport> {
  return json(await apiFetch(`${baseUrl}/esaj/export?list=${list}`))
}
export type EsajTrackingFilter = 'todos' | 'novidades' | 'em_curso' | 'encerrados' | 'parados' | 'com_pedido' | 'restituicao' | 'pendentes'
export type EsajOrigin = { fonte: string; ocorrencia: string; data: string; cidade: string; descricao: string; materiais: string[]; situacao_material: string }
export type EsajRealStatus = { codigo: string; rotulo: string; data: string; detalhe: string }
export type EsajHistory = { em: string; tipo: 'primeira_leitura' | 'situacao' | 'movimentacao' | 'status'; data?: string; descricao: string }
/** Datas (AAAA-MM-DD) de cada etapa do processo; vazio quando a etapa ainda não aconteceu. */
export type EsajMilestones = {
  fato: string; entrada: string; audiencia: string; audiencia_designada: string; audiencia_designada_para: string
  julgamento: string; julgamento_tipo: string; transito: string; destinacao: string; destinacao_tipo: string; arquivamento: string
}
/** Dias entre as etapas; null quando falta uma das datas. */
export type EsajSpans = Record<'fato_entrada' | 'entrada_audiencia' | 'audiencia_julgamento' | 'julgamento_arquivamento'
  | 'entrada_julgamento' | 'entrada_destinacao' | 'entrada_arquivamento' | 'em_aberto' | 'total', number | null>
export type EsajTracked = EsajProcess & {
  origens: EsajOrigin[]; fontes: string[]; materiais_origem: string[]; novidades: EsajMovement[]; novidades_em: string | null
  status_real: EsajRealStatus; data_referencia: string; data_ultima_movimentacao: string; dias_sem_movimentacao: number | null
  marcos: EsajMilestones; prazos: EsajSpans
}
export type EsajSyncReport = Record<string, { ok: boolean; processos?: number; erro?: string } | string | number>
export type EsajTracking = EsajSummary & {
  items: EsajTracked[]; novidades: number; por_status: Record<string, number>; por_fonte: Record<string, number>
  por_material: Record<string, number>; fontes_sync: EsajSyncReport
  rotulos_status: Record<string, string>; rotulos_fonte: Record<string, string>; rotulos_material: Record<string, string>
}
export type EsajTrackingQuery = { filter: EsajTrackingFilter; source: string; material: string; status: string; term: string; order: 'movimentacao' | 'fato' }
/** Acompanhamento automático: processos do CAD (TCO), da planilha de materiais apreendidos e das listas. */
export async function getEsajTracking(query: EsajTrackingQuery): Promise<EsajTracking> {
  return json(await apiFetch(`${baseUrl}/esaj/tracking?${new URLSearchParams(query)}`))
}
export const syncEsajTracking = () => esajPost<EsajSummary>('tracking/sync')
export const markEsajTrackingSeen = () => esajPost<EsajSummary>('tracking/seen')
export async function getEsajTracked(numero: string): Promise<EsajTracked & { movimentos: EsajMovement[]; historico: EsajHistory[] }> {
  return json(await apiFetch(`${baseUrl}/esaj/processes/${encodeURIComponent(numero)}?list=acompanhamento`))
}
/** Abre a folha guardada (PDF) numa nova aba; a sessão vai no cabeçalho, não no endereço. */
export async function openEsajDocument(list: EsajListName, numero: string, id: string, opened?: Window | null): Promise<void> {
  const target = opened === undefined ? window.open('', '_blank') : opened
  const response = await apiFetch(`${baseUrl}/esaj/processes/${encodeURIComponent(numero)}/documents/${encodeURIComponent(id)}?list=${list}`)
  if (!response.ok) {
    target?.close()
    const body = await response.json().catch(() => ({})) as { detail?: string }
    throw new Error(body.detail || 'Não foi possível abrir a folha.')
  }
  const url = URL.createObjectURL(await response.blob())
  if (target) target.location.href = url
  else window.location.assign(url)
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
/** Baixa do eSAJ (sessão aberta neste computador) a folha de uma movimentação qualquer e a guarda no GTB. */
export async function fetchEsajMovementDocument(list: EsajListName, numero: string, chave: string): Promise<EsajDocument> {
  return json(await apiFetch(`${baseUrl}/esaj/processes/${encodeURIComponent(numero)}/movements/document?list=${list}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: chave }),
  }))
}
export type EsajAiCited = EsajMovement & { numero: number }
export type EsajAiAnswer = { resposta: string; citadas: EsajAiCited[]; enviadas: number; total: number; modelo: string }
export type EsajAiSearch = {
  termos: string[]; modelo: string
  items: { numero: string; situacao: string; classe: string; restituicao: boolean; pedido_destruicao: boolean; total: number; movimentos: (EsajMovement & { termos: string[] })[] }[]
}
/** Pergunta à IA local (Ollama neste computador) sobre as movimentações de um processo. */
export async function askEsajProcess(list: EsajListName, numero: string, question: string): Promise<EsajAiAnswer> {
  return json(await apiFetch(`${baseUrl}/esaj/processes/${encodeURIComponent(numero)}/ask?list=${list}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
  }))
}
/** A IA local sugere os termos e o GTB procura nas movimentações de todos os processos da lista. */
export async function searchEsajWithAi(list: EsajListName, question: string): Promise<EsajAiSearch> {
  return json(await apiFetch(`${baseUrl}/esaj/ai-search?list=${list}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
  }))
}
export type LanStatus = { enabled: boolean; active: boolean; restart_needed: boolean; addresses: string[] }
export async function getLanStatus(): Promise<LanStatus> {
  return json(await apiFetch(`${baseUrl}/system/lan`))
}
export async function setLanAccess(enabled: boolean): Promise<LanStatus> {
  return json(await apiFetch(`${baseUrl}/system/lan`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }) }))
}

/** Conta individual da demonstração do eSAJ (dados fictícios), criada no Firebase pelo administrador. */
export type EsajDemoAccount = {
  uid: string; login: string; nome: string; criada_em: string; criada_por: string; validade: string; ativa: boolean; ultimo_acesso: string
}
export type EsajDemoCredential = { conta: EsajDemoAccount; senha: string }
/** Endereço público da demonstração (GitHub Pages), com dados fictícios. */
export const ESAJ_DEMO_URL = 'https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/esaj-demo/'
export async function listEsajDemoAccounts(): Promise<{ items: EsajDemoAccount[] }> {
  return json(await apiFetch(`${baseUrl}/esaj-demo/accounts`))
}
export async function createEsajDemoAccount(nome: string, login: string, dias: number): Promise<EsajDemoCredential> {
  return json(await apiFetch(`${baseUrl}/esaj-demo/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome, login, dias }) }))
}
export async function resetEsajDemoAccount(uid: string): Promise<EsajDemoCredential> {
  return json(await apiFetch(`${baseUrl}/esaj-demo/accounts/${encodeURIComponent(uid)}/password`, { method: 'POST' }))
}
export async function removeEsajDemoAccount(uid: string): Promise<void> {
  await json(await apiFetch(`${baseUrl}/esaj-demo/accounts/${encodeURIComponent(uid)}`, { method: 'DELETE' }))
}

// ---------------------------------------------------- Motivação, vínculos e risco doméstico
export const aiMotives = ['Drogas ou facção', 'Desentendimento ou rixa', 'Passional ou doméstica', 'Patrimonial', 'Vingança ou execução', 'Não identificada'] as const
export type AiMotive = typeof aiMotives[number]
export type MotiveJob = { state: AiJob['state']; message: string; model: string | null; processed: number; total: number; failures: number }
export type MotiveStatus = { job: MotiveJob; summary: { classified: number; identified: number; pending: number; reviewed: number; scope: number } }
export type MotiveCase = { source: 'mvi_cad' | 'mvi_neac' | 'ocorrencias'; natural_key: string; row_hash: string; occurrence: string; event_date: string; municipality: string; category: string; rule_motive: AiMotive; ai_motive: AiMotive; authors: string; motorcycle: boolean; confidence: number; evidence: string; evidence_found: boolean; model: string; decision: AiMotive | null; reviewer: string | null; narratives: string[] }
export async function getMotiveStatus(): Promise<MotiveStatus> {
  return json(await apiFetch(`${baseUrl}/ai/motives/status`))
}
export async function startMotiveReading(limit?: number): Promise<MotiveJob> {
  return json(await apiFetch(`${baseUrl}/ai/motives/classify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: limit || null }) }))
}
export async function cancelMotiveReading(): Promise<MotiveJob> {
  return json(await apiFetch(`${baseUrl}/ai/motives/cancel`, { method: 'POST' }))
}
export async function getMotiveReviews(page = 1, status = 'pending'): Promise<AuditPage<MotiveCase>> {
  return json(await apiFetch(`${baseUrl}/ai/motives/reviews?page=${page}&status=${status}`))
}
export async function reviewMotive(item: MotiveCase, motive: AiMotive | null): Promise<void> {
  await json(await apiFetch(`${baseUrl}/ai/motives/reviews/${item.source}/${encodeURIComponent(item.natural_key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row_hash: item.row_hash, motive }),
  }))
}
export type PriorContact = { victim: string; date: string; city: string; source: MviSource; category: string; contacts: { date: string; occurrence: string; nature: string; city: string; role: string; days_before: number }[] }
export type RecurringPlace = { address: string; city: string; occurrences: number; first_date: string; last_date: string; natures: { name: string; total: number }[]; numbers: string[] }
export type LinkAnalysis = { reference: string; prior_contacts: PriorContact[]; places: RecurringPlace[]; coverage: { occurrences_from: string | null; victims: number } }
export async function getLinkAnalysis(municipality?: string): Promise<LinkAnalysis> {
  return json(await apiFetch(`${baseUrl}/links/analysis${municipality ? `?municipality=${encodeURIComponent(municipality)}` : ''}`))
}
export type DomesticRiskCase = { score: number; level: 'alto' | 'médio' | 'baixo'; occurrences: number; escalation: boolean; recent: boolean; protective: boolean; first_date: string; last_date: string; city: string; address: string; requester: string; factors: string[]; history: { date: string; occurrence: string; nature: string; protective: boolean }[] }
export type DomesticRisk = { reference: string; total: number; summary: Record<'alto' | 'médio' | 'baixo', number>; cases: DomesticRiskCase[] }
export async function getDomesticRisk(municipality?: string): Promise<DomesticRisk> {
  return json(await apiFetch(`${baseUrl}/domestic/risk${municipality ? `?municipality=${encodeURIComponent(municipality)}` : ''}`))
}

// Confirmação das MVI do NEAC no CAD (só no GTB local: usa nomes e dados do CAD)
export type NeacCadStatus = 'confirmado' | 'tentativa_evoluiu' | 'fora_mvi_cad' | 'outra_natureza' | 'provavel_sem_nome' | 'nao_localizado'
export type NeacCadCandidate = { occurrence: string; event_date: string; municipality: string; nature: string; victim: string; days_before: number; linked_to: string }
export type NeacCadItem = {
  status: NeacCadStatus; label: string
  neac: { natural_key: string; victim: string; event_date: string; municipality: string; instrument: string }
  cad: { occurrence: string; victim: string; event_date: string; municipality: string; nature: string; reason: string; days_before: number; same_city: boolean; fuzzy_name: boolean } | null
  candidates: NeacCadCandidate[]
}
export type MviNeacDecision = 'confirmado' | 'descartado'
export type HomicideStatus = 'sem_vitima' | 'neac_fora' | 'conferir' | 'contado' | 'tentativa' | 'a_esclarecer' | 'descartado'
export type HomicidePerson = { natural_key: string; row_hash: string; victim: string; role: string; is_victim: boolean; can_confirm: boolean; death: string; age: string; nature: string; category: string; counted: boolean; reason: string
  manual: boolean; decision: 'confirmed' | 'rejected' | null; reviewer: string | null; reviewed_at: string | null; note: string; death_date: string | null }
export type HomicideNeac = { victim: string; event_date: string; municipality: string; status: NeacCadStatus; label: string }
export type HomicideCase = { occurrence: string; event_date: string; municipality: string; nature: string; cad_natures: string[]; status: HomicideStatus; label: string; homicide: boolean; counted: number; reconfirmed: number
  reasons: string[]; people: HomicidePerson[]; unnamed: number; neac: HomicideNeac[]; narratives: string[]; dismissal: { note: string; reviewer: string; reviewed_at: string } | null }
export type HomicideFollowup = { year: number; items: HomicideCase[]; statuses: Record<HomicideStatus, string>; pending_statuses: HomicideStatus[]; totals: Record<HomicideStatus, number>
  pending: number; homicides: number; homicides_counted: number; mvi_cad: number; mvi_neac: number; outside_homicide: number; extra_victims: number; reconfirmed: number
  months: { month: string; homicides: number; mvi_cad: number; mvi_neac: number; pending: number }[]; neac_unlinked: HomicideNeac[] }
const postJson = async (path: string, body: unknown): Promise<void> => {
  await json(await apiFetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
}
export async function getHomicideFollowup(year: number): Promise<HomicideFollowup> {
  return json(await apiFetch(`${baseUrl}/cad/iml/homicides?year=${year}`))
}
export const addManualMvi = (body: { year: number; occurrence: string; victim: string; category: string; note: string; death_date: string | null }) => postJson('/cad/iml/homicides/victim', body)
export const dismissHomicide = (body: { year: number; occurrence: string; note: string; undo?: boolean }) => postJson('/cad/iml/homicides/dismiss', body)
export type CadWithoutNeac = { natural_key: string; occurrence: string; victim: string; event_date: string; municipality: string; nature: string; possible_neac: string; decision: MviNeacDecision | null; reviewer: string | null; reviewed_at: string | null }
export type NeacCadConfirmation = {
  coverage_start: string | null; neac_total: number; checked: number; before_coverage: number
  counts: Record<NeacCadStatus, number>; statuses: Record<NeacCadStatus, string>; items: NeacCadItem[]
  cad_without_neac: CadWithoutNeac[]; cad_pending: number
}

export async function getNeacCadConfirmation(year?: number, municipality?: string): Promise<NeacCadConfirmation> {
  const params = new URLSearchParams()
  if (year) params.set('year', String(year))
  if (municipality) params.set('municipality', municipality)
  return json(await apiFetch(`${baseUrl}/indicators/mvi/neac-cad?${params}`))
}
export async function confirmMviWithoutNeac(cadNaturalKey: string, decision: MviNeacDecision | null, note = '', deathDate?: string): Promise<void> {
  await json(await apiFetch(`${baseUrl}/indicators/mvi/neac-cad/confirm/${encodeURIComponent(cadNaturalKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, note, death_date: deathDate || null }),
  }))
}
