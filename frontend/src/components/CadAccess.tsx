import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { getCadStatus, submitCadToken } from '../services/api'

const LAST_CPF = 'gtb-v2-last-cad-cpf'

/** Aviso de token ainda válido (24 horas depois de confirmado no CAD). */
export function tokenNote(until?: string | null): string {
  if (!until) return ''
  const moment = new Date(until)
  if (Number.isNaN(moment.getTime())) return ''
  const day = moment.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  const hour = moment.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return `Token do CAD válido até ${day} às ${hour}: para entrar basta o CPF, sem senha nem token.`
}

/** Lê CPF e senha do formulário; devolve erro quando a sessão não está ativa e o CPF é inválido. */
export function readCadAccess(form: HTMLFormElement, sessionActive: boolean): { cpf: string; password: string } | string {
  const data = new FormData(form)
  const cpf = String(data.get('cad-cpf') || '').replace(/\D/g, '')
  const password = String(data.get('cad-password') || '')
  const field = form.elements.namedItem('cad-password')
  if (field instanceof HTMLInputElement) field.value = ''
  if (sessionActive) return { cpf: '', password: '' }
  if (cpf.length !== 11) return 'Informe o CPF da conta do CAD. Se a sessão expirou, informe também a senha.'
  try { localStorage.setItem(LAST_CPF, cpf) } catch { /* armazenamento indisponível */ }
  return { cpf, password }
}

/** Campos de acesso ao CAD; somem quando a sessão já está aberta. Senha e token não são salvos. */
export function CadAccessFields({ sessionActive }: { sessionActive: boolean }) {
  const [lastCpf] = useState(() => { try { return localStorage.getItem(LAST_CPF) || '' } catch { return '' } })
  if (sessionActive) return <p className="success cad-access-note" role="status">Sessão do CAD ativa.</p>
  return <div className="cad-dates cad-access-fields">
    <label>CPF do CAD<input name="cad-cpf" inputMode="numeric" autoComplete="off" maxLength={14} defaultValue={lastCpf} /></label>
    <label>Senha (se a sessão expirou)<input name="cad-password" type="password" autoComplete="off" /></label>
  </div>
}

/** Pedido de token do CAD, mostrado onde a consulta foi iniciada. */
export function CadTokenForm() {
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const [error, setError] = useState('')
  const verify = useMutation({ mutationFn: submitCadToken, onSuccess: () => { setError(''); void status.refetch() }, onError: failure => setError(failure.message) })
  if (status.data?.phase !== 'token') return null
  return <form className="cad-token" onSubmit={event => {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('cad-token') as HTMLInputElement
    const value = input.value.trim(); input.value = ''
    verify.mutate(value)
  }}><label>Token recebido do CAD<input name="cad-token" autoComplete="one-time-code" required /></label>
    <button type="submit" disabled={verify.isPending}>Confirmar token</button>
    {error && <p className="error" role="alert">{error}</p>}</form>
}
