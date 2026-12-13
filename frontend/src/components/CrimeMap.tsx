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
  placeFacts,
  CLUSTER_MAX_ZOOM,
  clusterFacts,
  clusterText,
  layerTotals,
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
  const [onlyExact, setOnlyExact] = useState(false)
  const [legendOpen, setLegendOpen] = useState(true)
  const [zoom, setZoom] = useState(0)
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
        map.current.on('zoomend', () => setZoom(map.current?.getZoom() ?? 0))
        setZoom(map.current.getZoom())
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
  // A posição de cada registro é calculada sobre a base inteira, para não mudar quando o filtro muda.
  const placed = useMemo(() => placeFacts(facts, facts), [facts])
  const matchedPoints = useMemo(() => placed.filter(matches), [placed, matches])
  // "Só locais confirmados" esconde os pontos aproximados no mapa, no calor e na relação de locais.
  const points = useMemo(
    () => (onlyExact ? matchedPoints.filter(item => item.precision === 'exact') : matchedPoints),
    [matchedPoints, onlyExact],
  )
  const hiddenApproximate = matchedPoints.reduce((sum, item) => sum + item.count, 0) - points.reduce((sum, item) => sum + item.count, 0)
  // Contagem dos botões: os demais filtros valem, a camada em si não (para mostrar o que se liga).
  const buttonTotals = useMemo(
    () =>
      layerTotals(
        facts.filter(
          item =>
            (!city || item.city === city) &&
            item.date >= start &&
            item.date <= end &&
            (!nature || item.nature === nature) &&
            (!indicator || item.indicators.includes(indicator)),
        ),
      ),
    [facts, city, start, end, nature, indicator],
  )
  const shownTotals = useMemo(() => layerTotals(points), [points])
  const totals = useMemo(() => mapTotals(filtered), [filtered])
  const cadRows = useMemo(() => filtered.filter(item => item.layer === 'cad'), [filtered])
  const locationRows = useMemo(() => [...points].sort((a, b) => b.date.localeCompare(a.date) || a.city.localeCompare(b.city)), [points])
  const precisionCount = (test: (item: PlacedFact) => boolean) => points.filter(test).reduce((sum, item) => sum + item.count, 0)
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
    if (heat && points.length && L.heatLayer) {
      const maximum = Math.max(1, ...points.map(item => item.count))
      L.heatLayer(
        points.map(item => [...item.point, item.count / maximum]),
        {
          radius: 28,
          blur: 22,
          maxZoom: 15,
          minOpacity: 0.3,
          gradient: { 0.2: '#51b9d1', 0.48: '#f2ce64', 0.75: '#f38a52', 1: '#d84657' },
        },
      ).addTo(group)
    }
    // O balão é montado só ao clicar: com milhares de pontos, montar todos de uma vez trava a tela.
    const popupFor = (item: PlacedFact) => () => {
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
        `${item.count} registro(s) · ${exact && item.linked ? 'Local da ocorrência de mesmo número' : precisionLabels[item.precision]}`,
        exact ? '' : 'Posição aproximada, calculada no sistema; não é o local exato do fato.',
      ].filter(Boolean)) {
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
        current.flyTo(item.point, 18, { animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 0.6 })
      })
      popup.append(imagery)
      return popup
    }
    // Abaixo do zoom de rua, pontos próximos viram grupos com o número de registros; o MVI nunca é agrupado.
    const clustering = !heat && zoom < CLUSTER_MAX_ZOOM
    const grouped = clustering
      ? clusterFacts(
          points.filter(item => !isMviLayer(item.layer)),
          point => {
            const pixel = current.project(point, zoom)
            return [pixel.x, pixel.y]
          },
        )
      : { singles: points.filter(item => !isMviLayer(item.layer)), clusters: [] }
    for (const cluster of heat ? [] : grouped.clusters) {
      const layer = mapLayers.find(layer => layer.id === cluster.dominant)!
      const size = Math.round(Math.min(60, 28 + Math.sqrt(cluster.count) * 2.6))
      L.marker(cluster.point, {
        icon: L.divIcon({
          className: 'crime-map-cluster',
          html: `<span style="--cluster-color:${layer.color}">${cluster.count.toLocaleString('pt-BR')}</span>`,
          iconSize: [size, size],
        }),
        title: clusterText(cluster),
      })
        .bindTooltip(clusterText(cluster), { direction: 'top' })
        .on('click', () =>
          current.fitBounds(
            cluster.items.map(item => item.point),
            { padding: [48, 48], maxZoom: CLUSTER_MAX_ZOOM, animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches },
          ),
        )
        .addTo(group)
    }
    const individual = [...grouped.singles, ...points.filter(item => isMviLayer(item.layer))]
    for (const item of heat ? [] : individual) {
      const layer = mapLayers.find(layer => layer.id === item.layer)!
      const exact = item.precision === 'exact'
      const mvi = isMviLayer(item.layer)
      L.circleMarker(item.point, {
        radius: Math.min(mvi ? 14 : 10, (mvi ? 7 : 4.5) + Math.sqrt(item.count) * (mvi ? 2 : 1.4)),
        color: exact ? '#3b2f1e' : '#ffffff',
        weight: mvi ? 2.5 : 1.2,
        dashArray: exact ? undefined : '3 3',
        fillColor: layer.color,
        fillOpacity: exact ? 0.92 : 0.6,
        className: `crime-map-marker${mvi ? ' crime-map-mvi-marker' : ''}${exact ? '' : ' approximate'}`,
      })
        .bindPopup(popupFor(item))
        .bindTooltip(`${layer.label} · ${dateText(item.date)}${exact ? '' : ' · aproximado'}`, { direction: 'top' })
        .on('click', () =>
          current.flyTo(item.point, Math.max(current.getZoom(), exact ? 17 : 16), {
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
  }, [points, heat, mapReady, livePoints, showLive, zoom])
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
            {layer.label} · {buttonTotals[layer.id].toLocaleString('pt-BR')}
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
        <button
          type="button"
          className="heat-toggle"
          aria-pressed={onlyExact}
          onClick={() => setOnlyExact(value => !value)}
          title="Mostra só os registros com a coordenada da ocorrência; esconde os aproximados pela rua, bairro ou município"
        >
          ◉ Só locais confirmados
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
          <div className={`crime-map-legend${legendOpen ? '' : ' closed'}`}>
            <button type="button" aria-expanded={legendOpen} onClick={() => setLegendOpen(value => !value)}>
              Legenda {legendOpen ? '▾' : '▸'}
            </button>
            {legendOpen && (
              <>
                <ul>
                  {mapLayers
                    .filter(layer => layers.includes(layer.id))
                    .map(layer => (
                      <li key={layer.id}>
                        <i style={{ background: layer.color }} />
                        {layer.label}
                        <b>{shownTotals[layer.id].toLocaleString('pt-BR')}</b>
                      </li>
                    ))}
                </ul>
                <ul className="crime-map-legend-symbols">
                  <li>
                    <i className="solid" />
                    Local da ocorrência (coordenada)
                  </li>
                  {!onlyExact && (
                    <li>
                      <i className="dashed" />
                      Aproximado pela rua, bairro ou município
                    </li>
                  )}
                  {!heat && zoom < CLUSTER_MAX_ZOOM && (
                    <li>
                      <i className="group">12</i>
                      Grupo de pontos: clique para aproximar
                    </li>
                  )}
                  <li>
                    <i className="mvi" />
                    MVI: ponto maior, nunca agrupado
                  </li>
                  {liveCad && showLive && (
                    <li>
                      <i style={{ background: LIVE_COLOR }} />
                      CAD hoje (borda amarela: nova)
                    </li>
                  )}
                </ul>
                {onlyExact && hiddenApproximate > 0 && (
                  <small>{hiddenApproximate.toLocaleString('pt-BR')} registro(s) aproximado(s) oculto(s)</small>
                )}
              </>
            )}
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
              <small>{precisionCount(item => item.layer === 'cad' && item.precision === 'exact')} com coordenadas</small>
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
            {precisionCount(item => item.precision === 'exact' && !item.linked)} com coordenada própria ·{' '}
            {precisionCount(item => item.precision === 'exact' && !!item.linked)} pelo local da ocorrência de mesmo número ·{' '}
            {precisionCount(item => item.precision === 'street' || item.precision === 'neighborhood')} aproximado(s) pela rua ou bairro ·{' '}
            {precisionCount(item => item.precision === 'municipality')} no centro do município
          </small>
        </div>
        {locationRows.length > 0 && (
          <div className="crime-map-cad-scroll">
            {locationRows.slice(0, 80).map((item, index) => (
              <article key={`${item.layer}-${item.date}-${item.city}-${index}`}>
                <span className={item.precision === 'exact' ? 'exact' : ''}>
                  {item.precision === 'exact'
                    ? item.linked
                      ? '● Local da ocorrência de mesmo número'
                      : '● Coordenada confirmada'
                    : `◌ ${precisionLabels[item.precision]}`}
                </span>
                <strong>{[item.address || item.street, item.neighborhood].filter(Boolean).join(' · ') || 'Endereço não informado'}</strong>
                <small>
                  {mapLayers.find(layer => layer.id === item.layer)?.label} · {item.city} · {dateText(item.date)} · {item.nature} ·{' '}
                  {item.indicators.join(', ') || 'Sem indicador específico'} · {item.count} registro(s)
                </small>
                <code>
                  {item.precision === 'exact' ? `${item.point[0].toFixed(5)}, ${item.point[1].toFixed(5)}` : 'Ponto aproximado no mapa'}
                </code>
                <button type="button" onClick={() => focusFact(item)}>
                  Ampliar no mapa
                </button>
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
        pelo administrador após revisão do endereço. Drogas, armas e MVI sem coordenada própria usam o local da ocorrência de mesmo número
        na base geral. Cada registro sem coordenada recebe um ponto próprio, aproximado pela média das coordenadas já conhecidas na mesma
        rua ou no mesmo bairro e, na falta delas, pelo centro do município; pontos do mesmo lugar ficam lado a lado. Nenhum endereço é
        enviado a serviço de geocodificação. A tendência é exploratória e não prevê casos individuais. Mapa base: © OpenStreetMap
        contributors; imagem de satélite: © Esri. As camadas base recebem apenas a área visível do mapa.
      </p>
    </section>
  )
}
