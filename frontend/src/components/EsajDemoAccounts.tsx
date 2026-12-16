import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createEsajDemoAccount, ESAJ_DEMO_URL, listEsajDemoAccounts, removeEsajDemoAccount, resetEsajDemoAccount, type EsajDemoCredential,
} from '../services/api'
import { brDate } from '../services/esaj-tracking'

/** Sugestão de login a partir do nome: primeiro e último nome, sem acento, separados por ponto. */
export function suggestLogin(name: string): string {
  const words = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
  if (!words.length) return ''
  return (words.length > 1 ? `${words[0]}.${words[words.length - 1]}` : words[0]).slice(0, 40)
}

/** Mensagem pronta para enviar a quem vai ver a demonstração. */
export function invitation(credential: EsajDemoCredential): string {
  return [`Olá, ${credential.conta.nome.split(' ')[0]}!`, '',
    'Segue o acesso à demonstração do Acompanhamento Judicial (eSAJ) do 10º BPM. Os dados são fictícios.', '',
    `Endereço: ${ESAJ_DEMO_URL}`, `Login: ${credential.conta.login}`, `Senha: ${credential.senha}`,
    `Válido até ${brDate(credential.conta.validade)}.`].join('\n')
}

const lastAccess = (iso: string) => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Nunca entrou'

/**
 * Contas individuais da demonstração do eSAJ. Cada pessoa recebe login e senha próprios para ver o
 * acompanhamento com dados fictícios; a conta não dá acesso a nenhum dado real do GTB.
 */
export function EsajDemoAccounts() {
  const client = useQueryClient()
  const [name, setName] = useState('')
  const [login, setLogin] = useState('')
  const [loginEdited, setLoginEdited] = useState(false)
  const [days, setDays] = useState(30)
  const [credential, setCredential] = useState<EsajDemoCredential | null>(null)
  const [copied, setCopied] = useState(false)
  const accounts = useQuery({ queryKey: ['esaj-demo-accounts'], queryFn: listEsajDemoAccounts })
  const done = (result: EsajDemoCredential) => {
    setCredential(result)
    setCopied(false)
    void client.invalidateQueries({ queryKey: ['esaj-demo-accounts'] })
  }
  const create = useMutation({
    mutationFn: () => createEsajDemoAccount(name.trim(), login.trim(), days),
    onSuccess: result => { done(result); setName(''); setLogin(''); setLoginEdited(false) },
  })
  const reset = useMutation({ mutationFn: resetEsajDemoAccount, onSuccess: done })
  const remove = useMutation({
    mutationFn: removeEsajDemoAccount,
    onSuccess: () => { setCredential(null); void client.invalidateQueries({ queryKey: ['esaj-demo-accounts'] }) },
  })
  const copy = async () => {
    if (!credential) return
    await navigator.clipboard.writeText(invitation(credential))
    setCopied(true)
  }
  const error = accounts.error || create.error || reset.error || remove.error
  const items = accounts.data?.items || []

  return <div className="esaj-demo-admin">
    <p className="muted">A demonstração é um site à parte, com a aba de acompanhamento, o relatório de prazos e a linha do tempo
      usando <strong>dados fictícios</strong>. Cada pessoa recebe login e senha próprios; a conta não acessa nenhum dado real do GTB.
      Ao vencer a validade, ou ao desativar, o login deixa de funcionar.</p>
    <p className="esaj-demo-link">Endereço da demonstração: <a href={ESAJ_DEMO_URL} target="_blank" rel="noreferrer">{ESAJ_DEMO_URL}</a></p>

    <form className="esaj-filters" onSubmit={event => { event.preventDefault(); create.mutate() }}>
      <label>Nome de quem vai usar<input value={name} maxLength={80} required minLength={3}
        onChange={event => { setName(event.target.value); if (!loginEdited) setLogin(suggestLogin(event.target.value)) }} /></label>
      <label>Login<input value={login} maxLength={40} required pattern="[a-z0-9][a-z0-9._\-]{1,38}[a-z0-9]"
        title="Letras minúsculas, números, ponto, hífen ou sublinhado" onChange={event => { setLogin(event.target.value.toLowerCase()); setLoginEdited(true) }} /></label>
      <label>Validade<select value={days} onChange={event => setDays(Number(event.target.value))}>
        {[1, 7, 15, 30, 60, 90, 180, 365].map(value => <option key={value} value={value}>{value === 1 ? '1 dia' : `${value} dias`}</option>)}</select></label>
      <button type="submit" disabled={create.isPending}>{create.isPending ? 'Criando…' : 'Criar acesso'}</button>
    </form>

    {credential && <div className="esaj-card esaj-demo-credential" role="status">
      <p className="eyebrow">Acesso de {credential.conta.nome}</p>
      <p><strong>Login:</strong> <code>{credential.conta.login}</code> · <strong>Senha:</strong> <code>{credential.senha}</code> · válido até {brDate(credential.conta.validade)}</p>
      <p className="muted">Anote ou envie agora: a senha não fica guardada no GTB. Se perder, gere uma nova senha.</p>
      <div className="import-actions">
        <button type="button" onClick={() => void copy()}>{copied ? 'Mensagem copiada' : 'Copiar mensagem com o acesso'}</button>
        <button type="button" className="secondary" onClick={() => setCredential(null)}>Fechar</button>
      </div>
    </div>}

    {error && <p className="error" role="alert">{error.message}</p>}
    {accounts.isPending ? <p className="muted">Carregando contas…</p> : !items.length ? <p className="empty">Nenhum acesso criado ainda.</p> :
      <div className="table-wrap"><table className="esaj-table">
        <thead><tr><th>Nome</th><th>Login</th><th>Validade</th><th>Último acesso</th><th>Criado</th><th /></tr></thead>
        <tbody>{items.map(item => <tr key={item.uid}>
          <td>{item.nome}</td><td><code>{item.login}</code></td>
          <td>{brDate(item.validade)} {!item.ativa && <span className="esaj-badge">Vencida</span>}</td>
          <td>{lastAccess(item.ultimo_acesso)}</td>
          <td>{new Date(item.criada_em).toLocaleDateString('pt-BR')}<small>{item.criada_por}</small></td>
          <td className="esaj-demo-actions">
            <button type="button" className="secondary" disabled={reset.isPending} onClick={() => reset.mutate(item.uid)}>Nova senha</button>
            <button type="button" className="secondary" disabled={remove.isPending}
              onClick={() => { if (window.confirm(`Desativar o acesso de ${item.nome}? O login deixa de funcionar na hora.`)) remove.mutate(item.uid) }}>Desativar</button>
          </td>
        </tr>)}</tbody>
      </table></div>}
  </div>
}
