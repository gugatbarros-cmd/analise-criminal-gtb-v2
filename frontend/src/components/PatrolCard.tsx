import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset } from '../services/api'
import { labelLayers, leaflet, satelliteLayer, streetLayer, type Leaflet } from '../services/leaflet-loader'
import {
  activities, buildPlan, cardFacts, cityCenter, defaultRules, defaultWeights, isStreet, longStreetRuns, rangeScore, rangeText, hourProfile, hourText, needLevel, needLevels, patrolTeams, planNumbers, rankPlaces,
  SLOTS, slotHour, movePlanRow, slotNatures, teamDefaultCities, weekdayNames, weekdayOf, weightCategories,
  type ActivityId, type MealId, type Place, type PlanRow, type ShiftRules, type Weights,
} from '../services/patrol-card-model'
import { bpmCities } from '../services/report-model'
import { teamCity } from '../services/team-areas'
import '../patrol-card.css'

type CardState = { cities: string[]; rangeDays: number; sameWeekday: boolean; rows: PlanRow[] | null; notes: string }
const STORE = 'gtb-cartao-programa:v2'
const WEIGHTS = `${STORE}:pesos`
const OPTIONS = `${STORE}:opcoes`
const RULES = `${STORE}:regras`
const mealLabels: Record<MealId, string> = { almoco: 'Almoço', lanche: 'Lanche da tarde', jantar: 'Jantar' }
const minutesText = (minutes: number) => minutes % 60 ? (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h${minutes % 60}`) : `${minutes / 60}h`
type ViewOptions = { showNatures: boolean; showPhotos: boolean; satellite: boolean }
const ROW_DRAG = 'application/x-gtb-horario'
const PLACE_DRAG = 'application/x-gtb-local'
const CUSTOM = '__outro'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Maceio' }).format(new Date())
const addDays = (day: string, days: number) => { const date = new Date(day + 'T12:00:00Z'); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10) }
const dateText = (day: string) => day.split('-').reverse().join('/')
const read = <T,>(key: string): T | null => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null } catch { return null } }
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* armazenamento cheio ou bloqueado */ } }
const defaultCard = (team: string): CardState => ({ cities: teamDefaultCities(team), rangeDays: 90, sameWeekday: false, rows: null, notes: '' })
const placeLabel = (place: Place, manyCities: boolean) => manyCities ? `${place.neighborhood} (${place.city})` : place.neighborhood
const short = (text: string, size = 42) => text.length > size ? `${text.slice(0, size - 1).trimEnd()}…` : text
/** Verde-claro (pouca ocorrência) → amarelo → vermelho (muita ocorrência). */
const heatColor = (level: number) => level <= 0 ? '#eef5f2' : `hsl(${Math.round(120 - 120 * Math.min(1, level))} ${Math.round(55 + 20 * level)}% ${Math.round(88 - 40 * level)}%)`
const activityLabel = (id: ActivityId) => activities.find(item => item.id === id)?.label || id
const teamLabel = (team: string) => `${team} · ${teamCity(team)}`
const textOn = (level: number) => level > 0.55 ? '#fff' : '#163a4c'
const natureText = (items: { name: string; count: number }[]) => items.map(item => `${short(item.name.toLowerCase(), 34)} (${item.count})`).join('; ')
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
/** Pino numerado na cor da necessidade de patrulhamento do local. */
const pinIcon = (L: Leaflet, number: number, level: number) => L.divIcon({ className: 'patrol-pin',
  html: `<span style="background:${heatColor(level)};color:${textOn(level)}">${number}</span>`, iconSize: [34, 34], iconAnchor: [17, 17] })
const legendLevels = [0.12, 0.38, 0.62, 0.9]
function NeedLegend() {
  return <span className="patrol-need-legend"><b>Necessidade de patrulhamento:</b>
    {needLevels.map((label, index) => <span key={label}><i style={{ background: heatColor(legendLevels[index]) }} />{label}</span>)}</span>
}

/** Foto (satélite com nomes de ruas) ou mapa de ruas de um ponto do roteiro, sem interação, para o papel. */
function AreaPhoto({ place, number, level, satellite, manyCities, natures }: { place: Place; number: number; level: number; satellite: boolean; manyCities: boolean; natures: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [lat, lng] = place.point ?? [0, 0]
  useEffect(() => {
    let cancelled = false, view: any, resize: ResizeObserver | undefined
    leaflet().then(L => {
      if (cancelled || !box.current) return
      view = L.map(box.current, { zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false })
      view.attributionControl.setPrefix(false)
      if (satellite) { satelliteLayer(L).addTo(view); labelLayers(L).addTo(view) } else streetLayer(L).addTo(view)
      L.circle([lat, lng], { radius: 180, color: '#0b2741', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(view)
      L.marker([lat, lng], { icon: pinIcon(L, number, level), interactive: false }).addTo(view)
      view.setView([lat, lng], 17)
      resize = new ResizeObserver(() => { view.invalidateSize(); view.setView([lat, lng], 17) })
      resize.observe(box.current)
    }).catch(() => undefined)
    return () => { cancelled = true; resize?.disconnect(); view?.remove() }
  }, [lat, lng, number, level, satellite])
  return <figure className="patrol-photo">
    <div ref={box} className="patrol-photo-map" />
    <figcaption><b><span className="patrol-photo-number" style={{ background: heatColor(level), color: textOn(level) }}>{number}</span>{placeLabel(place, manyCities)}</b>
      <small>Necessidade {needLevel(level).toLowerCase()}{place.streets.length ? ` · Ruas: ${place.streets.map(street => street.name).join('; ')}` : ''}</small>
      {natures && <small>Ocorrências frequentes: {natures}</small>}</figcaption>
  </figure>
}

export function PatrolCard() {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const [team, setTeam] = useState(patrolTeams[0])
  const [date, setDate] = useState(today)
  const [card, setCard] = useState<CardState>(() => read<CardState>(`${STORE}:${patrolTeams[0]}:${today()}`) ?? defaultCard(patrolTeams[0]))
  const [weights, setWeights] = useState<Weights>(() => ({ ...defaultWeights, ...read<Partial<Weights>>(WEIGHTS) }))
  const [rules, setRules] = useState<ShiftRules>(() => ({ ...defaultRules, ...read<Partial<ShiftRules>>(RULES) }))
  const [selected, setSelected] = useState<number | null>(null)
  const [view, setView] = useState<ViewOptions>(() => ({ showNatures: false, showPhotos: false, satellite: false, ...read<Partial<ViewOptions>>(OPTIONS) }))
  const satellite = view.satellite
  const setOption = (patch: Partial<ViewOptions>) => setView(current => ({ ...current, ...patch }))
  const [dragOver, setDragOver] = useState<number | null>(null)
  const loadedKey = useRef(`${patrolTeams[0]}:${today()}`)

  // Troca de guarnição ou de dia: abre o cartão salvo ou começa uma sugestão nova.
  useEffect(() => {
    const key = `${team}:${date}`
    if (loadedKey.current === key) return
    loadedKey.current = key
    setCard(read<CardState>(`${STORE}:${key}`) ?? defaultCard(team))
    setSelected(null)
  }, [team, date])
  useEffect(() => write(`${STORE}:${team}:${date}`, card), [card, team, date])
  useEffect(() => write(WEIGHTS, weights), [weights])
  useEffect(() => write(OPTIONS, view), [view])
  useEffect(() => write(RULES, rules), [rules])

  const rows = query.data?.rows
  const hasData = !!query.data
  const latest = useMemo(() => (rows || []).reduce((max, row) => row.source === 'ocorrencias' && row.date > max ? row.date : max, ''), [rows])
  const end = latest && latest < date ? latest : addDays(date, -1)
  const start = addDays(end, -(card.rangeDays - 1))
  const facts = useMemo(() => rows ? cardFacts(rows, weights, { cities: card.cities, start, end, weekday: card.sameWeekday ? weekdayOf(date) : null }) : [],
    [rows, weights, card.cities, start, end, card.sameWeekday, date])
  const profile = useMemo(() => hourProfile(facts), [facts])
  const places = useMemo(() => rankPlaces(facts), [facts])
  const suggestion = useMemo(() => buildPlan(places, profile, rules), [places, profile, rules])
  const plan = card.rows ?? suggestion
  const numbers = useMemo(() => planNumbers(plan), [plan])
  const placeById = useMemo(() => new Map(places.map(place => [place.id, place])), [places])
  const manyCities = card.cities.length > 1
  const options = useMemo(() => {
    const top = places.slice(0, 25)
    for (const row of plan) { const place = placeById.get(row.placeId); if (place && !top.includes(place)) top.push(place) }
    return top
  }, [places, plan, placeById])
  const maxScore = Math.max(1, ...profile.score)
  /** Necessidade do horário: peso médio por hora do trecho, comparado à hora mais crítica do serviço. */
  const rowLevel = (row: PlanRow) => rangeScore(profile.score, row.start, row.size) / (row.size / 60) / maxScore
  const longRuns = longStreetRuns(plan, rules.maxStreet)
  const topPlace = Math.max(1, ...places.map(place => place.score))
  const placeLevel = (place: Place) => place.score / topPlace

  const update = (patch: Partial<CardState>) => setCard(current => ({ ...current, ...patch }))
  const editRow = (index: number, patch: Partial<PlanRow>) => setCard(current => ({ ...current, rows: (current.rows ?? suggestion).map((row, i) => i === index ? { ...row, ...patch } : row) }))
  const bestPlace = (row: PlanRow) => [...places].sort((a, b) => rangeScore(b.bySlot, row.start, row.size) - rangeScore(a.bySlot, row.start, row.size))[0]?.id || ''
  const toggleBlock = (index: number) => {
    const row = plan[index]
    if (!row) return
    if (!isStreet(row.activity)) editRow(index, { activity: 'patrulha', placeId: row.placeId || bestPlace(row) })
    else editRow(index, { activity: 'descanso', placeId: '', custom: '' })
  }
  const changeRules = (patch: Partial<ShiftRules>) => { setRules(current => ({ ...current, ...patch })); update({ rows: null }) }
  const changeMeal = (id: MealId, patch: Partial<ShiftRules['meals'][number]>) => changeRules({ meals: rules.meals.map(meal => meal.id === id ? { ...meal, ...patch } : meal) })
  const current = selected !== null ? plan[selected] : undefined
  const assignPlace = (placeId: string) => {
    if (selected === null || !current) return
    editRow(selected, { placeId, custom: '', activity: isStreet(current.activity) ? current.activity : 'patrulha' })
  }
  const changeTeam = (value: string) => setTeam(value)
  /** Arrastar uma linha (ou usar as setas) muda a ordem das atividades; cada uma mantém a sua duração. */
  const moveRow = (from: number, to: number) => {
    if (to < 0 || to >= plan.length || from === to) return
    setCard(current => ({ ...current, rows: movePlanRow(current.rows ?? suggestion, from, to) }))
    setSelected(to)
  }
  const dropOnRow = (index: number, event: React.DragEvent) => {
    event.preventDefault()
    setDragOver(null)
    const from = event.dataTransfer.getData(ROW_DRAG), placeId = event.dataTransfer.getData(PLACE_DRAG)
    if (from !== '') moveRow(Number(from), index)
    else if (placeId) { editRow(index, { placeId, custom: '', activity: isStreet(plan[index].activity) ? plan[index].activity : 'patrulha' }); setSelected(index) }
  }

  // ---------- mapa ----------
  const canvas = useRef<HTMLDivElement>(null)
  const map = useRef<any>(null)
  const lib = useRef<Leaflet>(null)
  const overlay = useRef<any>(null)
  const bases = useRef<{ streets: any; satellite: any; labels: any } | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [mapError, setMapError] = useState(false)
  const assignRef = useRef(assignPlace)
  assignRef.current = assignPlace

  useEffect(() => {
    if (!canvas.current || map.current) return
    let cancelled = false
    let resize: ResizeObserver | undefined
    leaflet().then(L => {
      if (cancelled || !canvas.current) return
      lib.current = L
      map.current = L.map(canvas.current, { zoomControl: true, scrollWheelZoom: true })
      bases.current = { streets: streetLayer(L), satellite: satelliteLayer(L), labels: labelLayers(L) }
      bases.current.streets.addTo(map.current)
      overlay.current = L.layerGroup().addTo(map.current)
      map.current.setView(cityCenter(bpmCities[0]), 14)
      resize = new ResizeObserver(() => map.current?.invalidateSize())
      resize.observe(canvas.current)
      setMapReady(true)
    }).catch(() => setMapError(true))
    return () => { cancelled = true; resize?.disconnect() }
  // O contêiner do mapa só existe depois que as ocorrências chegam.
  }, [hasData])
  useEffect(() => {
    if (!mapReady || !bases.current) return
    const { streets, satellite: photo, labels } = bases.current
    if (satellite) { map.current.removeLayer(streets); photo.addTo(map.current); labels.addTo(map.current) }
    else { map.current.removeLayer(photo); map.current.removeLayer(labels); streets.addTo(map.current) }
  }, [satellite, mapReady])

  const fitMap = () => {
    const L = lib.current
    if (!L || !map.current) return
    const planPoints = [...numbers.keys()].flatMap(id => placeById.get(id)?.point ? [placeById.get(id)!.point!] : [])
    const points = planPoints.length ? planPoints : places.slice(0, 10).flatMap(place => place.point ? [place.point] : [])
    if (points.length > 1) map.current.fitBounds(points, { padding: [70, 70], maxZoom: 16 })
    else if (points.length === 1) map.current.setView(points[0], 16)
    else { const centers = card.cities.flatMap(city => cityCenter(city) ? [cityCenter(city)!] : []); if (centers.length > 1) map.current.fitBounds(centers, { padding: [40, 40] }); else if (centers[0]) map.current.setView(centers[0], 14) }
  }
  const viewKey = `${team}|${date}|${card.cities.join(',')}|${[...numbers.keys()].join(',')}`
  const lastView = useRef('')
  useEffect(() => {
    const L = lib.current
    if (!mapReady || !L || !overlay.current) return
    overlay.current.clearLayers()
    const escape = escapeHtml
    const blocksOf = (id: string) => plan.filter(row => row.placeId === id && isStreet(row.activity)).map(row => rangeText(row.start, row.size))
    const info = (place: Place) => `<strong>${escape(placeLabel(place, true))}</strong><br>Necessidade de patrulhamento: ${needLevel(placeLevel(place)).toLowerCase()}`
      + (place.streets.length ? `<small>Ruas: ${place.streets.map(street => escape(street.name)).join('; ')}</small>` : '')
      + (view.showNatures && place.natures.length ? `<small>Ocorrências frequentes: ${place.natures.map(item => `${escape(item.name)} (${item.count})`).join('; ')}</small>` : '')
      + (place.peakSlots.length ? `<small>Horários de maior necessidade: ${place.peakSlots.map(slot => hourText(slotHour(slot))).join(', ')}</small>` : '')
    for (const place of places.slice(0, 30)) {
      if (!place.point || numbers.has(place.id)) continue
      const color = heatColor(placeLevel(place))
      L.circleMarker(place.point, { radius: 6 + 12 * Math.sqrt(placeLevel(place)), color: '#0b2741', weight: 1.5, fillColor: color, fillOpacity: 0.8 })
        .bindTooltip(escape(placeLabel(place, manyCities)))
        .bindPopup(info(place) + '<small>Selecione um horário no roteiro e clique no ponto para usá-lo.</small>')
        .on('click', () => assignRef.current(place.id))
        .addTo(overlay.current)
    }
    for (const [id, number] of numbers) {
      const place = placeById.get(id)
      if (!place?.point) continue
      const color = heatColor(placeLevel(place))
      L.circle(place.point, { radius: 180, color: '#0b2741', weight: 1.5, dashArray: '5 5', fillColor: color, fillOpacity: 0.25, interactive: false }).addTo(overlay.current)
      L.marker(place.point, { icon: pinIcon(L, number, placeLevel(place)), zIndexOffset: 1000 })
        .bindTooltip(`${number}. ${escape(placeLabel(place, manyCities))}`, { permanent: true, direction: 'auto', offset: [0, 0], className: 'patrol-pin-label' })
        .bindPopup(info(place) + `<small><b>No roteiro:</b> ${blocksOf(id).join(', ')}</small>`)
        .on('click', () => assignRef.current(id))
        .addTo(overlay.current)
    }
    if (lastView.current !== viewKey) { lastView.current = viewKey; fitMap() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, places, numbers, placeById, plan, manyCities, viewKey, view.showNatures])

  const print = () => {
    const finish = () => { document.body.classList.remove('printing-patrol-card'); window.removeEventListener('afterprint', finish); map.current?.invalidateSize() }
    document.body.classList.add('printing-patrol-card')
    window.addEventListener('afterprint', finish)
    window.setTimeout(() => { map.current?.invalidateSize(); fitMap() }, 50)
    window.setTimeout(() => window.print(), view.showPhotos ? 2500 : 1200)
  }

  const shiftLabel = `${dateText(date)} 08h → ${dateText(addDays(date, 1))} 08h`
  const cityLabel = card.cities.length === bpmCities.length ? 'Todo o 10º BPM' : card.cities.join(' / ')
  const restRows = plan.filter(row => !isStreet(row.activity))
  const photoPlaces = [...numbers.entries()].flatMap(([id, number]) => { const place = placeById.get(id); return place ? [{ place, number }] : [] })

  return <section className="patrol-card" id="cartao-programa">
    <header className="patrol-head patrol-no-print">
      <div><p className="eyebrow">Gestão operacional</p><h2>Cartão-programa das guarnições</h2>
        <p>Horários e locais sugeridos pelas ocorrências e pelo peso de cada crime, no serviço das 08h às 08h. Altere o que precisar: o cartão fica salvo neste computador.</p></div>
      <button type="button" className="primary" onClick={print} disabled={!query.data}>Imprimir / salvar PDF</button>
    </header>

    <div className="patrol-print-head">
      <span>POLÍCIA MILITAR DE ALAGOAS · CPRA · 10º BATALHÃO</span>
      <h1>CARTÃO-PROGRAMA · {teamLabel(team)}</h1>
      <p><b>Área:</b> {cityLabel} · <b>Serviço:</b> {shiftLabel} ({weekdayNames[weekdayOf(date)]})</p>
    </div>

    <div className="patrol-controls patrol-no-print">
      <label>Guarnição<select value={team} onChange={event => changeTeam(event.target.value)}>{patrolTeams.map(item => <option key={item} value={item}>{teamLabel(item)}</option>)}</select></label>
      <label>Dia do serviço<input type="date" value={date} onChange={event => event.target.value && setDate(event.target.value)} /></label>
      <label>Base de análise<select value={card.rangeDays} onChange={event => update({ rangeDays: Number(event.target.value), rows: null })}>
        {[30, 60, 90, 180, 365].map(days => <option key={days} value={days}>Últimos {days} dias</option>)}</select></label>
      <label>Blocos de patrulha<select value={rules.blockSize} onChange={event => changeRules({ blockSize: Number(event.target.value) })}>
        {[1, 2, 3, 4].map(size => <option key={size} value={size}>{size} hora{size > 1 ? 's' : ''}</option>)}</select></label>
      <label>Máximo seguido na rua<select value={rules.maxStreet} onChange={event => changeRules({ maxStreet: Number(event.target.value) })}>
        {[180, 240, 300, 360, 420, 480].map(minutes => <option key={minutes} value={minutes}>{minutesText(minutes)}</option>)}</select></label>
      <label>Descanso a cada período<select value={rules.restSize} onChange={event => changeRules({ restSize: Number(event.target.value) })}>
        {[30, 45, 60, 90, 120].map(minutes => <option key={minutes} value={minutes}>{minutesText(minutes)}</option>)}</select></label>
      <label>Descanso extra (menor necessidade)<select value={rules.nightRest} onChange={event => changeRules({ nightRest: Number(event.target.value) })}>
        {[0, 60, 120, 180, 240].map(minutes => <option key={minutes} value={minutes}>{minutes ? minutesText(minutes) : 'Nenhum'}</option>)}</select></label>
      <label className="patrol-check"><input type="checkbox" checked={card.sameWeekday} onChange={event => update({ sameWeekday: event.target.checked, rows: null })} />Só {weekdayNames[weekdayOf(date)]}s</label>
      <fieldset className="patrol-cities patrol-meals"><legend>Refeições e pausas</legend>
        {rules.meals.map(meal => <span key={meal.id} className="patrol-meal">
          <label><input type="checkbox" checked={meal.on} onChange={event => changeMeal(meal.id, { on: event.target.checked })} />{mealLabels[meal.id]}</label>
          <input type="time" step={1800} value={meal.time} disabled={!meal.on} aria-label={`Início do ${mealLabels[meal.id].toLowerCase()}`} onChange={event => event.target.value && changeMeal(meal.id, { time: event.target.value })} />
          <select value={meal.size} disabled={!meal.on} aria-label={`Duração do ${mealLabels[meal.id].toLowerCase()}`} onChange={event => changeMeal(meal.id, { size: Number(event.target.value) })}>
            {[30, 45, 60, 90].map(minutes => <option key={minutes} value={minutes}>{minutesText(minutes)}</option>)}</select></span>)}
        <button type="button" onClick={() => { setRules(defaultRules); update({ rows: null }) }}>Padrão: almoço e jantar 1h, lanche 30 min, até 6h na rua</button>
      </fieldset>
      <fieldset className="patrol-cities patrol-view"><legend>Mostrar no cartão</legend>
        <label><input type="checkbox" checked={view.showNatures} onChange={event => setOption({ showNatures: event.target.checked })} />Ocorrências frequentes nos horários</label>
        <label><input type="checkbox" checked={view.showPhotos} onChange={event => setOption({ showPhotos: event.target.checked })} />Fotos das áreas</label>
        <label><input type="checkbox" checked={view.satellite} onChange={event => setOption({ satellite: event.target.checked })} />Imagem de satélite com nomes das ruas</label>
      </fieldset>
      <fieldset className="patrol-cities"><legend>Cidades da guarnição · escala: {teamLabel(team)}</legend>
        {bpmCities.map(city => <label key={city}><input type="checkbox" checked={card.cities.includes(city)}
          onChange={event => update({ cities: event.target.checked ? [...card.cities, city] : card.cities.filter(item => item !== city), rows: null })} />{city}</label>)}
        <button type="button" onClick={() => update({ cities: teamDefaultCities(team), rows: null })}>Cidades da escala</button>
      </fieldset>
    </div>

    {query.isPending ? <p className="patrol-status" role="status">Carregando ocorrências…</p>
      : query.isError ? <p className="patrol-status error">Não foi possível carregar as ocorrências. {(query.error as Error).message}</p>
        : <>
          <p className="patrol-basis">Base: <b>{facts.length}</b> ocorrência(s) com peso, de {dateText(start)} a {dateText(end)}{card.sameWeekday ? `, só serviços de ${weekdayNames[weekdayOf(date)]}` : ''} · {cityLabel}.
            {facts.length < 30 && <span className="patrol-warning"> Poucos registros: aumente a base de análise antes de confiar na sugestão.</span>}
            {card.rows && <span className="patrol-no-print"> · Cartão editado. <button type="button" className="link" onClick={() => update({ rows: null })}>Gerar sugestão de novo</button></span>}</p>

          <div className="patrol-strip-wrap">
            <h3>Necessidade de patrulhamento por hora <small className="patrol-no-print">clique num horário para alternar patrulha / descanso</small></h3>
            <div className="patrol-strip" style={{ gridTemplateColumns: `repeat(${SLOTS}, 1fr)` }}>
              {profile.score.map((score, slot) => {
                const block = plan.findIndex(item => item.start <= slot * 60 && item.start + item.size > slot * 60), row = plan[block]
                const level = score / maxScore
                return <button type="button" key={slot} className={`patrol-hour ${row && !isStreet(row.activity) ? 'rest' : ''} ${selected === block ? 'selected' : ''}`}
                  style={{ background: heatColor(level), color: textOn(level) } as CSSProperties} onClick={() => toggleBlock(block)}
                  title={`${hourText(slotHour(slot))}: necessidade ${needLevel(level).toLowerCase()} · ${profile.count[slot]} ocorrência(s) · ${row ? activityLabel(row.activity) : ''}`}>
                  <b>{String(slotHour(slot)).padStart(2, '0')}</b><span>{needLevel(level)}</span></button>
              })}
            </div>
            <p className="patrol-legend"><NeedLegend /> <i className="rest" /> pausa (refeição ou descanso)
              {restRows.length > 0 && <> · Pausas: {restRows.map(row => `${activityLabel(row.activity).toLowerCase()} ${rangeText(row.start, row.size)}`).join(', ')}</>}</p>
            {longRuns.length > 0 && <p className="patrol-warning patrol-no-print" role="alert">Atenção: guarnição mais de {minutesText(rules.maxStreet)} seguidas na rua em {longRuns.map(run => rangeText(run.start, run.size)).join(', ')}. Ponha um descanso ou gere a sugestão de novo.</p>}
          </div>

          <div className="patrol-body">
            <div className="patrol-map-wrap">
              <div className="patrol-map-tools patrol-no-print">
                <button type="button" onClick={fitMap}>Centralizar pontos</button>
                <button type="button" aria-pressed={satellite} onClick={() => setOption({ satellite: !satellite })}>{satellite ? 'Ver mapa de ruas' : 'Ver satélite com ruas'}</button>
                <span>{!current ? 'Dica: selecione um horário no roteiro e clique num ponto do mapa para trocar o local.' : `Escolha no mapa o local para ${rangeText(current.start, current.size)}.`}</span>
              </div>
              <div ref={canvas} className="patrol-map" />
              {mapError && <p className="patrol-map-error">Mapa indisponível. Verifique a conexão para carregar as ruas.</p>}
              <p className="patrol-map-legend"><span className="pin">1</span> ponto do roteiro (raio de ~180 m) <span className="dot" /> outras áreas com ocorrências · <NeedLegend /></p>
            </div>
            <aside className="patrol-places patrol-no-print">
              <h3>Pontos prioritários</h3>
              <p className="muted">Arraste uma área até um horário do roteiro.</p>
              {places.length === 0 ? <p className="muted">Sem bairros informados no recorte.</p> : <ol>{places.slice(0, 12).map(place => <li key={place.id} className={numbers.has(place.id) ? 'in-plan' : ''}
                draggable onDragStart={event => { event.dataTransfer.setData(PLACE_DRAG, place.id); event.dataTransfer.effectAllowed = 'copy' }}>
                <i className="patrol-need-dot" style={{ background: heatColor(placeLevel(place)) }} title={`Necessidade ${needLevel(placeLevel(place)).toLowerCase()}`} />
                <div><b>{numbers.has(place.id) ? `${numbers.get(place.id)}. ` : ''}{placeLabel(place, manyCities)}</b>
                  <small>Necessidade {needLevel(placeLevel(place)).toLowerCase()} · maior em {place.peakSlots.map(slot => hourText(slotHour(slot))).join(', ') || '—'}{place.point ? '' : ' · sem coordenada'}</small>
                  {view.showNatures && place.natures.length > 0 && <small>{natureText(place.natures)}</small>}</div>
                <button type="button" disabled={!current} onClick={() => assignPlace(place.id)} title="Usar no horário selecionado">Usar</button>
              </li>)}</ol>}
            </aside>
          </div>

          <h3 className="patrol-table-title">Roteiro do serviço <small className="patrol-no-print">arraste uma linha (ou use as setas) para antecipar ou adiar a atividade; a duração se mantém e os horários se ajustam</small></h3>
          <div className="table-scroll"><table className="patrol-table">
            <thead><tr><th className="patrol-no-print" aria-label="Mover" /><th>Horário</th><th>Necessidade</th><th>Atividade</th><th>Área</th><th>Ruas de referência</th>{view.showNatures && <th>Ocorrências frequentes no horário</th>}<th>Observação</th></tr></thead>
            <tbody>{plan.map((row, index) => {
              const place = placeById.get(row.placeId)
              const number = numbers.get(row.placeId)
              const resting = !isStreet(row.activity)
              const localText = row.placeId === CUSTOM ? row.custom || 'Outro local' : place ? `${number ? `${number}. ` : ''}${placeLabel(place, manyCities)}` : resting ? 'Base / quartel' : '—'
              const level = rowLevel(row)
              return <tr key={index} className={`${row.activity} ${resting ? 'pause' : ''} ${selected === index ? 'selected' : ''} ${dragOver === index ? 'drag-over' : ''}`} onClick={() => setSelected(index)}
                draggable onDragStart={event => { event.dataTransfer.setData(ROW_DRAG, String(index)); event.dataTransfer.effectAllowed = 'move' }}
                onDragOver={event => { event.preventDefault(); if (dragOver !== index) setDragOver(index) }} onDragLeave={() => setDragOver(current => current === index ? null : current)}
                onDragEnd={() => setDragOver(null)} onDrop={event => dropOnRow(index, event)}>
                <td className="patrol-move patrol-no-print"><span className="patrol-grip" title="Arraste para mudar a ordem">⠿</span>
                  <button type="button" aria-label="Antecipar" disabled={index === 0} onClick={event => { event.stopPropagation(); moveRow(index, index - 1) }}>↑</button>
                  <button type="button" aria-label="Adiar" disabled={index === plan.length - 1} onClick={event => { event.stopPropagation(); moveRow(index, index + 1) }}>↓</button></td>
                <td className="patrol-time">{rangeText(row.start, row.size)}<small>{minutesText(row.size)}</small></td>
                <td className="patrol-need" style={{ background: heatColor(level), color: textOn(level) }}>{needLevel(level)}</td>
                <td><select className="screen-only" value={row.activity} onChange={event => editRow(index, { activity: event.target.value as ActivityId })}>
                  {activities.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select><span className="print-only">{activityLabel(row.activity)}</span></td>
                <td><select className="screen-only" value={row.placeId && (placeById.has(row.placeId) || row.placeId === CUSTOM) ? row.placeId : ''} onChange={event => editRow(index, { placeId: event.target.value })}>
                  <option value="">{resting ? 'Base / quartel' : '— escolha —'}</option>
                  {options.map(item => <option key={item.id} value={item.id}>{numbers.get(item.id) ? `${numbers.get(item.id)}. ` : ''}{placeLabel(item, manyCities)}</option>)}
                  <option value={CUSTOM}>Outro local (digitar)…</option></select>
                  {row.placeId === CUSTOM && <input className="screen-only" value={row.custom} placeholder="Descreva o local" onChange={event => editRow(index, { custom: event.target.value })} />}
                  <span className="print-only">{localText}</span></td>
                <td>{place?.streets.map(street => street.name).join('; ') || ''}</td>
                {view.showNatures && <td>{natureText(slotNatures(facts, Math.floor(row.start / 60), Math.ceil((row.start + row.size) / 60) - Math.floor(row.start / 60), place?.id)) || '—'}</td>}
                <td><input className="screen-only" value={row.note} placeholder="—" onChange={event => editRow(index, { note: event.target.value })} /><span className="print-only">{row.note}</span></td>
              </tr>
            })}</tbody>
          </table></div>

          {view.showPhotos && <section className="patrol-photos">
            <h3>Fotos das áreas do roteiro <small className="patrol-no-print">{satellite ? 'satélite com nomes das ruas' : 'mapa de ruas'} · desmarque “Fotos das áreas” para tirar do cartão</small></h3>
            {photoPlaces.length === 0 ? <p className="muted">Nenhuma área no roteiro.</p> : <div className="patrol-photo-grid">
              {photoPlaces.filter(item => item.place.point).map(({ place, number }) => <AreaPhoto key={place.id} place={place} number={number} level={placeLevel(place)}
                satellite={satellite} manyCities={manyCities} natures={view.showNatures ? natureText(place.natures) : ''} />)}
            </div>}
            {photoPlaces.some(item => !item.place.point) && <p className="muted">Sem coordenada para foto: {photoPlaces.filter(item => !item.place.point).map(item => `${item.number}. ${placeLabel(item.place, manyCities)}`).join('; ')}.</p>}
          </section>}

          <label className="patrol-notes"><span>Orientações à guarnição</span>
            <textarea className="screen-only" rows={3} value={card.notes} placeholder="Ex.: atenção à saída das escolas; apoio à feira livre aos sábados." onChange={event => update({ notes: event.target.value })} />
            <span className="print-only">{card.notes || '—'}</span></label>

          <details className="patrol-weights patrol-no-print"><summary>Pesos de cada crime (valem para todos os cartões)</summary>
            <div>{weightCategories.map(item => <label key={item.id}>{item.label}<input type="number" min={0} max={50} value={weights[item.id]}
              onChange={event => setWeights(current => ({ ...current, [item.id]: Math.max(0, Math.min(50, Number(event.target.value) || 0)) }))} /></label>)}</div>
            <button type="button" onClick={() => setWeights(defaultWeights)}>Restaurar pesos padrão</button>
            <p className="muted">Peso 0 tira o crime do cálculo. Mandados, visitas, apoios e abordagens não entram: mostram a ação da polícia, não onde o crime acontece.</p>
          </details>

          <footer className="patrol-print-foot">
            <p>Gerado pelo GTB 2.0 com {facts.length} ocorrência(s) ponderadas de {dateText(start)} a {dateText(end)}. Locais e horários são sugestão analítica; o comandante da guarnição ajusta conforme a situação e as ordens do supervisor.</p>
            <div><span>Comandante da guarnição</span><span>Supervisor</span></div>
          </footer>
        </>}
  </section>
}
