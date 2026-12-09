import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getCadLive, getComparisonDataset, logActivity } from '../services/api'
import { MAP_FOCUS_KEY, SELECTED_KEY } from './CadTicker'
import {
  hasExactCoordinates,
  isMviLayer,
  mapFacts,
  mapLayers,
  mapSignal,
  mapTotals,
  municipalityPoints,
  placeMviFacts,
  precisionLabels,
  type MapFact,
  type MapLayerId,
  type PlacedFact,
} from '../services/crime-map-model'
import '../crime-map.css'

type Leaflet = any
let leafletReady: Promise<Leaflet> | undefined
function loadScript(url: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Mapa indisponível'))
    document.head.appendChild(script)
  })
}
function leaflet(): Promise<Leaflet> {
  if (leafletReady) return leafletReady
  const base = `${import.meta.env.BASE_URL}assets/reports/leaflet/`
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = `${base}leaflet.min.css`
  document.head.appendChild(css)
  leafletReady = loadScript(`${base}leaflet.min.js`)
    .then(() => loadScript(`${base}leaflet-heat.min.js`))
    .then(() => (window as unknown as { L: Leaflet }).L)
  return leafletReady
}

const LIVE_COLOR = '#ff2d55'
const foldText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

const dateText = (day: string) => (day ? day.split('-').reverse().join('/') : '—')
const allLayers = mapLayers.map(item => item.id)

export function CrimeMap({
  year,
  municipality,
  cutoff,
  liveCad = false,
}: {
  year: number
  municipality?: string
  cutoff?: string | null
  /** Só no aplicativo local: mostra as ocorrências de hoje lidas do CAD ao vivo. */
  liveCad?: boolean
}) {
  const [visible, setVisible] = useState(false)
  const [city, setCity] = useState(municipality || '')
  const [start, setStart] = useState(`${year}-01-01`)
  const [end, setEnd] = useState(cutoff || `${year}-12-31`)
  const [layers, setLayers] = useState<MapLayerId[]>(allLayers)
  const [nature, setNature] = useState('')
  const [indicator, setIndicator] = useState('')
  const [heat, setHeat] = useState(false)
  const [satellite, setSatellite] = useState(false)
  const [mapError, setMapError] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  const section = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const map = useRef<any>(null)
  const overlay = useRef<any>(null)
  const lib = useRef<Leaflet>(null)
  const baseLayers = useRef<{ streets: any; satellite: any } | null>(null)
  const query = useQuery({ queryKey: ['comparison-dataset'], queryFn: getComparisonDataset, enabled: visible, staleTime: 60000 })
  const [showLive, setShowLive] = useState(true)
  const live = useQuery({
    queryKey: ['cad-live'],
    queryFn: getCadLive,
    enabled: liveCad && visible,
    refetchInterval: data => (data.state.data?.running ? 3000 : 15000),
  })
  const liveEntries = useMemo(
    () => (live.data?.entries || []).filter(entry => !city || foldText(entry.municipality || '') === foldText(city)),
    [live.data, city],
  )
  const livePoints = useMemo(() => liveEntries.filter(entry => entry.latitude != null && entry.longitude != null), [liveEntries])

  useEffect(() => {
    const element = section.current
    if (!element) return
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setVisible(true)
      },
      { rootMargin: '350px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    setStart(`${year}-01-01`)
    setEnd(cutoff || `${year}-12-31`)
  }, [year, cutoff])
  useEffect(() => setCity(municipality || ''), [municipality])
  useEffect(() => {
    if (!visible || !canvas.current || map.current) return
    let cancelled = false
    let resize: ResizeObserver | undefined
    leaflet()
      .then(L => {
        if (cancelled || !canvas.current) return
        lib.current = L
        map.current = L.map(canvas.current, { zoomControl: true, scrollWheelZoom: false, preferCanvas: true }).fitBounds(
          Object.values(municipalityPoints),
          { padding: [24, 24], maxZoom: 11 },
        )
        // As duas camadas base apenas baixam imagens da área visível; nenhum dado do registro é enviado.
        baseLayers.current = {
          streets: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          }),
          satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
          }),
        }
        baseLayers.current.streets.addTo(map.current)
        map.current.invalidateSize()
        resize = new ResizeObserver(() => map.current?.invalidateSize())
        resize.observe(canvas.current)
        setMapReady(true)
      })
      .catch(() => setMapError(true))
    return () => {
      cancelled = true
      resize?.disconnect()
      map.current?.remove()
      map.current = null
    }
  }, [visible])
  useEffect(() => {
    const current = map.current,
      bases = baseLayers.current
    if (!mapReady || !current || !bases) return
    const [show, hide] = satellite ? [bases.satellite, bases.streets] : [bases.streets, bases.satellite]
    if (current.hasLayer(hide)) current.removeLayer(hide)
    if (!current.hasLayer(show)) show.addTo(current).bringToBack()
  }, [satellite, mapReady])
  useEffect(() => {
    if (!mapReady || !map.current) return
    if (city && municipalityPoints[city])
      map.current.flyTo(municipalityPoints[city], 14, {
        animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        duration: 0.55,
      })
    else map.current.fitBounds(Object.values(municipalityPoints), { padding: [24, 24], maxZoom: 11, animate: false })
  }, [city, mapReady])

  const facts = useMemo(() => mapFacts(query.data?.rows || []), [query.data])
  const indicatorChoices = useMemo(
    () =>
      [
        ...new Set(facts.filter(item => layers.includes(item.layer) && (!city || item.city === city)).flatMap(item => item.indicators)),
      ].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [facts, layers, city],
  )
  const choices = useMemo(
    () =>
      [
        ...new Set(
          facts
            .filter(item => layers.includes(item.layer) && (!city || item.city === city))
            .map(item => item.nature)
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [facts, layers, city],
  )
  const matches = useMemo(
    () => (item: MapFact) =>
      layers.includes(item.layer) &&
      (!city || item.city === city) &&
      item.date >= start &&
      item.date <= end &&
      (!nature || item.nature === nature) &&
      (!indicator || item.indicators.includes(indicator)),
    [layers, city, start, end, nature, indicator],
  )
  const filtered = useMemo(() => facts.filter(matches), [facts, matches])
  // A posição de cada MVI é calculada sobre a base inteira, para não mudar quando o filtro muda.
  const placedMvi = useMemo(() => placeMviFacts(facts, facts), [facts])
  const mviPoints = useMemo(() => placedMvi.filter(matches), [placedMvi, matches])
  // placeMviFacts devolve cópias na mesma ordem dos MVI da base; a relação de locais procura pelo registro original.
  const placement = useMemo(() => {
    const originals = facts.filter(item => isMviLayer(item.layer))
    return new Map<MapFact, PlacedFact>(originals.map((item, index) => [item, placedMvi[index]]))
  }, [facts, placedMvi])
  const totals = useMemo(() => mapTotals(filtered), [filtered])
  const exactFacts = useMemo(() => filtered.filter(item => !isMviLayer(item.layer) && hasExactCoordinates(item)), [filtered])
  const municipalTotals = useMemo(
    () => mapTotals(filtered.filter(item => !isMviLayer(item.layer) && !hasExactCoordinates(item))),
    [filtered],
  )
  const cadRows = useMemo(() => filtered.filter(item => item.layer === 'cad'), [filtered])
  const locationRows = useMemo(
    () => filtered.map(item => placement.get(item) || item).sort((a, b) => b.date.localeCompare(a.date) || a.city.localeCompare(b.city)),
    [filtered, placement],
  )
  const selectedHistory = useMemo(
    () => facts.filter(item => layers.includes(item.layer) && (!city || item.city === city) && (!nature || item.nature === nature)),
    [facts, layers, city, nature],
  )
  const signalEnd = cutoff && end > cutoff ? cutoff : end
  const signal = useMemo(
    () => (/^\d{4}-\d{2}-\d{2}$/.test(signalEnd) ? mapSignal(selectedHistory, signalEnd) : null),
    [selectedHistory, signalEnd],
  )
  const total = filtered.reduce((sum, item) => sum + item.count, 0)
  const mvi = filtered.filter(item => item.layer === 'mvi').reduce((sum, item) => sum + item.count, 0)
  const cad = cadRows.reduce((sum, item) => sum + item.count, 0)
  useEffect(() => {
    const L = lib.current,
      current = map.current
    if (!L || !current) return
    overlay.current?.remove()
    const group = L.layerGroup()
    if (heat && filtered.length && L.heatLayer) {
      const maximum = Math.max(
        1,
        ...municipalTotals.map(item => item.total),
        ...exactFacts.map(item => item.count),
        ...mviPoints.map(item => item.count),
      )
      L.heatLayer(
        [
          ...municipalTotals.map(item => [...municipalityPoints[item.city], item.total / maximum]),
          ...exactFacts.map(item => [item.latitude!, item.longitude!, item.count / maximum]),
          ...mviPoints.map(item => [...item.point, item.count / maximum]),
        ],
        {
          radius: 48,
          blur: 30,
          maxZoom: 12,
          minOpacity: 0.34,
          gradient: { 0.2: '#51b9d1', 0.48: '#f2ce64', 0.75: '#f38a52', 1: '#d84657' },
        },
      ).addTo(group)
    }
    for (const item of municipalTotals) {
      const popup = document.createElement('div')
      const title = document.createElement('strong')
      title.textContent = item.city
      popup.append(title)
      const count = document.createElement('div')
      count.textContent = `${item.total} registro(s)`
      popup.append(count)
      for (const layer of mapLayers.filter(layer => item.byLayer[layer.id])) {
        const line = document.createElement('div')
        line.textContent = `${layer.label}: ${item.byLayer[layer.id]}`
        popup.append(line)
      }
      const note = document.createElement('small')
      note.textContent = 'Centro do município; posição aproximada.'
      popup.append(note)
      L.circleMarker(municipalityPoints[item.city], {
        radius: heat ? 7 : Math.min(30, 9 + Math.sqrt(item.total) * 3),
        color: '#fff',
        weight: 2,
        fillColor: heat ? '#123854' : item.byLayer.mvi ? '#d84657' : '#287fb5',
        fillOpacity: heat ? 0.9 : 0.78,
        className: 'crime-map-marker',
      })
        .bindPopup(popup)
        .on('click', () => setCity(item.city))
        .addTo(group)
    }
    for (const item of exactFacts) {
      const popup = document.createElement('div')
      const layer = mapLayers.find(layer => layer.id === item.layer)!
      const title = document.createElement('strong')
      title.textContent = `${layer.label} · ${item.city}`
      popup.append(title)
      for (const value of [
        dateText(item.date),
        item.nature,
        item.indicators.join(', ') || 'Sem indicador específico',
        item.address || 'Endereço não informado',
        `${item.latitude!.toFixed(5)}, ${item.longitude!.toFixed(5)}`,
        `${item.count} registro(s) · Coordenadas da base importada`,
      ]) {
        const line = document.createElement('div')
        line.textContent = value
        popup.append(line)
      }
      const imagery = document.createElement('button')
      imagery.type = 'button'
      imagery.className = 'crime-map-popup-action'
      imagery.textContent = 'Ver imagem de satélite aqui'
      imagery.addEventListener('click', () => {
        setSatellite(true)
        current.flyTo([item.latitude, item.longitude], 18, {
          animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          duration: 0.6,
        })
      })
      popup.append(imagery)
      L.circleMarker([item.latitude, item.longitude], {
        radius: Math.min(14, 6 + Math.sqrt(item.count) * 2),
        color: '#3b2f1e',
        weight: 2,
        fillColor: layer.color,
        fillOpacity: 0.95,
        className: 'crime-map-marker crime-map-cad-marker',
      })
        .bindPopup(popup)
        .on('click', () =>
          current.flyTo([item.latitude, item.longitude], 18, {
            animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
            duration: 0.6,
          }),
        )
        .addTo(group)
    }
    for (const item of mviPoints) {
      const popup = document.createElement('div')
      const layer = mapLayers.find(layer => layer.id === item.layer)!
      const title = document.createElement('strong')
      title.textContent = `${layer.label} · ${item.city}`
      popup.append(title)
      const exact = item.precision === 'exact'
      for (const value of [
        dateText(item.date),
        item.nature,
        item.indicators.join(', ') || 'Sem indicador específico',
        [item.address || item.street, item.neighborhood].filter(Boolean).join(' · ') || 'Endereço não informado',
        exact ? `${item.point[0].toFixed(5)}, ${item.point[1].toFixed(5)}` : '',
        `${item.count} registro(s) · ${precisionLabels[item.precision]}`,
        exact ? '' : 'Posição aproximada, calculada no sistema; não é o local exato do fato.',
      ].filter(Boolean)) {
        const line = document.createElement('div')
        line.textContent = value
        popup.append(line)
      }
      L.circleMarker(item.point, {
        radius: Math.min(14, 7 + Math.sqrt(item.count) * 2),
        color: exact ? '#3b2f1e' : '#ffffff',
        weight: exact ? 2 : 2.5,
        dashArray: exact ? undefined : '3 3',
        fillColor: layer.color,
        fillOpacity: exact ? 0.95 : 0.7,
        className: `crime-map-marker crime-map-mvi-marker${exact ? '' : ' approximate'}`,
      })
        .bindPopup(popup)
        .bindTooltip(`${layer.label} · ${dateText(item.date)}${exact ? '' : ' · aproximado'}`, { direction: 'top' })
        .on('click', () =>
          current.flyTo(item.point, Math.max(current.getZoom(), exact ? 18 : 16), {
            animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
            duration: 0.6,
          }),
        )
        .addTo(group)
    }
    if (showLive) {
      for (const entry of livePoints) {
        const popup = document.createElement('div')
        const title = document.createElement('strong')
        title.textContent = `CAD hoje · ${entry.time || '—'} · ${entry.municipality || ''}`
        popup.append(title)
        for (const value of [
          entry.nature || 'Natureza não informada',
          [entry.address, entry.neighborhood].filter(Boolean).join(' · '),
          entry.status ? `Situação: ${entry.status}` : '',
          entry.team ? `Guarnição: ${entry.team}` : '',
          `Ocorrência ${entry.occurrence}${entry.new ? ' · nova' : ''}`,
        ].filter(Boolean)) {
          const line = document.createElement('div')
          line.textContent = value
          popup.append(line)
        }
        const open = document.createElement('a')
        open.href = '#cad-ao-vivo'
        open.className = 'crime-map-popup-action'
        open.textContent = 'Abrir no CAD ao vivo'
        open.addEventListener('click', () => sessionStorage.setItem(SELECTED_KEY, entry.occurrence))
        popup.append(open)
        L.circleMarker([entry.latitude, entry.longitude], {
          radius: entry.new ? 12 : 9,
          color: entry.new ? '#ffd166' : '#ffffff',
          weight: 3,
          fillColor: LIVE_COLOR,
          fillOpacity: 0.95,
          className: 'crime-map-marker crime-map-live-marker',
        })
          .bindPopup(popup)
          .bindTooltip(`CAD hoje · ${entry.time || ''} · ${entry.nature || ''}`, { direction: 'top' })
          .addTo(group)
      }
    }
    group.addTo(current)
    overlay.current = group
  }, [municipalTotals, exactFacts, mviPoints, filtered, heat, mapReady, livePoints, showLive])
  // "Ver no mapa" na tela CAD ao vivo: aproxima a coordenada pedida quando o mapa estiver pronto.
  useEffect(() => {
    if (!mapReady) return
    const focus = () => {
      const value = sessionStorage.getItem(MAP_FOCUS_KEY)
      if (!value || window.location.hash !== '#mapa-criminal') return
      sessionStorage.removeItem(MAP_FOCUS_KEY)
      const [latitude, longitude] = value.split(',').map(Number)
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        setShowLive(true)
        map.current?.invalidateSize()
        map.current?.flyTo([latitude, longitude], 17, { animate: false })
      }
    }
    focus()
    window.addEventListener('hashchange', focus)
    return () => window.removeEventListener('hashchange', focus)
  }, [mapReady])

  const toggle = (id: MapLayerId) => {
    setLayers(value => (value.includes(id) ? value.filter(item => item !== id) : [...value, id]))
    setNature('')
    setIndicator('')
  }
  const reset = () => {
    setCity(municipality || '')
    setStart(`${year}-01-01`)
    setEnd(cutoff || `${year}-12-31`)
    setLayers(allLayers)
    setNature('')
    setIndicator('')
    setHeat(false)
    setSatellite(false)
  }
  const printMap = () => {
    const finish = () => {
      document.body.classList.remove('printing-crime-map')
      window.removeEventListener('afterprint', finish)
    }
    document.body.classList.add('printing-crime-map')
    logActivity('map_printed', filterSummary)
    window.addEventListener('afterprint', finish)
    map.current?.invalidateSize()
    window.setTimeout(() => window.print(), 300)
  }
  const activeLayers =
    mapLayers
      .filter(layer => layers.includes(layer.id))
      .map(layer => layer.label)
      .join(', ') || 'nenhuma camada'
  const filterSummary = [
    `Município: ${city || 'todos'}`,
    `Período: ${dateText(start)} a ${dateText(end)}`,
    `Camadas: ${activeLayers}`,
    `Natureza: ${nature || 'todas'}`,
    `Indicador: ${indicator || 'todos'}`,
    heat ? 'Mapa de calor ativo' : '',
    satellite ? 'Imagem de satélite' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const pointOf = (item: MapFact): [number, number] | null =>
    'point' in item ? (item as PlacedFact).point : hasExactCoordinates(item) ? [item.latitude!, item.longitude!] : null
  const focusFact = (item: MapFact) => {
    const target = pointOf(item)
    if (!map.current || !lib.current || !target) return
    const [latitude, longitude] = target
    map.current.flyTo(target, 'point' in item && (item as PlacedFact).precision !== 'exact' ? 17 : 18, {
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      duration: 0.6,
    })
    window.setTimeout(
      () =>
        map.current?.eachLayer((layer: any) => {
          const point = layer.getLatLng?.()
          if (point && Math.abs(point.lat - latitude) < 0.000001 && Math.abs(point.lng - longitude) < 0.000001) layer.openPopup?.()
        }),
      700,
    )
  }

  return (
    <section ref={section} className="crime-map" aria-label="Mapa criminal MVI CAD, MVI NEAC e ocorrências">
      <div className="crime-map-heading">
        <div>
          <p className="eyebrow">Inteligência territorial · 10º BPM</p>
          <h2>Mapa criminal</h2>
          <p>MVI CAD, MVI NEAC, crimes e tendências em uma única leitura territorial.</p>
        </div>
        <div className="crime-map-live">
          <span /> BASE PROCESSADA · {dateText(cutoff || end)}
        </div>
      </div>
      <p className="crime-map-print-summary">
        Recorte impresso em {new Date().toLocaleString('pt-BR')} · {filterSummary} · {total.toLocaleString('pt-BR')} registro(s).
      </p>
      <div className="crime-map-filters" aria-label="Filtros do mapa">
        <label>
          Município
          <select
            value={city}
            onChange={event => {
              setCity(event.target.value)
              setNature('')
              setIndicator('')
            }}
          >
            <option value="">Todos os municípios</option>
            {Object.keys(municipalityPoints).map(name => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          De
          <input type="date" value={start} onChange={event => setStart(event.target.value)} />
        </label>
        <label>
          Até
          <input type="date" value={end} onChange={event => setEnd(event.target.value)} />
        </label>
        <label>
          Natureza
          <select value={nature} onChange={event => setNature(event.target.value)}>
            <option value="">Todas as naturezas</option>
            {choices.map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Indicador
          <select value={indicator} onChange={event => setIndicator(event.target.value)}>
            <option value="">Todos os indicadores</option>
            {indicatorChoices.map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={reset}>
          Restaurar recorte
        </button>
        <button type="button" onClick={printMap} disabled={!mapReady}>
          Imprimir ou salvar PDF
        </button>
      </div>
      <div className="crime-map-layerbar" aria-label="Camadas do mapa">
        {mapLayers.map(layer => (
          <button
            type="button"
            key={layer.id}
            aria-pressed={layers.includes(layer.id)}
            onClick={() => toggle(layer.id)}
            style={{ '--layer-color': layer.color } as CSSProperties}
          >
            <span />
            {layer.label}
          </button>
        ))}
        {liveCad && (
          <button
            type="button"
            aria-pressed={showLive}
            onClick={() => setShowLive(value => !value)}
            style={{ '--layer-color': LIVE_COLOR } as CSSProperties}
            title={
              live.data?.enabled
                ? `${livePoints.length} de ${liveEntries.length} ocorrência(s) de hoje com coordenadas`
                : 'Ligue o CAD ao vivo para ver as ocorrências de hoje'
            }
          >
            <span />
            CAD hoje · {livePoints.length}
          </button>
        )}
        <button type="button" className="heat-toggle" aria-pressed={heat} onClick={() => setHeat(value => !value)}>
          ✦ Mapa de calor
        </button>
        <button type="button" className="heat-toggle" aria-pressed={satellite} onClick={() => setSatellite(value => !value)}>
          ◎ Satélite
        </button>
      </div>
      <div className="crime-map-body">
        <div className="crime-map-stage">
          <div
            ref={canvas}
            className="crime-map-canvas"
            role="img"
            aria-label="Mapa de registros por município e pontos de crimes com coordenadas"
          />
          {!visible && <div className="crime-map-loading">Preparando mapa…</div>}
          {query.isPending && visible && <div className="crime-map-loading">Carregando indicadores…</div>}
          {mapError && <div className="crime-map-loading">Não foi possível abrir o mapa base. Confira a conexão.</div>}
          <div className="crime-map-mapnote">
            ● Borda escura: coordenada importada ou confirmada · ◌ borda tracejada: MVI aproximado pela rua, bairro ou município · círculo
            municipal: demais ocorrências sem local.
            {liveCad ? ' · Ponto vermelho: CAD hoje (borda amarela: nova).' : ''}
          </div>
        </div>
        <aside className="crime-map-insights">
          <div className="crime-map-kpis">
            <article>
              <span>REGISTROS VISÍVEIS</span>
              <strong>{total.toLocaleString('pt-BR')}</strong>
              <small>
                {dateText(start)} a {dateText(end)}
              </small>
            </article>
            <article>
              <span>MVI NEAC</span>
              <strong>{mvi.toLocaleString('pt-BR')}</strong>
              <small>Fonte separada das ocorrências</small>
            </article>
            <article>
              <span>MVI CAD</span>
              <strong>{cad.toLocaleString('pt-BR')}</strong>
              <small>
                {mviPoints.filter(item => item.layer === 'cad' && item.precision === 'exact').reduce((sum, item) => sum + item.count, 0)}{' '}
                com coordenadas
              </small>
            </article>
          </div>
          <div className="crime-map-signal">
            <span>LEITURA DE TENDÊNCIA</span>
            <strong>{signal?.trend || 'Sem dados'}</strong>
            <p>
              {signal?.estimate !== null && signal?.estimate !== undefined
                ? `≈ ${signal.estimate} registros nos 30 dias após ${dateText(signalEnd)}, se o ritmo recente persistir.`
                : 'Histórico insuficiente para projetar os 30 dias após o recorte.'}
            </p>
            <small>
              Últimos 90 dias: {signal?.recent ?? 0} · 90 dias anteriores: {signal?.previous ?? 0}. Estimativa exploratória, não previsão de
              casos individuais.
            </small>
          </div>
          <div className="crime-map-ranking">
            <div>
              <span>CONCENTRAÇÃO POR MUNICÍPIO</span>
              <strong>{city || 'Região inteira'}</strong>
            </div>
            {totals.length ? (
              totals.slice(0, 7).map(item => (
                <button type="button" key={item.city} onClick={() => setCity(item.city)}>
                  <span>{item.city}</span>
                  <div>
                    <i style={{ width: `${(item.total / totals[0].total) * 100}%` }} />
                  </div>
                  <b>{item.total}</b>
                </button>
              ))
            ) : (
              <p>Sem registros nesse recorte.</p>
            )}
          </div>
        </aside>
      </div>
      <div className="crime-map-cad-list">
        <div className="crime-map-cad-title">
          <div>
            <span>LOCALIZAÇÕES DOS REGISTROS</span>
            <strong>{locationRows.length ? `${total} registro(s) no recorte` : 'Nenhum registro no recorte'}</strong>
          </div>
          <small>
            {exactFacts.length + mviPoints.filter(item => item.precision === 'exact').length} ponto(s) com coordenadas ·{' '}
            {mviPoints.filter(item => item.precision !== 'exact').length} MVI em posição aproximada ·{' '}
            {municipalTotals.reduce((sum, item) => sum + item.total, 0)} sem localização individual
          </small>
        </div>
        {locationRows.length > 0 && (
          <div className="crime-map-cad-scroll">
            {locationRows.slice(0, 80).map((item, index) => (
              <article key={`${item.layer}-${item.date}-${item.city}-${index}`}>
                <span className={hasExactCoordinates(item) ? 'exact' : ''}>
                  {hasExactCoordinates(item)
                    ? '● Coordenada confirmada'
                    : 'precision' in item
                      ? `◌ ${precisionLabels[(item as PlacedFact).precision]}`
                      : '○ Posição municipal'}
                </span>
                <strong>{[item.address || item.street, item.neighborhood].filter(Boolean).join(' · ') || 'Endereço não informado'}</strong>
                <small>
                  {mapLayers.find(layer => layer.id === item.layer)?.label} · {item.city} · {dateText(item.date)} · {item.nature} ·{' '}
                  {item.indicators.join(', ') || 'Sem indicador específico'} · {item.count} registro(s)
                </small>
                <code>
                  {hasExactCoordinates(item)
                    ? `${item.latitude!.toFixed(5)}, ${item.longitude!.toFixed(5)}`
                    : 'precision' in item
                      ? 'Ponto aproximado no mapa'
                      : 'Sem coordenadas válidas na base'}
                </code>
                {pointOf(item) && (
                  <button type="button" onClick={() => focusFact(item)}>
                    Ampliar no mapa
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
        {locationRows.length > 80 && (
          <small className="crime-map-cad-more">Exibindo os 80 primeiros locais; refine os filtros para ver os demais.</small>
        )}
      </div>
      {query.isError && (
        <p className="error" role="alert">
          Não foi possível carregar os dados do mapa.
        </p>
      )}
      <p className="crime-map-footnote">
        MVI CAD e MVI NEAC são fontes independentes e podem descrever o mesmo fato. O ponto individual usa coordenada importada ou informada
        pelo administrador após revisão do endereço. Cada MVI sem coordenada recebe um ponto próprio, aproximado pela média das coordenadas
        já conhecidas na mesma rua ou no mesmo bairro e, na falta delas, pelo centro do município; pontos do mesmo lugar ficam lado a lado.
        As demais ocorrências sem coordenada permanecem no centro municipal. Nenhum endereço é enviado a serviço de geocodificação. A
        tendência é exploratória e não prevê casos individuais. Mapa base: © OpenStreetMap contributors; imagem de satélite: © Esri. As
        camadas base recebem apenas a área visível do mapa.
      </p>
    </section>
  )
}
