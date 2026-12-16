import { useState } from 'react'
import { ESAJ_DEMO_URL } from '../services/api'

/** Mensagem pronta para enviar a quem vai ver a demonstração. */
export function invitation(): string {
  return ['Olá!', '',
    'Segue o link da demonstração do Acompanhamento Judicial (eSAJ) do 10º BPM. É só abrir, não precisa de login. Os dados são fictícios.', '',
    ESAJ_DEMO_URL].join('\n')
}

/**
 * Link da demonstração do eSAJ para enviar a pessoas de fora do GTB. A demonstração é aberta, sem login,
 * e usa somente dados fictícios: não dá acesso a nenhum dado real.
 */
export function EsajDemoAccounts() {
  const [copied, setCopied] = useState<'link' | 'mensagem' | ''>('')
  const [error, setError] = useState('')
  const copy = async (kind: 'link' | 'mensagem') => {
    try {
      await navigator.clipboard.writeText(kind === 'link' ? ESAJ_DEMO_URL : invitation())
      setCopied(kind)
      setError('')
    } catch {
      setError('Não foi possível copiar. Selecione o endereço abaixo e copie com Ctrl+C.')
    }
  }

  return <div className="esaj-demo-admin">
    <p className="muted">A demonstração é um site à parte, com a aba de acompanhamento, o relatório de prazos e a linha do tempo
      usando <strong>dados fictícios</strong>. Ela abre direto, sem login: basta enviar o link. Não dá acesso a nenhum dado real do GTB.</p>
    <div className="esaj-card esaj-demo-credential">
      <p className="eyebrow">Link da demonstração</p>
      <p><a href={ESAJ_DEMO_URL} target="_blank" rel="noreferrer"><code>{ESAJ_DEMO_URL}</code></a></p>
      <div className="import-actions">
        <button type="button" onClick={() => void copy('mensagem')}>{copied === 'mensagem' ? 'Mensagem copiada' : 'Copiar mensagem com o link'}</button>
        <button type="button" className="secondary" onClick={() => void copy('link')}>{copied === 'link' ? 'Link copiado' : 'Copiar só o link'}</button>
        <button type="button" className="secondary" onClick={() => window.open(ESAJ_DEMO_URL, '_blank', 'noopener')}>Abrir demonstração</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  </div>
}
