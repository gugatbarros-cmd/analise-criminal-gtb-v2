type ScrollWindow = Pick<Window, 'addEventListener' | 'removeEventListener' | 'requestAnimationFrame' | 'cancelAnimationFrame' | 'setTimeout' | 'clearTimeout'>
type ScrollDocument = Pick<Document, 'getElementById' | 'querySelector'>

const userEvents = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const
/** Novas tentativas enquanto o conteúdo acima (filtros, gráficos) termina de carregar e empurra a área. */
const RETRY_MS = [250, 600, 1000]

/**
 * Leva direto à área do item clicado (por exemplo #drogas ou #tco), e não ao início da tela.
 * Sem área com esse id, abre no início do conteúdo. Para de reposicionar assim que o usuário
 * rola, toca, clica ou digita. Devolve a função que cancela as tentativas pendentes.
 */
export function scrollToTarget(target: string, doc: ScrollDocument = document, win: ScrollWindow = window): () => void {
  let stopped = false
  const stop = () => { stopped = true }
  for (const name of userEvents) win.addEventListener(name, stop, { once: true, passive: true })
  const go = () => {
    if (stopped) return
    const destination = target ? doc.getElementById(target) : null
    const anchor = destination || doc.querySelector<HTMLElement>('.legacy-workspace main')
    if (destination) {
      destination.setAttribute('tabindex', '-1')
      destination.focus({ preventScroll: true })
    }
    anchor?.scrollIntoView({ behavior: 'auto', block: 'start' })
  }
  let frame = win.requestAnimationFrame(() => { frame = win.requestAnimationFrame(go) })
  const timers = RETRY_MS.map(ms => win.setTimeout(go, ms))
  return () => {
    stop()
    win.cancelAnimationFrame(frame)
    timers.forEach(timer => win.clearTimeout(timer))
    for (const name of userEvents) win.removeEventListener(name, stop)
  }
}
