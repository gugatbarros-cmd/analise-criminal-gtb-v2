import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getCadStatus, startCadAuto } from '../services/api'
import { localDay, shouldRunCadAuto } from '../services/cad-auto'
import { pageForTarget } from '../services/pages'
import { CadTokenForm } from './CadAccess'
import '../cad-ticker.css'

const CHECK_MS = 5 * 60 * 1000

function useHashPage(): string {
  const [page, setPage] = useState(() => pageForTarget(window.location.hash.slice(1)))
  useEffect(() => {
    const follow = () => setPage(pageForTarget(window.location.hash.slice(1)))
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  return page
}

/**
 * Ao abrir o sistema confere se o token do CAD ainda vale e, se valer, entra sozinho, liga as
 * ocorrências ao vivo e atualiza as bases do CAD defasadas (o NEAC segue manual). Fora do
 * dashboard, avisa quando o CAD pede um novo token.
 */
export function CadAutoConnect() {
  const client = useQueryClient()
  const page = useHashPage()
  const opening = useRef(true)
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 10000 })
  const statusRef = useRef(status.data)
  statusRef.current = status.data

  useEffect(() => {
    let cancelled = false
    const check = async () => {
      const first = opening.current
      if (first && !statusRef.current) return  // espera a primeira leitura da situação
      opening.current = false
      if (!shouldRunCadAuto(statusRef.current, localDay(), first)) return
      try {
        const result = await startCadAuto()
        if (!cancelled) client.setQueryData(['cad-status'], result)
        void client.invalidateQueries({ queryKey: ['cad-live'] })
      } catch { /* sem permissão ou CAD indisponível: o acesso manual continua no dashboard */ }
    }
    void check()
    const timer = window.setInterval(() => { void check() }, CHECK_MS)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [client, status.isSuccess])

  const data = status.data
  if (!data || page === 'dashboard') return null  // no dashboard o painel “Acesso ao CAD” já abre sozinho
  if (data.phase === 'token') {
    return <div className="cad-auto-notice" role="alert">
      <strong>O CAD pede um novo token.</strong>
      <CadTokenForm />
    </div>
  }
  if (data.login_required) {
    return <div className="cad-auto-notice" role="status">
      <strong>O token do CAD expirou.</strong> Informe CPF e senha no dashboard para receber um novo token e retomar o tempo real.
      <button type="button" onClick={() => { window.location.hash = 'dashboard' }}>Ir ao dashboard</button>
    </div>
  }
  return null
}
