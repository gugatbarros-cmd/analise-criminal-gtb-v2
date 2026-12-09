import type { CadLiveEntry } from './api'

export type AlertSettings = { sound: boolean; notify: boolean }
const STORAGE_KEY = 'gtb-cad-live-alerts'

export function readAlertSettings(): AlertSettings {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return { sound: value.sound !== false, notify: value.notify !== false }
  } catch {
    return { sound: true, notify: true }
  }
}
export function saveAlertSettings(settings: AlertSettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  window.dispatchEvent(new Event('gtb-cad-alerts'))
}

/**
 * Ocorrências novas que ainda não geraram aviso. A primeira leitura só registra o que já existe,
 * para não avisar de uma vez tudo o que estava pendente ao abrir o GTB.
 */
export function freshEntries(seen: Set<string> | null, entries: CadLiveEntry[]): { seen: Set<string>; fresh: CadLiveEntry[] } {
  const current = entries.filter(entry => entry.new)
  if (!seen) return { seen: new Set(current.map(entry => entry.occurrence)), fresh: [] }
  const fresh = current.filter(entry => !seen.has(entry.occurrence))
  return { seen: new Set([...seen, ...fresh.map(entry => entry.occurrence)]), fresh }
}

export function alertText(fresh: CadLiveEntry[]): { title: string; body: string } {
  const title = fresh.length === 1 ? 'GTB · Nova ocorrência no CAD' : `GTB · ${fresh.length} novas ocorrências no CAD`
  const lines = fresh.slice(0, 3).map(entry =>
    [entry.time, entry.nature || 'Natureza não informada', [entry.municipality, entry.neighborhood].filter(Boolean).join(' / ')]
      .filter(Boolean)
      .join(' · '),
  )
  if (fresh.length > 3) lines.push(`e mais ${fresh.length - 3}`)
  return { title, body: lines.join('\n') }
}

let audio: AudioContext | undefined
/** Prepara o som no primeiro clique da página: o navegador só libera áudio após um gesto do usuário. */
export function unlockAlertSound() {
  const unlock = () => {
    try {
      audio ??= new AudioContext()
      void audio.resume()
    } catch {
      /* sem áudio disponível */
    }
  }
  window.addEventListener('pointerdown', unlock, { once: true })
  window.addEventListener('keydown', unlock, { once: true })
}

/** Dois toques curtos gerados no próprio navegador, sem arquivo de áudio. */
export function playAlertSound() {
  try {
    audio ??= new AudioContext()
    void audio.resume()
    const start = audio.currentTime + 0.02
    for (const [offset, frequency] of [[0, 880], [0.22, 1175]] as const) {
      const tone = audio.createOscillator()
      const gain = audio.createGain()
      tone.type = 'sine'
      tone.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start + offset)
      gain.gain.exponentialRampToValueAtTime(0.25, start + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.18)
      tone.connect(gain).connect(audio.destination)
      tone.start(start + offset)
      tone.stop(start + offset + 0.2)
    }
  } catch {
    /* sem áudio disponível */
  }
}

export const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window
