/** Carrega uma única vez o Leaflet empacotado com o sistema (sem CDN). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Leaflet = any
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

export function leaflet(): Promise<Leaflet> {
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

/** Ruas do OpenStreetMap: baixa só as imagens da área visível; nenhum dado do registro é enviado. */
export function streetLayer(L: Leaflet) {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  })
}
export function satelliteLayer(L: Leaflet) {
  return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
  })
}
/** Nomes de ruas, estradas e localidades para sobrepor à foto de satélite (fundo transparente). */
export function labelLayers(L: Leaflet) {
  const reference = (name: string) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Reference/${name}/MapServer/tile/{z}/{y}/{x}`, {
    maxZoom: 19,
    attribution: 'Rótulos &copy; Esri',
  })
  return L.layerGroup([reference('World_Transportation'), reference('World_Boundaries_and_Places')])
}
