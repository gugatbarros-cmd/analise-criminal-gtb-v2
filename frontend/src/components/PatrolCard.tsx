import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getInsightsDataset } from '../services/api'
import { leaflet, satelliteLayer, streetLayer, type Leaflet } from '../services/leaflet-loader'
import {
  activities, buildPlan, cardFacts, cityCenter, defaultWeights, hourProfile, hourText, patrolTeams, planNumbers, rankPlaces,
  SLOTS, slotHour, slotRangeText, teamDefaultCities, weekdayNames, weekdayOf, weightCategories,
  type ActivityId, type Place, type PlanRow, type Weights,
} from '../services/patrol-card-model'
import { bpmCities } from '../services/report-model'
import '../patrol-card.css'

type CardState = { cities: string[]; blockSize: number; restBlocks: number; rangeDays: number; sameWeekday: boolean; rows: PlanRow[] | null; notes: string }
const STORE = 'gtb-cartao-programa:v1'
const WEIGHTS = `${STORE}:pesos`
const CUSTOM = '__outro'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Maceio' }).format(new Date())
const addDays = (day: string, days: number) => { const date = new Date(day + 'T12:00:00Z'); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10) }
const dateText = (day: string) => day.split('-').reverse().join('/')
const fmt = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
const read = <T,>(key: string): T | null => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null } catch { return null } }
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* armazenamento cheio ou bloqueado */ } }
const defaultCard = (team: string): CardState => ({ cities: teamDefaultCities(team), blockSize: 2, restBlocks: 2, rangeDays: 90, sameWeekday: false, rows: null, notes: '' })
const placeLabel = (place: Place, manyCities: boolean) => manyCities ? `${place.neighborhood} (${place.city})` : place.neighborhood
const short = (text: string, size = 42) => text.length > size ? `${text.slice(0, size - 1).trimEnd()}…` : text
/** Verde-claro (pouca ocorrência) → amarelo → vermelho (muita ocorrência). */
const heatColor = (level: number) => level <= 0 ? '#eef5f2' : `hsl(${Math.round(120 - 120 * Math.min(1, level))} ${Math.round(55 + 20 * level)}% ${Math.round(88 - 40 * level)}%)`
const activityLabel = (id: ActivityId) => activities.find(item => item.id === id)?.label || id

export function PatrolCard() {
  const query = useQuery({ queryKey: ['insights-dataset'], queryFn: getInsightsDataset, staleTime: 60000 })
  const [team, setTeam] = useState(patrolTeams[0])
  const [date, setDate] = useState(today)
  const [card, setCard] = useState<CardState>(() => read<CardState>(`${STORE}:${patrolTeams[0]}:${today()}`) ?? defaultCard(patrolTeams[0]))
  const [weights, setWeights] = useState<Weights>(() => ({ ...defaultWeights, ...read<Partial<Weights>>(WEIGHTS) }))
  const [selected, setSelected] = useState<number | null>(null)
  const [satellite, setSatellite] = useState(false)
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

  const rows = query.data?.rows
  const hasData = !!query.data
  const latest = useMemo(() => (rows || []).reduce((max, row) => row.source === 'ocorrencias' && row.date > max ? row.date : max, ''), [rows])
  const end = latest && latest < date ? latest : addDays(date, -1)
  const start = addDays(end, -(card.rangeDays - 1))
  const facts = useMemo(() => rows ? cardFacts(rows, weights, { cities: card.cities, start, end, weekday: card.sameWeekday ? weekdayOf(date) : null }) : [],
    [rows, weights, card.cities, start, end, card.sameWeekday, date])
  const profile = useMemo(() => hourProfile(facts), [facts])
  const places = useMemo(() => rankPlaces(facts), [facts])
  const suggestion = useMemo(() => buildPlan(places, profile, card.blockSize, card.restBlocks), [places, profile, card.blockSize, card.restBlocks])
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

  const update = (patch: Partial<CardState>) => setCard(current => ({ ...current, ...patch }))
  const editRow = (index: number, patch: Partial<PlanRow>) => setCard(current => ({ ...current, rows: (current.rows ?? suggestion).map((row, i) => i === index ? { ...row, ...patch } : row) }))
  const toggleBlock = (index: number) => {
    const row = plan[index]
    if (row.activity === 'descanso') editRow(index, { activity: 'patrulha', placeId: row.placeId || suggestion[index]?.placeId || places[0]?.id || '' })
    else editRow(index, { activity: 'descanso', placeId: '', custom: '' })
  }
  const current = selected !== null ? plan[selected] : undefined
  const assignPlace = (placeId: string) => {
    if (selected === null || !current) return
    editRow(selected, { placeId, custom: '', activity: current.activity === 'descanso' ? 'patrulha' : current.activity })
  }
  const changeTeam = (value: string) => setTeam(value)

  // ---------- mapa ----------
  const canvas = useRef<HTMLDivElement>(null)
  const map = useRef<any>(null)
  const lib = useRef<Leaflet>(null)
  const overlay = useRef<any>(null)
  const bases = useRef<{ streets: any; satellite: any } | null>(null)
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
      bases.current = { streets: streetLayer(L), satellite: satelliteLayer(L) }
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
    const [show, hide] = satellite ? [bases.current.satellite, bases.current.streets] : [bases.current.streets, bases.current.satellite]
    map.current.removeLayer(hide); show.addTo(map.current)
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
    const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
    const blocksOf = (id: string) => plan.filter(row => row.placeId === id && row.activity !== 'descanso').map(row => slotRangeText(row.start, row.size))
    const info = (place: Place) => `<strong>${escape(placeLabel(place, true))}</strong><br>Peso ${fmt(place.score)} · ${place.count} ocorrência(s)`
      + (place.streets.length ? `<small>Ruas: ${place.streets.map(street => escape(street.name)).join('; ')}</small>` : '')
      + (place.natures.length ? `<small>Mais comuns: ${place.natures.map(item => `${escape(item.name)} (${item.count})`).join('; ')}</small>` : '')
      + (place.peakSlots.length ? `<small>Horários de pico: ${place.peakSlots.map(slot => hourText(slotHour(slot))).join(', ')}</small>` : '')
    const top = Math.max(1, ...places.map(place => place.score))
    for (const place of places.slice(0, 30)) {
      if (!place.point || numbers.has(place.id)) continue
      L.circleMarker(place.point, { radius: 6 + 14 * Math.sqrt(place.score / top), color: '#f2b84b', weight: 2, fillColor: '#f2b84b', fillOpacity: 0.35 })
        .bindTooltip(escape(placeLabel(place, manyCities)))
        .bindPopup(info(place) + '<small>Selecione um horário no roteiro e clique no ponto para usá-lo.</small>')
        .on('click', () => assignRef.current(place.id))
        .addTo(overlay.current)
    }
    for (const [id, number] of numbers) {
      const place = placeById.get(id)
      if (!place?.point) continue
      L.circle(place.point, { radius: 180, color: '#d93a4a', weight: 1, fillColor: '#d93a4a', fillOpacity: 0.12, interactive: false }).addTo(overlay.current)
      L.marker(place.point, { icon: L.divIcon({ className: 'patrol-pin', html: `<span>${number}</span>`, iconSize: [34, 34], iconAnchor: [17, 17] }), zIndexOffset: 1000 })
        .bindTooltip(`${number}. ${escape(placeLabel(place, manyCities))}`, { permanent: true, direction: 'auto', offset: [0, 0], className: 'patrol-pin-label' })
        .bindPopup(info(place) + `<small><b>No roteiro:</b> ${blocksOf(id).join(', ')}</small>`)
        .on('click', () => assignRef.current(id))
        .addTo(overlay.current)
    }
    if (lastView.current !== viewKey) { lastView.current = viewKey; fitMap() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, places, numbers, placeById, plan, manyCities, viewKey])

  const print = () => {
    const finish = () => { document.body.classList.remove('printing-patrol-card'); window.removeEventListener('afterprint', finish); map.current?.invalidateSize() }
    document.body.classList.add('printing-patrol-card')
    window.addEventListener('afterprint', finish)
    window.setTimeout(() => { map.current?.invalidateSize(); fitMap() }, 50)
    window.setTimeout(() => window.print(), 1200)
  }

  const shiftLabel = `${dateText(date)} 08h → ${dateText(addDays(date, 1))} 08h`
  const cityLabel = card.cities.length === bpmCities.length ? 'Todo o 10º BPM' : card.cities.join(' / ')
  const restRows = plan.filter(row => row.activity === 'descanso')

  return <section className="patrol-card" id="cartao-programa">
    <header className="patrol-head patrol-no-print">
      <div><p className="eyebrow">Gestão operacional</p><h2>Cartão-programa das guarnições</h2>
        <p>Horários e locais sugeridos pelas ocorrências e pelo peso de cada crime, no serviço das 08h às 08h. Altere o que precisar: o cartão fica salvo neste computador.</p></div>
      <button type="button" className="primary" onClick={print} disabled={!query.data}>Imprimir / salvar PDF</button>
    </header>

    <div className="patrol-print-head">
      <span>POLÍCIA MILITAR DE ALAGOAS · CPRA · 10º BATALHÃO</span>
      <h1>CARTÃO-PROGRAMA · {team}</h1>
      <p><b>Área:</b> {cityLabel} · <b>Serviço:</b> {shiftLabel} ({weekdayNames[weekdayOf(date)]})</p>
    </div>

    <div className="patrol-controls patrol-no-print">
      <label>Guarnição<select value={team} onChange={event => changeTeam(event.target.value)}>{patrolTeams.map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Dia do serviço<input type="date" value={date} onChange={event => event.target.value && setDate(event.target.value)} /></label>
      <label>Base de análise<select value={card.rangeDays} onChange={event => update({ rangeDays: Number(event.target.value), rows: null })}>
        {[30, 60, 90, 180, 365].map(days => <option key={days} value={days}>Últimos {days} dias</option>)}</select></label>
      <label>Blocos do roteiro<select value={card.blockSize} onChange={event => update({ blockSize: Number(event.target.value), rows: null })}>
        {[1, 2, 3, 4].map(size => <option key={size} value={size}>{size} hora{size > 1 ? 's' : ''}</option>)}</select></label>
      <label>Blocos de descanso<select value={card.restBlocks} onChange={event => update({ restBlocks: Number(event.target.value), rows: null })}>
        {[0, 1, 2, 3, 4, 5, 6].map(count => <option key={count} value={count}>{count} ({count * card.blockSize}h)</option>)}</select></label>
      <label className="patrol-check"><input type="checkbox" checked={card.sameWeekday} onChange={event => update({ sameWeekday: event.target.checked, rows: null })} />Só {weekdayNames[weekdayOf(date)]}s</label>
      <fieldset className="patrol-cities"><legend>Cidades da guarnição</legend>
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
            <h3>Risco por hora do serviço <small className="patrol-no-print">clique num horário para alternar patrulha / descanso</small></h3>
            <div className="patrol-strip" style={{ gridTemplateColumns: `repeat(${SLOTS}, 1fr)` }}>
              {profile.score.map((score, slot) => {
                const block = Math.floor(slot / card.blockSize), row = plan[block]
                const level = score / maxScore
                return <button type="button" key={slot} className={`patrol-hour ${row?.activity === 'descanso' ? 'rest' : ''} ${selected === block ? 'selected' : ''}`}
                  style={{ background: heatColor(level), color: level > 0.55 ? '#fff' : '#163a4c' } as CSSProperties} onClick={() => toggleBlock(block)}
                  title={`${hourText(slotHour(slot))}: peso ${fmt(score)} · ${profile.count[slot]} ocorrência(s) · ${row ? activityLabel(row.activity) : ''}`}>
                  <b>{String(slotHour(slot)).padStart(2, '0')}</b><span>{fmt(score)}</span></button>
              })}
            </div>
            <p className="patrol-legend"><i className="low" /> menos ocorrências <i className="mid" /> médio <i className="high" /> mais ocorrências <i className="rest" /> descanso
              {restRows.length > 0 && <> · Descanso: {restRows.map(row => slotRangeText(row.start, row.size)).join(', ')}</>}</p>
          </div>

          <div className="patrol-body">
            <div className="patrol-map-wrap">
              <div className="patrol-map-tools patrol-no-print">
                <button type="button" onClick={fitMap}>Centralizar pontos</button>
                <button type="button" aria-pressed={satellite} onClick={() => setSatellite(value => !value)}>{satellite ? 'Ver ruas' : 'Ver satélite'}</button>
                <span>{!current ? 'Dica: selecione um horário no roteiro e clique num ponto do mapa para trocar o local.' : `Escolha no mapa o local para ${slotRangeText(current.start, current.size)}.`}</span>
              </div>
              <div ref={canvas} className="patrol-map" />
              {mapError && <p className="patrol-map-error">Mapa indisponível. Verifique a conexão para carregar as ruas.</p>}
              <p className="patrol-map-legend"><span className="pin">1</span> ponto do roteiro (raio de ~180 m) <span className="dot" /> outros pontos com ocorrências</p>
            </div>
            <aside className="patrol-places patrol-no-print">
              <h3>Pontos prioritários</h3>
              {places.length === 0 ? <p className="muted">Sem bairros informados no recorte.</p> : <ol>{places.slice(0, 12).map(place => <li key={place.id} className={numbers.has(place.id) ? 'in-plan' : ''}>
                <div><b>{numbers.has(place.id) ? `${numbers.get(place.id)}. ` : ''}{placeLabel(place, manyCities)}</b>
                  <small>Peso {fmt(place.score)} · {place.count} oc. · pico {place.peakSlots.map(slot => hourText(slotHour(slot))).join(', ') || '—'}{place.point ? '' : ' · sem coordenada'}</small></div>
                <button type="button" disabled={!current} onClick={() => assignPlace(place.id)} title="Usar no horário selecionado">Usar</button>
              </li>)}</ol>}
            </aside>
          </div>

          <h3 className="patrol-table-title">Roteiro do serviço</h3>
          <div className="table-scroll"><table className="patrol-table">
            <thead><tr><th>Horário</th><th>Atividade</th><th>Local</th><th>Referência</th><th>Motivo</th><th>Observação</th></tr></thead>
            <tbody>{plan.map((row, index) => {
              const place = placeById.get(row.placeId)
              const number = numbers.get(row.placeId)
              const resting = row.activity === 'descanso' || row.activity === 'refeicao'
              const localText = row.placeId === CUSTOM ? row.custom || 'Outro local' : place ? `${number ? `${number}. ` : ''}${placeLabel(place, manyCities)}` : resting ? 'Base / quartel' : '—'
              return <tr key={row.start} className={`${row.activity} ${selected === index ? 'selected' : ''}`} onClick={() => setSelected(index)}>
                <td className="patrol-time">{slotRangeText(row.start, row.size)}<small>peso {fmt(profile.score.slice(row.start, row.start + row.size).reduce((sum, value) => sum + value, 0))}</small></td>
                <td><select className="screen-only" value={row.activity} onChange={event => editRow(index, { activity: event.target.value as ActivityId })}>
                  {activities.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select><span className="print-only">{activityLabel(row.activity)}</span></td>
                <td><select className="screen-only" value={row.placeId && (placeById.has(row.placeId) || row.placeId === CUSTOM) ? row.placeId : ''} onChange={event => editRow(index, { placeId: event.target.value })}>
                  <option value="">{resting ? 'Base / quartel' : '— escolha —'}</option>
                  {options.map(item => <option key={item.id} value={item.id}>{numbers.get(item.id) ? `${numbers.get(item.id)}. ` : ''}{placeLabel(item, manyCities)} · peso {fmt(item.score)}</option>)}
                  <option value={CUSTOM}>Outro local (digitar)…</option></select>
                  {row.placeId === CUSTOM && <input className="screen-only" value={row.custom} placeholder="Descreva o local" onChange={event => editRow(index, { custom: event.target.value })} />}
                  <span className="print-only">{localText}</span></td>
                <td>{place?.streets.map(street => street.name).join('; ') || ''}</td>
                <td>{place && !resting ? place.natures.map(item => short(item.name.toLowerCase())).join('; ') : resting ? 'Menor movimento de ocorrências' : ''}</td>
                <td><input className="screen-only" value={row.note} placeholder="—" onChange={event => editRow(index, { note: event.target.value })} /><span className="print-only">{row.note}</span></td>
              </tr>
            })}</tbody>
          </table></div>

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
