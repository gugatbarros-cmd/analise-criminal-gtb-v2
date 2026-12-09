import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getCadLive } from '../services/api'
import {
  alertText,
  freshEntries,
  notificationsSupported,
  playAlertSound,
  readAlertSettings,
  saveAlertSettings,
  unlockAlertSound,
  type AlertSettings,
} from '../services/cad-alerts'
import { SELECTED_KEY } from './CadTicker'

function useAlertSettings(): [AlertSettings, (value: AlertSettings) => void] {
  const [settings, setSettings] = useState(readAlertSettings)
  useEffect(() => {
    const read = () => setSettings(readAlertSettings())
    window.addEventListener('gtb-cad-alerts', read)
    window.addEventListener('storage', read)
    return () => {
      window.removeEventListener('gtb-cad-alerts', read)
      window.removeEventListener('storage', read)
    }
  }, [])
  return [settings, saveAlertSettings]
}

/** Vigia o CAD ao vivo em qualquer tela do aplicativo local e avisa, com som e notificação, cada ocorrência nova. */
export function CadLiveAlerts() {
  const [settings] = useAlertSettings()
  const seen = useRef<Set<string> | null>(null)
  const live = useQuery({
    queryKey: ['cad-live'],
    queryFn: getCadLive,
    refetchInterval: query => (query.state.data?.running ? 3000 : 15000),
  })
  useEffect(() => unlockAlertSound(), [])
  useEffect(() => {
    if (!live.data) return
    const result = freshEntries(live.data.enabled ? seen.current : null, live.data.entries)
    seen.current = result.seen
    if (!result.fresh.length) return
    if (settings.sound) playAlertSound()
    if (settings.notify && notificationsSupported() && Notification.permission === 'granted') {
      const { title, body } = alertText(result.fresh)
      const notice = new Notification(title, { body, tag: 'gtb-cad-live', requireInteraction: false })
      notice.onclick = () => {
        window.focus()
        sessionStorage.setItem(SELECTED_KEY, result.fresh[0].occurrence)
        window.location.hash = 'cad-ao-vivo'
        notice.close()
      }
    }
  }, [live.data, settings.sound, settings.notify])
  return null
}

/** Controles de som e notificação na tela CAD ao vivo. */
export function CadAlertControls() {
  const [settings, save] = useAlertSettings()
  const [permission, setPermission] = useState(() => (notificationsSupported() ? Notification.permission : 'denied'))
  const toggleNotify = async () => {
    if (!settings.notify && notificationsSupported() && Notification.permission === 'default') {
      setPermission(await Notification.requestPermission())
    }
    save({ ...settings, notify: !settings.notify })
  }
  const test = async () => {
    if (settings.sound) playAlertSound()
    if (settings.notify && notificationsSupported()) {
      const granted = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      setPermission(granted)
      if (granted === 'granted') new Notification('GTB · Teste de aviso', { body: 'Assim chegam as ocorrências novas do CAD.', tag: 'gtb-cad-live' })
    }
  }
  return (
    <div className="cad-alert-controls" aria-label="Avisos de ocorrência nova">
      <button type="button" aria-pressed={settings.sound} onClick={() => save({ ...settings, sound: !settings.sound })}>
        {settings.sound ? '🔊 Som ligado' : '🔇 Som desligado'}
      </button>
      <button type="button" aria-pressed={settings.notify} onClick={() => void toggleNotify()} disabled={!notificationsSupported()}>
        {settings.notify ? '🔔 Notificação ligada' : '🔕 Notificação desligada'}
      </button>
      <button type="button" onClick={() => void test()}>
        Testar aviso
      </button>
      {settings.notify && permission === 'denied' && (
        <small className="error">
          O navegador bloqueou as notificações deste endereço. Libere em Configurações do site (cadeado na barra de endereço).
        </small>
      )}
      {settings.notify && permission === 'default' && <small className="muted">Clique em “Testar aviso” e permita as notificações.</small>}
    </div>
  )
}
