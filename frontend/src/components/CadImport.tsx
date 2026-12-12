import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { cancelCadImport, disconnectCad, getCadStatus, startCadImport, submitCadToken, type CadSource } from '../services/api'
import { cadPeriodError } from '../services/cad-period'
import { tokenNote } from './CadAccess'
import { cadStep, cadSteps, localToday, periodPresets, periodRange, type PeriodPreset } from '../services/import-helpers'

const baseOptions: { id: CadSource; label: string; hint: string }[] = [
  { id: 'ocorrencias', label: 'Ocorrências', hint: 'Consulta com cadastro · base geral' },
  { id: 'drogas', label: 'Drogas', hint: 'Somente titular da ocorrência' },
  { id: 'armas', label: 'Armas', hint: 'Armas por boletim' },
  { id: 'mvi_cad', label: 'MVI CAD', hint: 'Pesquisar pessoas · confirma no IML cada homicídio e tentativa' },
]
const SOURCES_KEY = 'gtb-v2-cad-sources'
function savedSources(): CadSource[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SOURCES_KEY) || '[]')
    const valid = Array.isArray(saved) ? saved.filter(item => baseOptions.some(option => option.id === item)) : []
    return valid.length ? valid : ['ocorrencias']
  } catch { return ['ocorrencias'] }
}

export function CadImport({ onComplete }: { onComplete: () => void }) {
  const cpf = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const token = useRef<HTMLInputElement>(null)
  const startInput = useRef<HTMLInputElement>(null)
  const endInput = useRef<HTMLInputElement>(null)
  const completed = useRef(false)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [localError, setLocalError] = useState('')
  const [dateError, setDateError] = useState('')
  const [chosen, setChosen] = useState<CadSource[]>(savedSources)
  const [preset, setPreset] = useState<PeriodPreset | ''>('')
  const [lastCpf, setLastCpf] = useState(() => { try { return localStorage.getItem('gtb-v2-last-cad-cpf') || '' } catch { return '' } })
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const start = useMutation({ mutationFn: ({ cpf, password, first, last, sources }: { cpf: string; password: string; first: string; last: string; sources: CadSource[] }) =>
    startCadImport(cpf, password, first, last, sources), onSuccess: () => { setLocalError(''); void status.refetch() },
    onError: error => setLocalError(error.message) })
  const verify = useMutation({ mutationFn: submitCadToken,
    onSuccess: () => { setLocalError(''); void status.refetch() },
    onError: error => setLocalError(error.message) })
  const disconnect = useMutation({ mutationFn: disconnectCad, onSuccess: () => void status.refetch(),
    onError: error => setLocalError(error.message) })
  const cancel = useMutation({ mutationFn: cancelCadImport, onSuccess: () => void status.refetch(),
    onError: error => setLocalError(error.message) })

  useEffect(() => {
    if (status.data?.phase === 'complete' && !completed.current) {
      completed.current = true
      onComplete()
    }
    if (['opening', 'filtering'].includes(status.data?.phase || '')) completed.current = false
  }, [status.data?.phase, onComplete])

  const busy = start.isPending || verify.isPending ||
    !!status.data && !['idle', 'error', 'complete', 'cancelled', 'ready'].includes(status.data.phase)
  const canCancel = !!status.data && ['opening', 'token', 'verifying', 'filtering', 'downloading', 'validating', 'checking'].includes(status.data.phase)
  const step = cadStep(status.data?.phase)
  const toggle = (id: CadSource) => {
    const next = chosen.includes(id) ? chosen.filter(item => item !== id) : baseOptions.map(option => option.id).filter(item => item === id || chosen.includes(item))
    setChosen(next)
    try { localStorage.setItem(SOURCES_KEY, JSON.stringify(next)) } catch { /* armazenamento indisponível */ }
  }
  const choosePreset = (id: PeriodPreset) => {
    const range = periodRange(id, localToday())
    setPreset(id); setStartDate(range.start); setEndDate(range.end); setDateError('')
  }

  return <section className="panel cad-import" aria-labelledby="cad-import-title">
    <div className="section-head"><div><p className="eyebrow">Importação automática</p>
      <h2 id="cad-import-title">Importar do CAD</h2></div>
      <span>Senha e token não são salvos</span></div>
    <p className="muted">Marque as bases e o período. O GTB consulta o CAD em segundo plano, baixa cada XLS e importa na base correspondente; quando o CAD pedir, informe o token aqui.</p>
    <ol className="cad-steps" aria-label="Etapas da importação">
      {cadSteps.map((label, index) => <li key={label} className={index < step ? 'done' : index === step && step > 0 ? 'current' : ''}>
        <span>{index < step ? '✓' : index + 1}</span>{label}</li>)}
    </ol>
    <form noValidate onSubmit={event => {
      event.preventDefault()
      const first = startInput.current?.value || ''
      const last = endInput.current?.value || ''
      const invalid = cadPeriodError(first, last)
      setDateError(invalid)
      if (invalid) return
      const sources = baseOptions.map(option => option.id).filter(id => chosen.includes(id))
      if (!sources.length) { setLocalError('Marque pelo menos uma base do CAD.'); return }
      const value = password.current?.value || ''
      const documentId = (cpf.current?.value || '').replace(/\D/g, '')
      if (!status.data?.session_active && documentId.length !== 11) {
        setLocalError('Informe o CPF da última conta do CAD. Se a sessão expirou, informe também a senha.')
        return
      }
      if (documentId.length === 11) {
        setLastCpf(documentId)
        try { localStorage.setItem('gtb-v2-last-cad-cpf', documentId) } catch { /* armazenamento indisponível */ }
      }
      if (password.current) password.current.value = ''
      setLocalError('')
      start.mutate({ cpf: documentId, password: value, first, last, sources })
    }}>
      <fieldset className="cad-bases"><legend>1. Bases para baixar <button type="button" className="link-button" onClick={() => {
        const all = chosen.length === baseOptions.length ? [] : baseOptions.map(option => option.id)
        setChosen(all)
        try { localStorage.setItem(SOURCES_KEY, JSON.stringify(all)) } catch { /* armazenamento indisponível */ }
      }}>{chosen.length === baseOptions.length ? 'Desmarcar todas' : 'Marcar todas'}</button></legend>
        {baseOptions.map(option => <label key={option.id} className={chosen.includes(option.id) ? 'cad-base selected' : 'cad-base'}>
          <input type="checkbox" checked={chosen.includes(option.id)} onChange={() => toggle(option.id)} />
          <strong>{option.label}</strong><small>{option.hint}</small></label>)}
      </fieldset>
      <fieldset className="cad-period"><legend>2. Período</legend>
        <div className="cad-presets">{periodPresets.map(item => <button type="button" key={item.id} className={preset === item.id ? 'chip selected' : 'chip'} aria-pressed={preset === item.id} onClick={() => choosePreset(item.id)}>{item.label}</button>)}</div>
        <div className="cad-dates">
          <label>Data inicial<input ref={startInput} type="date" value={startDate} onChange={event => { setStartDate(event.target.value); setPreset(''); setDateError('') }} onInput={event => { if (event.currentTarget.validity.badInput) setDateError('Confira a data inicial: o dia informado não existe neste mês.') }} aria-invalid={!!dateError} required /></label>
          <label>Data final<input ref={endInput} type="date" value={endDate} min={startDate} onChange={event => { setEndDate(event.target.value); setPreset(''); setDateError('') }} onInput={event => { if (event.currentTarget.validity.badInput) setDateError('Confira a data final: o dia informado não existe neste mês.') }} aria-invalid={!!dateError} required /></label>
        </div>
        {dateError && <p className="error" role="alert">{dateError}</p>}
      </fieldset>
      <fieldset className="cad-access"><legend>3. Acesso ao CAD</legend>
        {!status.data?.session_active && tokenNote(status.data?.token_valid_until) && <p className="success">{tokenNote(status.data?.token_valid_until)}</p>}
        {status.data?.session_active ? <p className="success" role="status">Sessão do CAD ativa. Não é preciso informar CPF nem senha.</p>
          : <div className="cad-dates"><label>CPF do CAD<input ref={cpf} inputMode="numeric" autoComplete="off" maxLength={14} defaultValue={lastCpf} required /></label>
            <label>Senha (se a sessão expirou)<input ref={password} type="password" autoComplete="off" /></label></div>}
      </fieldset>
      <div className="cad-submit"><button type="submit" className="primary" disabled={!!busy}>Consultar e importar</button>
        <small>{chosen.length ? `${chosen.length} base(s): ${baseOptions.filter(option => chosen.includes(option.id)).map(option => option.label).join(', ')}` : 'Nenhuma base marcada'}{startDate && endDate ? ` · ${startDate.split('-').reverse().join('/')} a ${endDate.split('-').reverse().join('/')}` : ''}</small></div>
    </form>
    {status.data?.phase === 'token' && <form onSubmit={event => {
      event.preventDefault()
      const value = token.current?.value.trim() || ''
      if (token.current) token.current.value = ''
      verify.mutate(value)
    }}><label>Token recebido do CAD<input ref={token} autoComplete="one-time-code" required /></label>
      <div className="import-actions"><button type="submit" disabled={verify.isPending}>Confirmar token</button></div></form>}
    {status.data && <p role="status">{status.data.message}</p>}
    {status.data && !['idle', 'error', 'cancelled'].includes(status.data.phase) && <div className="cad-progress">
      <div className="cad-progress-heading"><strong>Andamento da consulta e importação</strong>
        <span>{status.data.progress}%</span></div>
      <progress value={status.data.progress} max={100} aria-label="Andamento da importação do CAD" />
      <small>O percentual avança quando cada etapa é confirmada. A gravação no banco termina em 100%.</small>
    </div>}
    {status.data?.result && !status.data.result.kind && <p className="success" role="status">{status.data.result.repeated ? 'Arquivo já importado.' :
      `Lote concluído: ${status.data.result.inserted} novos, ${status.data.result.updated} atualizados, ${status.data.result.quarantined} em quarentena.`}</p>}
    {status.isError && <p className="error" role="alert">{status.error.message}</p>}
    {localError && <p className="error" role="alert">{localError}</p>}
    <div className="import-actions">
      {canCancel && <button type="button" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Cancelar consulta</button>}
      {(status.data?.session_active || busy) && status.data?.phase !== 'importing' &&
        <button type="button" onClick={() => disconnect.mutate()} disabled={disconnect.isPending || status.data?.phase === 'disconnecting'}>Encerrar sessão do CAD</button>}
    </div>
  </section>
}
