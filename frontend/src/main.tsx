import { IndicatorComparisons } from './components/IndicatorComparisons'
import './comparisons.css'
import './system-icons.css'
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { intelligenceTargets, pageForTarget, pagesWithoutFilters } from './services/pages'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query'
import { SourceTable } from './components/SourceTable'
import { ProjectProgress } from './components/ProjectProgress'
import { CvpAnalysis } from './components/CvpAnalysis'
import { AttemptAnalysis } from './components/AttemptAnalysis'
import { TcoAnalysis } from './components/TcoAnalysis'
import { MviAnalysis } from './components/MviAnalysis'
import { MviComparison } from './components/MviComparison'
import { NeacCadConfirmation } from './components/NeacCadConfirmation'
import { MviForecastStudy } from './components/MviForecastStudy'
import { DomesticRiskPanel, LinksPanel } from './components/LocalLinks'
import { CadNarrativeReview } from './components/CadNarrativeReview'
import { LocationReview } from './components/LocationReview'
import { VersionUpdateIndicator } from './components/VersionUpdateIndicator'
import { OperationalAnalysis } from './components/OperationalAnalysis'
import { VehicleAnalysis } from './components/VehicleAnalysis'
import { DomesticAnalysis } from './components/DomesticAnalysis'
import type { SpecializedReportRequest } from './components/SpecializedReport'
import { LoginScreen } from './components/LoginScreen'
import { SeizedMaterialsOverview } from './components/SeizedMaterialsOverview'
import { UserManagement } from './components/UserManagement'
import { ActivityLog } from './components/ActivityLog'
import { CloudUserManagement } from './components/CloudUserManagement'
import { OnlineSync } from './components/OnlineSync'
import { isCloud, refreshCloud, cloudInfo } from './services/cloud'
import { ArmsAnalysis } from './components/ArmsAnalysis'
import { DrugsAnalysis } from './components/DrugsAnalysis'
import { TeamsAnalysis } from './components/TeamsAnalysis'
import { ImportAudit } from './components/ImportAudit'
import { RestorePoints } from './components/RestorePoints'
import { LegacyLayout } from './components/LegacyLayout'
import { ConsolidatedTable } from './components/ConsolidatedTable'
import { MunicipalityOverview } from './components/MunicipalityOverview'
import { ProfilePanel } from './components/ProfilePanel'
import { PasswordChange } from './components/PasswordChange'
import { LocalAssistant } from './components/LocalAssistant'
import { DashboardAlerts } from './components/DashboardAlerts'
import type { IntelligenceTab } from './components/IntelligenceCenter'
import './intelligence.css'
import { CadImport } from './components/CadImport'
import { CadLive } from './components/CadLive'
import { CadAutoConnect } from './components/CadAutoConnect'
import { CadTicker } from './components/CadTicker'
import { CadLiveDetails } from './components/CadLiveDetails'
import { CadLiveAlerts } from './components/CadLiveAlerts'
import { ImlCheck } from './components/ImlCheck'
import { HomicideNotice, Homicides } from './components/Homicides'
import { FileImport, ImportOverview } from './components/FileImport'
import './import.css'
import { StorageStatus } from './components/StorageStatus'
import { CriminalOverview } from './components/CriminalOverview'
import { Ranking } from './components/Ranking'
import { NatureCount } from './components/NatureCount'
import { IndicatorCard, IndicatorSection, IndicatorUpdateContext, IndicatorVariationContext } from './components/IndicatorNavigation'
import type { ReportId } from './services/report-model'
import { getBatches, getComparisonDataset, getSummary, upload, validateUpload, type Source } from './services/api'
import { currentYear, periodEndForYear } from './services/period-default'
import { clearSession, getMe, getSessionToken, logout, saveSession } from './services/auth'
import { getHealth } from './services/health'
import { APP_VERSION } from './services/version-update'
import { timed } from './services/performance'
import './style.css'
import './source-table.css'
import './progress.css'
import './legacy-charts.css'
import './indicator-navigation.css'
import './version-update.css'
import './criminal-overview.css'
import { isRemoteAccess, localApiBase } from './services/local-api'
import { LanAccess } from './components/LanAccess'

const labels: Record<Source, string> = {
  mvi_cad: 'MVI CAD',
  mvi_neac: 'MVI NEAC',
  ocorrencias: 'Ocorrências',
  armas: 'Armas',
  drogas: 'Drogas',
  guarnicoes: 'Guarnições',
}
const sources: Source[] = ['mvi_cad', 'mvi_neac', 'ocorrencias', 'armas', 'drogas', 'guarnicoes']
const apiUrl = localApiBase()
const queryClient = new QueryClient()
const MonthlyChart = lazy(() => import('./components/MonthlyChart').then(module => ({ default: module.MonthlyChart })))
const SummaryReport = lazy(() => import('./components/SummaryReport').then(module => ({ default: module.SummaryReport })))
const SpecializedReport = lazy(() => import('./components/SpecializedReport').then(module => ({ default: module.SpecializedReport })))
const IntelligenceCenter = lazy(() => import('./components/IntelligenceCenter').then(module => ({ default: module.IntelligenceCenter })))
const AiEngine = lazy(() => import('./components/AiEngine').then(module => ({ default: module.AiEngine })))
const SimilarCases = lazy(() => import('./components/SimilarCases').then(module => ({ default: module.SimilarCases })))
const TvPanel = lazy(() => import('./components/IntelligenceCenter').then(module => ({ default: module.TvPanel })))
const ReportCenter = lazy(() => import('./components/ReportCenter').then(module => ({ default: module.ReportCenter })))

/** Mostra somente o conteúdo da tela escolhida no menu lateral. */
function Page({ show, children }: { show: boolean; children: React.ReactNode }) {
  return show ? <>{children}</> : null
}

function DeferredRegion({ id, children }: { id: string; children: React.ReactNode }) {
  const element = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof window === 'undefined')
  useEffect(() => {
    if (!element.current || !('IntersectionObserver' in window)) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div id={id} ref={element}>
      {visible ? (
        children
      ) : (
        <p className="muted" style={{ minHeight: 240 }}>
          Os dados serão carregados ao abrir esta área.
        </p>
      )}
    </div>
  )
}
const CrimeMap = lazy(() => import('./components/CrimeMap').then(module => ({ default: module.CrimeMap })))
const PatrolCard = lazy(() => import('./components/PatrolCard').then(module => ({ default: module.PatrolCard })))
const EsajProcesses = lazy(() => import('./components/EsajProcesses').then(module => ({ default: module.EsajProcesses })))
const SeizedMaterials = lazy(() => import('./components/SeizedMaterials').then(module => ({ default: module.SeizedMaterials })))

function App() {
  const [source, setSource] = useState<Source>('mvi_cad')
  const [scope, setScope] = useState<'partial' | 'complete'>('partial')
  const [file, setFile] = useState<File | null>(null)
  const [validatedFile, setValidatedFile] = useState('')
  const [year, setYear] = useState(() => String(currentYear()))
  const [municipality, setMunicipality] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [reportCenterOpen, setReportCenterOpen] = useState(false)
  const [reportRequest, setReportRequest] = useState<{ id: ReportId; sequence: number } | null>(null)
  const [specializedReport, setSpecializedReport] = useState<SpecializedReportRequest | null>(null)
  const [batchPage, setBatchPage] = useState(1)
  const [importsVisible, setImportsVisible] = useState(false)
  const [comparisonsReady, setComparisonsReady] = useState(false)
  const [activeSource, setActiveSource] = useState<'mvi_cad' | 'mvi_neac'>('mvi_cad')
  const [page, setPage] = useState(() => pageForTarget(window.location.hash.slice(1)))
  const [intelligenceTab, setIntelligenceTab] = useState<IntelligenceTab>(
    () => intelligenceTargets[window.location.hash.slice(1)] || 'alertas',
  )
  const filtersVisible = !pagesWithoutFilters.has(page)
  useEffect(() => {
    const follow = () => {
      const target = window.location.hash.slice(1)
      setPage(pageForTarget(target))
      if (intelligenceTargets[target]) setIntelligenceTab(intelligenceTargets[target])
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  const navigateToIndicator = useCallback((target: string) => {
    setPage(pageForTarget(target))
    if (intelligenceTargets[target]) setIntelligenceTab(intelligenceTargets[target])
    if (target === 'mvi-cad') setActiveSource('mvi_cad')
    if (target === 'mvi-neac') setActiveSource('mvi_neac')
    if (target === 'relatorios') setReportCenterOpen(true)
  }, [])
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<ReportId>).detail
      setReportRequest({ id, sequence: Date.now() })
      setReportCenterOpen(true)
      setPage('relatorios')
      requestAnimationFrame(() => document.getElementById('relatorios')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
    window.addEventListener('gtb-report-request', open)
    return () => window.removeEventListener('gtb-report-request', open)
  }, [])
  const [token, setToken] = useState(getSessionToken)
  const health = useQuery({ queryKey: ['health'], queryFn: () => timed('abertura: saúde', () => getHealth(apiUrl)), retry: 1 })
  const demo = health.data?.mode === 'demo'
  const auth = useQuery({
    queryKey: ['auth-me', token],
    queryFn: () => getMe(token),
    enabled: ['local', 'online'].includes(health.data?.mode || '') && !!token,
    retry: false,
  })
  // Conta externa do eSAJ: vê só o módulo eSAJ e não carrega os indicadores criminais.
  const esajOnly = !demo && !isCloud && auth.data?.role === 'esaj'
  const canRead = demo || (auth.isSuccess && !auth.data.must_change_password && !esajOnly)
  const canImport = !demo && !isCloud && auth.data?.role !== 'viewer'
  const [cloudError, setCloudError] = useState('')
  useEffect(() => {
    if (!isCloud || !canRead) return
    const update = () => {
      void queryClient.invalidateQueries()
    }
    window.addEventListener('gtb-cloud-updated', update)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible')
        void refreshCloud()
          .then(() => setCloudError(''))
          .catch(error => setCloudError(error instanceof Error ? error.message : 'Falha ao atualizar a consulta online.'))
    }, 60000)
    return () => {
      clearInterval(timer)
      window.removeEventListener('gtb-cloud-updated', update)
    }
  }, [canRead])
  const summary = useQuery({
    queryKey: ['summary', token, year, municipality],
    queryFn: () => timed('abertura: indicadores', () => getSummary(year ? Number(year) : undefined, municipality || undefined)),
    enabled: health.isSuccess && canRead,
  })
  const comparisons = useQuery({
    queryKey: ['comparison-dataset'],
    queryFn: () => timed('abertura: comparativos', getComparisonDataset),
    enabled: health.isSuccess && canRead && comparisonsReady,
    staleTime: 60000,
  })
  useEffect(() => {
    if (!canRead || comparisonsReady) return
    const timer = window.setTimeout(() => setComparisonsReady(true), 1500)
    return () => window.clearTimeout(timer)
  }, [canRead, comparisonsReady])
  const batches = useQuery({
    queryKey: ['batches', token, batchPage],
    queryFn: () => timed('importações: lotes', () => getBatches(batchPage)),
    enabled: health.isSuccess && canRead && importsVisible,
  })
  useEffect(() => {
    if (!canRead || importsVisible) return
    const element = document.getElementById('importacoes')
    if (!element || !('IntersectionObserver' in window)) {
      setImportsVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setImportsVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '500px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [canRead, importsVisible])
  useEffect(() => {
    const expired = () => {
      clearSession()
      setToken('')
      queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
    }
    window.addEventListener('gtb-session-expired', expired)
    return () => window.removeEventListener('gtb-session-expired', expired)
  }, [])
  const importer = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Selecione um arquivo CSV, XLS ou XLSX.')
      return upload(source, file, scope)
    },
    onSuccess: async () => {
      const affected = new Set([
        'comparison-dataset',
        'report-dataset',
        'summary',
        'crime-analysis',
        'batches',
        'batch-audit',
        'restore-points',
        'records',
        'tco-analysis',
        'domestic-analysis',
        'arms-analysis',
        'drugs-analysis',
        'teams-analysis',
        'mvi-analysis',
        'mvi-comparison',
        'mvi-detail',
        'mvi-versions',
        'operational-analysis',
      ])
      // Não aceitar uma resposta iniciada antes do commit da importação.
      await queryClient.cancelQueries({ predicate: query => affected.has(String(query.queryKey[0])) })
      setValidatedFile('')
      setBatchPage(1)
      await queryClient.invalidateQueries({ predicate: query => affected.has(String(query.queryKey[0])) })
    },
  })
  const validator = useMutation({
    // Recebe o arquivo e a base escolhidos agora: a conferência começa logo ao escolher o arquivo.
    mutationFn: async (chosen?: { file: File; source: Source }) => {
      const target = chosen?.file || file
      if (!target) throw new Error('Selecione um arquivo CSV, XLS ou XLSX.')
      return validateUpload(chosen?.source || source, target)
    },
    onSuccess: data => setValidatedFile(`${data.source}:${data.sha256}`),
  })
  const validationReady = !!validator.data && validatedFile === `${source}:${validator.data.sha256}`

  if (health.data?.mode === 'setup' || (['local', 'online'].includes(health.data?.mode || '') && (!token || auth.isError)))
    return (
      <LoginScreen
        setup={health.data?.mode === 'setup'}
        onLogin={value => {
          saveSession(value)
          setToken(value)
          void queryClient.invalidateQueries({ queryKey: ['health'] })
        }}
      />
    )
  if (['local', 'online'].includes(health.data?.mode || '') && auth.isPending)
    return (
      <main className="shell">
        <p className="empty">Validando sessão local…</p>
      </main>
    )
  if (!isCloud && auth.data?.must_change_password)
    return (
      <main className="shell">
        <PasswordChange
          token={token}
          required
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['auth-me', token] })
          }}
        />
        <button
          type="button"
          onClick={() => {
            void logout(token).finally(() => {
              clearSession()
              setToken('')
              queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
            })
          }}
        >
          Sair da conta
        </button>
      </main>
    )

  if (esajOnly)
    return (
      <>
        <header className="esaj-shell-header">
          <strong>GTB 2.0 · Processos eSAJ</strong>
          <span>
            {auth.data?.username} · v{health.data?.version || APP_VERSION}{' '}
            <button
              type="button"
              onClick={() => {
                void logout(token).finally(() => {
                  clearSession()
                  setToken('')
                  queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
                })
              }}
            >
              Sair
            </button>
          </span>
        </header>
        <main className="shell">
          <div className="panel">
            <Suspense fallback={<p role="status">Carregando módulo eSAJ…</p>}>
              <EsajProcesses canOperate={!isRemoteAccess()} username={auth.data?.username} />
            </Suspense>
          </div>
        </main>
      </>
    )

  return (
    <LegacyLayout
      onNavigate={navigateToIndicator}
      version={health.data?.version || APP_VERSION}
      demo={demo}
      username={auth.data?.username}
      onLogout={() => {
        void logout(token).finally(() => {
          clearSession()
          setToken('')
          queryClient.removeQueries({ predicate: query => query.queryKey[0] !== 'health' })
        })
      }}
    >
      <main className="shell">
        {canImport && <CadLiveAlerts />}
        {canImport && <CadAutoConnect />}
        <Page show={page === 'dashboard'}>
          {canImport && <CadTicker />}
          <CriminalOverview
            summary={summary.data}
            year={year}
            municipality={municipality}
            loading={summary.isFetching}
            serviceAvailable={health.isSuccess && !summary.isError}
            demo={!!demo}
            cloud={isCloud}
          />
          {!isCloud && !demo && auth.data?.role === 'admin' && <HomicideNotice year={Number(year) || new Date().getFullYear()} />}
          {canRead && (
            <DashboardAlerts
              onOpen={() => {
                window.location.hash = 'inteligencia'
              }}
            />
          )}
          {isCloud && (
            <section className="notice" aria-label="Atualização online">
              <p>
                Última sincronização: {cloudInfo().syncedAt ? new Date(cloudInfo().syncedAt!).toLocaleString('pt-BR') : 'aguardando dados'}{' '}
                {cloudInfo().machine ? `· Publicado por ${cloudInfo().machine} ` : ''}· Versão dos dados: {cloudInfo().version || '—'}
              </p>
              <button
                type="button"
                onClick={() => {
                  void refreshCloud()
                    .then(() => {
                      setCloudError('')
                      void queryClient.invalidateQueries()
                    })
                    .catch(error => setCloudError(error instanceof Error ? error.message : 'Falha ao atualizar.'))
                }}
              >
                Atualizar consulta
              </button>
              {(cloudError || summary.isError) && (
                <p className="error" role="alert">
                  {cloudError || summary.error?.message}
                </p>
              )}
            </section>
          )}
        </Page>
        <Page show={page === 'dashboard'}>
          {demo && (
            <nav className="quick-nav" aria-label="Explorar demonstração">
              <a href="#andamento">Andamento</a>
              <a href="#indicadores">Indicadores</a>
              <a href="#mvi-cad">MVI por fonte</a>
              <a href="#operacoes">Outros indicadores</a>
              <a href="#importacoes">Importações sintéticas</a>
            </nav>
          )}
        </Page>
        {demo && (
          <div className="demo-banner" role="status">
            <strong>Demonstração isolada</strong>
            <span>Os números abaixo vêm apenas de planilhas fictícias. A importação está bloqueada nesta prévia.</span>
          </div>
        )}
        <Page show={page === 'dashboard'}>
          <details id="andamento" className="release-details">
            <summary>Sobre esta versão e andamento da validação</summary>
            <ProjectProgress />
          </details>
        </Page>
        <Page show={filtersVisible}>
          <section className="filters" aria-label="Filtros de indicadores">
            <label>
              Ano
              <input type="number" min="1900" max="2100" placeholder="Todos" value={year} onChange={event => setYear(event.target.value)} />
            </label>
            <label>
              Município
              <input
                type="search"
                placeholder="Todos os municípios"
                value={municipality}
                onChange={event => setMunicipality(event.target.value)}
              />
            </label>
            <output className="period-cutoff">
              {periodEndForYear(summary.data, year)
                ? `Até ${periodEndForYear(summary.data, year)!.split('-').reverse().join('/')} · última importação`
                : year === String(currentYear())
                  ? 'Sem importação no ano atual'
                  : 'Período anual selecionado'}
            </output>
            <button
              type="button"
              onClick={() => {
                setYear(String(currentYear()))
                setMunicipality('')
              }}
            >
              Restaurar padrão
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setSpecializedReport(null)
                setReportOpen(true)
              }}
            >
              Ver relatório
            </button>
          </section>
        </Page>
        <Page show={page === 'dashboard'}>
          <IndicatorVariationContext.Provider
            value={{ summary: summary.data, dataset: comparisons.data, year: Number(year), municipality }}
          >
            <IndicatorUpdateContext.Provider value={summary.data}>
              <section id="indicadores" className="metrics five" aria-label="Indicadores">
                <IndicatorCard target="ocorrencias" label="Ocorrências">
                  <span>Ocorrências</span>
                  <strong>{summary.data?.occurrences ?? '—'}</strong>
                  <small>Base geral · 10º BPM · todas as naturezas</small>
                </IndicatorCard>
                <IndicatorCard target="armas" label="Armas">
                  <span>{summary.data?.source_coverage?.armas ? 'Armas apreendidas' : 'Armas · base geral'}</span>
                  <strong>
                    {summary.data
                      ? ((summary.data.source_coverage?.armas ? summary.data.seized_arms : summary.data.general_arm_occurrences) ?? '—')
                      : '—'}
                  </strong>
                  <small>
                    {summary.data?.source_coverage?.armas ? 'Unidades · base de armas' : 'Ocorrências com menção · sem base de armas'}
                  </small>
                </IndicatorCard>
                <IndicatorCard target="drogas" label="Drogas">
                  <span>{summary.data?.source_coverage?.drogas ? 'Drogas' : 'Drogas · base geral'}</span>
                  <strong>
                    {summary.data
                      ? ((summary.data.source_coverage?.drogas ? summary.data.by_source.drogas : summary.data.general_drug_occurrences) ??
                        '—')
                      : '—'}
                  </strong>
                  <small>
                    {summary.data?.source_coverage?.drogas ? 'Registros · base de drogas' : 'Ocorrências com menção · sem base de drogas'}
                  </small>
                </IndicatorCard>
                <IndicatorCard target="drogas" label="Peso de drogas">
                  <span>Peso de drogas</span>
                  <strong>
                    {summary.data?.source_coverage?.drogas
                      ? ((summary.data.drug_weight_grams || 0) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
                      : '—'}
                  </strong>
                  <small>kg · somente unidades reconhecidas</small>
                </IndicatorCard>
                <IndicatorCard target="mvi-cad" label="MVI CAD">
                  <span>MVI CAD</span>
                  <strong>{summary.data?.mvi_cad ?? '—'}</strong>
                  <small>Vítimas · fonte CAD</small>
                </IndicatorCard>
                <IndicatorCard target="mvi-neac" label="MVI NEAC">
                  <span>MVI NEAC</span>
                  <strong>{summary.data?.mvi_neac ?? '—'}</strong>
                  <small>Vítimas · fonte NEAC</small>
                </IndicatorCard>
                <IndicatorCard target="cvp" label="CVP">
                  <span>CVP</span>
                  <strong>{summary.data?.cvp ?? '—'}</strong>
                  <small>Ocorrências de roubo</small>
                </IndicatorCard>
                <IndicatorCard target="tentativas" label="Tentativas de homicídio">
                  <span>Tentativas</span>
                  <strong>{summary.data?.tentativas ?? '—'}</strong>
                  <small>Ocorrências de homicídio tentado</small>
                </IndicatorCard>
                <IndicatorCard target="tco" label="TCO">
                  <span>TCO</span>
                  <strong>{summary.data?.tco ?? '—'}</strong>
                  <small>Termos elaborados pela PM</small>
                </IndicatorCard>
                <IndicatorCard target="mandados" label="Mandados">
                  <span>Mandados</span>
                  <strong>{summary.data?.mandados ?? '—'}</strong>
                  <small>Cumprimentos reconhecidos</small>
                </IndicatorCard>
                <IndicatorCard target="veiculos" label="Veículos">
                  <span>Veículos</span>
                  <strong>{summary.data?.veiculos ?? '—'}</strong>
                  <small>
                    {summary.data?.veiculos === undefined
                      ? 'Apreendidos e recuperados'
                      : `${summary.data.veiculos_recuperados ?? 0} recuperados · ${summary.data.veiculos - (summary.data.veiculos_recuperados ?? 0)} apreendidos`}
                  </small>
                </IndicatorCard>
                <IndicatorCard target="visitas" label="Visitas">
                  <span>Visitas</span>
                  <strong>{summary.data?.visitas ?? '—'}</strong>
                  <small>Orientativas e preventivas</small>
                </IndicatorCard>
                <IndicatorCard target="sossego" label="Sossego">
                  <span>Sossego</span>
                  <strong>{summary.data?.sossego ?? '—'}</strong>
                  <small>Perturbação reconhecida</small>
                </IndicatorCard>
                <IndicatorCard target="domestica" label="Violência doméstica">
                  <span>Doméstica</span>
                  <strong>{summary.data?.domestica ?? '—'}</strong>
                  <small>Casos reconhecidos para revisão</small>
                </IndicatorCard>
              </section>
            </IndicatorUpdateContext.Provider>
          </IndicatorVariationContext.Provider>
          <p className="muted">
            Dashboard criminal: ano {year || 'todos os anos'} · {municipality || '11 municípios do 10º BPM'}. CAD e NEAC são contados
            separadamente. Ocorrências: total real, com todas as naturezas; a contagem por tipo fica na área de Ocorrências.
          </p>
          <div className="source-coverage" aria-label="Disponibilidade das bases">
            {sources.map(item => (
              <span key={item}>
                {labels[item]}:{' '}
                {summary.data?.source_coverage?.[item]
                  ? `${summary.data.source_coverage[item].toLocaleString('pt-BR')} registros importados`
                  : 'sem base importada'}
              </span>
            ))}
          </div>
        </Page>
        <Page show={page === 'dashboard'}>
          <SeizedMaterialsOverview demo={!!demo} />
        </Page>
        <Page show={page === 'ocorrencias'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="ocorrencias">
            <IndicatorComparisons
              id="ocorrencias"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            {summary.data?.occurrence_charts && <NatureCount items={summary.data.occurrence_charts.natures} />}
            {summary.data?.occurrence_charts && (
              <section className="panel">
                <div className="section-head">
                  <h2>Ocorrências · gráficos do painel geral</h2>
                  <span>Mesmo recorte dos cartões</span>
                </div>
                <div className="analysis-grid">
                  <Ranking title="Evolução mensal de ocorrências" items={summary.data.occurrence_charts.monthly} />
                  <Ranking title="Ocorrências por município" items={summary.data.occurrence_charts.cities} />
                  <Ranking title="Ocorrências por natureza" items={summary.data.occurrence_charts.natures} />
                </div>
              </section>
            )}
          </IndicatorSection>
        </Page>
        <Page show={page === 'dashboard'}>
          {summary.isError && (
            <p className="error" role="alert">
              Não foi possível consultar os indicadores.
            </p>
          )}
        </Page>
        {reportOpen && (
          <Suspense fallback={<p role="status">Carregando relatório…</p>}>
            <SummaryReport
              summary={summary.data}
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              onClose={() => setReportOpen(false)}
            />
          </Suspense>
        )}
        {specializedReport && (
          <Suspense fallback={<p role="status">Carregando relatório…</p>}>
            <SpecializedReport request={specializedReport} onClose={() => setSpecializedReport(null)} />
          </Suspense>
        )}
        <Page show={page === 'mvi'}>
          <section className="panel">
            <div className="section-head">
              <div>
                <p className="eyebrow">Evolução mensal</p>
                <h2>MVI por fonte</h2>
              </div>
              <span>CAD e NEAC permanecem independentes</span>
            </div>
            <Suspense fallback={<p className="empty">Carregando gráfico…</p>}>
              <MonthlyChart monthly={summary.data?.monthly || {}} />
            </Suspense>
          </section>
          <div id="mvi" className="section-anchor" />
          <IndicatorSection
            year={year ? Number(year) : undefined}
            municipality={municipality || undefined}
            id={activeSource === 'mvi_cad' ? 'mvi-cad' : 'mvi-neac'}
          >
            <IndicatorComparisons
              id={activeSource === 'mvi_cad' ? 'mvi-cad' : 'mvi-neac'}
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <section className="panel">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Relação individual</p>
                  <h2>Vítimas elegíveis</h2>
                </div>
              </div>
              <div className="tabs" role="tablist" aria-label="Fonte MVI">
                <button type="button" role="tab" aria-selected={activeSource === 'mvi_cad'} onClick={() => setActiveSource('mvi_cad')}>
                  MVI CAD
                </button>
                <button type="button" role="tab" aria-selected={activeSource === 'mvi_neac'} onClick={() => setActiveSource('mvi_neac')}>
                  MVI NEAC
                </button>
              </div>
              <SourceTable source="mvi_cad" active={activeSource === 'mvi_cad'} />
              <SourceTable source="mvi_neac" active={activeSource === 'mvi_neac'} />
            </section>
            <MviAnalysis source={activeSource} year={year ? Number(year) : undefined} municipality={municipality || undefined} />
            {activeSource === 'mvi_neac' && <MviForecastStudy municipality={municipality || undefined} />}
            {activeSource === 'mvi_cad' && !isCloud && !demo && auth.data?.role === 'admin' && (
              <HomicideNotice year={Number(year) || new Date().getFullYear()} />
            )}
            {activeSource === 'mvi_cad' && !isCloud && !demo && auth.data?.role === 'admin' && <CadNarrativeReview />}
            {!isCloud && !demo ? (
              <NeacCadConfirmation year={year ? Number(year) : undefined} municipality={municipality || undefined} />
            ) : (
              <MviComparison year={year ? Number(year) : undefined} municipality={municipality || undefined} />
            )}
            {!isCloud && !demo && auth.data?.role === 'admin' && <LinksPanel municipality={municipality || undefined} />}
          </IndicatorSection>
        </Page>
        <Page show={page === 'checagem-iml'}>
          <div id="checagem-iml">
            {!isCloud && !demo && auth.data?.role === 'admin' ? (
              <ImlCheck />
            ) : (
              <section className="panel">
                <h2>Checagem de óbitos (IML)</h2>
                <p className="muted">
                  Disponível somente no GTB local, para administradores: a checagem usa a sessão do CAD e dados pessoais que não saem deste
                  computador.
                </p>
              </section>
            )}
          </div>
        </Page>
        <Page show={page === 'homicidios'}>
          <div id="homicidios">
            {!isCloud && !demo && auth.data?.role === 'admin' ? (
              <Homicides />
            ) : (
              <section className="panel">
                <h2>Conferência de homicídios</h2>
                <p className="muted">Disponível somente no GTB local, para administradores: usa nomes de vítimas do CAD e do NEAC.</p>
              </section>
            )}
          </div>
        </Page>
        <Page show={page === 'mapa-criminal'}>
          <div id="mapa-criminal">
            <Suspense
              fallback={
                <section className="panel" role="status">
                  Preparando mapa criminal…
                </section>
              }
            >
              <CrimeMap
                year={Number(year) || currentYear()}
                municipality={municipality || undefined}
                cutoff={periodEndForYear(summary.data, year)}
                liveCad={canImport}
              />
            </Suspense>
            {!isCloud && !demo && auth.data?.role === 'admin' && <LocationReview />}
          </div>
        </Page>
        <Page show={page === 'cartao-programa'}>
          <Suspense
            fallback={
              <section className="panel" role="status">
                Preparando cartão-programa…
              </section>
            }
          >
            {page === 'cartao-programa' && <PatrolCard />}
          </Suspense>
        </Page>
        <Page show={page === 'esaj'}>
          <div id="esaj" className="panel">
            {!demo && !isCloud ? (
              <Suspense fallback={<p role="status">Carregando módulo eSAJ…</p>}>
                <EsajProcesses
                  canOperate={auth.data?.role !== 'viewer'}
                  username={auth.data?.username}
                  isAdmin={auth.data?.role === 'admin'}
                />
              </Suspense>
            ) : (
              <p className="muted">
                O módulo eSAJ funciona só no aplicativo local do GTB. Os processos consultados ficam neste computador e não vão para o site
                online.
              </p>
            )}
          </div>
        </Page>
        <Page show={page === 'cad-ao-vivo'}>
          <div id="cad-ao-vivo" className="panel">
            {canImport ? (
              <CadLiveDetails />
            ) : (
              <p className="muted">
                O CAD ao vivo funciona só no aplicativo local do GTB, com a sessão do CAD aberta no computador. Os dados não vão para o site
                online.
              </p>
            )}
          </div>
        </Page>
        <Page show={page === 'materiais-apreendidos'}>
          <div id="materiais-apreendidos">
            <Suspense
              fallback={
                <section className="panel" role="status">
                  Preparando materiais apreendidos…
                </section>
              }
            >
              <SeizedMaterials
                demo={!!demo}
                username={auth.data?.username}
                version={health.data?.version || APP_VERSION}
                canEdit={canImport}
                cadSync={canImport}
              />
            </Suspense>
          </div>
        </Page>
        <Page show={page === 'cvp'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="cvp">
            <IndicatorComparisons
              id="cvp"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <CvpAnalysis summary={summary.data} year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'tentativas'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="tentativas">
            <IndicatorComparisons
              id="tentativas"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <AttemptAnalysis year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'tco'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="tco">
            <IndicatorComparisons
              id="tco"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <TcoAnalysis year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'mandados'}>
          <div id="operacoes" className="section-anchor" />
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="mandados">
            <IndicatorComparisons
              id="mandados"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <OperationalAnalysis kind="Mandados" year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'veiculos'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="veiculos">
            <IndicatorComparisons
              id="veiculos"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <VehicleAnalysis year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'visitas'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="visitas">
            <IndicatorComparisons
              id="visitas"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <OperationalAnalysis kind="Visitas" year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'sossego'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="sossego">
            <IndicatorComparisons
              id="sossego"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <OperationalAnalysis kind="Sossego" year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </IndicatorSection>
        </Page>
        <Page show={page === 'domestica'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="domestica">
            <IndicatorComparisons
              id="domestica"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <DomesticAnalysis year={year ? Number(year) : undefined} municipality={municipality || undefined} />
            {!isCloud && !demo && auth.data?.role === 'admin' && <DomesticRiskPanel municipality={municipality || undefined} />}
          </IndicatorSection>
        </Page>
        <Page show={page === 'armas'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="armas">
            <IndicatorComparisons
              id="armas"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <ArmsAnalysis
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              onReport={request => {
                setReportOpen(false)
                setSpecializedReport(request)
              }}
            />
          </IndicatorSection>
        </Page>
        <Page show={page === 'drogas'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="drogas">
            <IndicatorComparisons
              id="drogas"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <DrugsAnalysis
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              onReport={request => {
                setReportOpen(false)
                setSpecializedReport(request)
              }}
            />
          </IndicatorSection>
        </Page>
        <Page show={page === 'guarnicoes'}>
          <IndicatorSection year={year ? Number(year) : undefined} municipality={municipality || undefined} id="guarnicoes">
            <IndicatorComparisons
              id="guarnicoes"
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              lastImportedAt={summary.data?.last_imported_at}
            />
            <TeamsAnalysis
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              onReport={request => {
                setReportOpen(false)
                setSpecializedReport(request)
              }}
            />
          </IndicatorSection>
        </Page>
        <Page show={page === 'relatorios'}>
          <div id="relatorios">
            {reportCenterOpen ? (
              <Suspense
                fallback={
                  <section className="panel" role="status">
                    Carregando a Central de Relatórios…
                  </section>
                }
              >
                <ReportCenter
                  key={reportRequest?.sequence || 'center'}
                  initialReport={reportRequest?.id}
                  year={year ? Number(year) : undefined}
                  municipality={municipality || undefined}
                  version={health.data?.version || APP_VERSION}
                  allowed={!!demo || auth.data?.role === 'admin'}
                />
              </Suspense>
            ) : (
              <section className="panel">
                <div className="section-head">
                  <div>
                    <p className="eyebrow">Documentos e apresentações</p>
                    <h2>Central de Relatórios</h2>
                  </div>
                </div>
                <p className="muted">Os dados serão carregados somente quando você escolher um relatório para gerar.</p>
                <button type="button" onClick={() => setReportCenterOpen(true)}>
                  Abrir relatórios
                </button>
              </section>
            )}
          </div>
        </Page>
        <Page show={page === 'municipios'}>
          <DeferredRegion id="municipios">
            <MunicipalityOverview year={year ? Number(year) : undefined} />
          </DeferredRegion>
        </Page>
        <Page show={page === 'tabela-geral'}>
          <DeferredRegion id="tabela-geral">
            <ConsolidatedTable year={year ? Number(year) : undefined} municipality={municipality || undefined} />
          </DeferredRegion>
        </Page>
        <Page show={page === 'inteligencia'}>
          <Suspense
            fallback={
              <section className="panel" role="status">
                Preparando a central de inteligência…
              </section>
            }
          >
            <IntelligenceCenter
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              canEditGoals={!isCloud && !demo && auth.data?.role === 'admin'}
              aiAllowed={!isCloud && !demo}
              tab={intelligenceTab}
              onTab={setIntelligenceTab}
              onOpenTv={() => {
                window.location.hash = 'painel-tv'
              }}
            />
          </Suspense>
        </Page>
        <Page show={page === 'painel-tv'}>
          <Suspense
            fallback={
              <section className="panel" role="status">
                Preparando o painel…
              </section>
            }
          >
            <TvPanel
              onClose={() => {
                window.location.hash = 'inteligencia'
              }}
            />
          </Suspense>
        </Page>
        <Page show={page === 'assistente-local'}>
          <div id="assistente-local">
            <LocalAssistant
              summary={summary.data}
              year={year ? Number(year) : undefined}
              municipality={municipality || undefined}
              aiAllowed={!isCloud && !demo}
            />
            {!isCloud && !demo && auth.data?.role === 'admin' && (
              <Suspense fallback={<p role="status">Carregando o motor de IA…</p>}>
                <AiEngine />
                <SimilarCases />
              </Suspense>
            )}
          </div>
        </Page>
        <Page show={page === 'importacoes'}>
          <div id="importacoes" className="section-anchor" />
          <ImportOverview sources={sources} labels={labels} lastImportedAt={summary.data?.last_imported_at} />
          {canImport && (
            <CadImport
              onComplete={() => {
                setBatchPage(1)
                void queryClient.invalidateQueries()
              }}
            />
          )}
          {canImport && <CadLive />}
          {isCloud && (
            <section className="panel" aria-labelledby="cad-online-title">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Alternativa de importação</p>
                  <h2 id="cad-online-title">Importar bases do CAD</h2>
                </div>
              </div>
              <p className="muted">
                No aplicativo local, em Importações, marque Ocorrências, Drogas e/ou Armas e escolha o período. O aplicativo local acessa o
                CAD e envia as bases processadas para consulta aqui após a sincronização. A página online não acessa o CAD deste computador.
              </p>
              <fieldset className="cad-sources" disabled>
                <legend>Bases disponíveis no aplicativo local</legend>
                <label>
                  <input type="checkbox" checked readOnly /> Ocorrências
                </label>
                <label>
                  <input type="checkbox" checked readOnly /> Drogas
                </label>
                <label>
                  <input type="checkbox" checked readOnly /> Armas
                </label>
              </fieldset>
            </section>
          )}
          <div className="two-col import-columns">
            <FileImport
              title={
                isCloud
                  ? 'Importe pelo sistema local'
                  : demo
                    ? 'Importação desativada na prévia'
                    : auth.data?.role === 'viewer'
                      ? 'Importação restrita ao perfil de consulta'
                      : 'Importar arquivo'
              }
              enabled={canImport}
              healthy={health.isSuccess}
              sources={sources}
              labels={labels}
              source={source}
              scope={scope}
              file={file}
              validation={validator.data}
              validationReady={validationReady}
              validating={validator.isPending}
              validationError={validator.error}
              importing={importer.isPending}
              importError={importer.error}
              result={importer.data}
              onSource={value => {
                setSource(value)
                setValidatedFile('')
                importer.reset()
                if (file && canImport) validator.mutate({ file, source: value })
                else validator.reset()
              }}
              onScope={setScope}
              onFile={(chosen, detected) => {
                const target = detected || source
                setFile(chosen)
                setSource(target)
                setValidatedFile('')
                importer.reset()
                validator.mutate({ file: chosen, source: target })
              }}
              onImport={() => importer.mutate()}
            />
            <ImportAudit
              batches={batches.data?.items || []}
              total={batches.data?.total || 0}
              page={batchPage}
              size={batches.data?.size || 20}
              loading={batches.isPending}
              onPageChange={setBatchPage}
            />
          </div>
          {!isCloud && !demo && auth.data?.role === 'admin' && (
            <RestorePoints
              key={source}
              source={source}
              label={labels[source]}
              onRestored={() => {
                setValidatedFile('')
                setBatchPage(1)
                importer.reset()
                validator.reset()
              }}
            />
          )}
        </Page>
        <Page show={page === 'perfil'}>
          {auth.data && (
            <div id="perfil">
              <ProfilePanel
                user={auth.data}
                token={token}
                local={!isCloud}
                onPasswordChanged={() => {
                  void queryClient.invalidateQueries({ queryKey: ['auth-me', token] })
                }}
              />
            </div>
          )}
        </Page>
        <Page show={page === 'online-sync'}>
          <div id="online-sync">{auth.data?.role === 'admin' && !isCloud && <OnlineSync />}</div>
        </Page>
        <Page show={page === 'usuarios'}>
          <div id="usuarios">
            {auth.data?.role === 'admin' &&
              (isCloud ? (
                <CloudUserManagement />
              ) : (
                <>
                  <UserManagement token={token} />
                  <LanAccess />
                  <ActivityLog />
                </>
              ))}
          </div>
        </Page>
        <Page show={page === 'armazenamento'}>
          <div id="armazenamento">
            <StorageStatus />
          </div>
        </Page>
        <Page show={page === 'importacoes'}>
          {!!batches.data?.items.some(batch => batch.differences > 0) && (
            <p className="notice" role="status">
              Há registros ausentes em arquivo completo nesta página. Abra “Conferir lote” na auditoria para revisar; nenhum registro foi
              apagado.
            </p>
          )}
        </Page>
        <footer>
          {isCloud
            ? 'Consulta protegida · atualização automática após sincronização local · Firebase gratuito.'
            : demo
              ? 'Demonstração com dados sintéticos.'
              : 'Execução local · backup automático por lote · sincronização configurável na administração.'}
        </footer>
      </main>
    </LegacyLayout>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <VersionUpdateIndicator />
    </QueryClientProvider>
  </React.StrictMode>,
)
