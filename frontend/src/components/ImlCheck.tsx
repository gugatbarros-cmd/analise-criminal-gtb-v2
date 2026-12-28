import { Fragment, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cancelCadImport, getCadStatus, getImlCheck, getSummary, logActivity, reviewMviCad, startImlCheck, submitCadToken, type ImlCheckItem, type ImlVerdict } from '../services/api'
import { cadPeriodError } from '../services/cad-period'
import { localToday, periodPresets, periodRange, type PeriodPreset } from '../services/import-helpers'
import { evolutionNoteHtml, evolutionNoteText, evolvedCases } from '../services/evolution-note'
import { printReport } from '../services/report-document'
import { ImlCaseReview } from './ImlCaseReview'
import '../iml-check.css'

function EvolutionNote({ items, start, end }: { items: ImlCheckItem[]; start: string; end: string }) {
  const [hideNames, setHideNames] = useState(true)
  const [copied, setCopied] = useState('')
  const cases = evolvedCases({ items })
  if (!cases.length) return null
  const options = { start, end, issued: localToday(), hideNames }
  const text = evolutionNoteText(cases, options)
  const detail = `Evolução de tentativas · ${cases.length} caso(s) · ${start} a ${end}`
  return <div className="iml-note">
    <div className="section-head"><div><p className="eyebrow">Para divulgação</p><h3>Nota: tentativas que evoluíram para óbito ({cases.length})</h3></div></div>
    <label className="iml-recheck"><input type="checkbox" checked={hideNames} onChange={event => setHideNames(event.target.checked)} /> Identificar vítimas só pelas iniciais</label>
    <pre className="iml-note-text">{text}</pre>
    <div className="import-actions">
      <button type="button" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied('Nota copiada.'); logActivity('report_generated', detail) }, () => setCopied('Não foi possível copiar; selecione o texto acima.')) }}>Copiar nota</button>
      <button type="button" onClick={() => { logActivity('report_printed', detail); void printReport(evolutionNoteHtml(cases, options)).catch(failure => setCopied(failure.message)) }}>Imprimir ou salvar PDF</button>
      <a className="button" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={() => logActivity('whatsapp_shared', detail)}>Enviar pelo WhatsApp</a>
      {copied && <span role="status">{copied}</span>}
    </div>
    {cases.some(item => !item.confirmed) && <small className="muted">Casos pendentes aparecem como "pendente de confirmação" até você confirmar o caso na tabela abaixo.</small>}
  </div>
}

const tone: Record<ImlVerdict, 'alert' | 'warn' | 'ok' | 'neutral'> = {
  tentativa_evoluiu: 'alert', mvi_fora_neac: 'warn', mvi_sem_iml: 'warn', mvi_nao_confirmado: 'alert', ambiguo: 'warn',
  confirmado_manual: 'ok', confirmado: 'ok', confirmado_neac: 'ok', tentativa_sem_obito: 'neutral', pendente: 'neutral',
}
const br = (value?: string | null) => value ? value.split('-').reverse().join('/') : '—'

/** Nota verificável usada ao confirmar uma tentativa como MVI pela revisão já existente. */
export function evidenceNote(item: ImlCheckItem): string {
  const parts: string[] = []
  const match = item.iml?.match
  if (match && match.death) parts.push(`IML ${match.cod_obito || 's/ código'}: óbito em ${br(match.data_obito || match.data_entrada)}${match.tipo_morte ? ` (${match.tipo_morte})` : ''}`)
  if (item.neac) parts.push(`NEAC ${br(item.neac.event_date)} · ${item.neac.category} · ${item.neac.municipality}`)
  return parts.join('; ')
}
export function deathDate(item: ImlCheckItem): string {
  const match = item.iml?.match
  const value = (match?.death && (match.data_obito || match.data_entrada)) || item.neac?.event_date || ''
  return value && value < item.event_date ? item.event_date : value
}

/** Total do MVI CAD do ano da ocorrência, o mesmo número do cartão do dashboard. */
export const countMessage = (year: number, total: number) => `Decisão salva. MVI CAD em ${year}: ${total} vítima${total === 1 ? '' : 's'}.`

function Row({ item, onConfirm, onSaved, busy }: { item: ImlCheckItem; onConfirm: (item: ImlCheckItem) => void; onSaved: (item: ImlCheckItem) => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const match = item.iml?.match
  return <Fragment><tr className={`iml-${tone[item.verdict]}`}>
    <td><strong>{br(item.event_date)}</strong><small>{item.occurrence || 's/ nº'}</small><small>{item.municipality}</small></td>
    <td><strong>{item.victim}</strong><small>{item.age != null ? `${item.age} anos` : 'idade não informada'}</small>
      <small>{item.kind === 'tentativa' ? 'Tentativa' : item.category || 'MVI'}</small></td>
    <td>{item.iml ? <>
      <span>{item.iml.summary}</span>
      {match && <small>{[match.nome, match.mae ? `mãe ${match.mae}` : '', match.cpf ? `CPF ${match.cpf}` : '', match.tipo_entrada].filter(Boolean).join(' · ')}</small>}
      {item.iml.confidence && <small>Confiança {item.iml.confidence}{match?.age_match ? ' · idade confere' : ''}</small>}
      {item.iml.entries.length > 1 && <details><summary>{item.iml.entries.length} entrada(s) com nome compatível</summary><ul>{item.iml.entries.map((entry, index) =>
        <li key={index}>{entry.cod_obito || 's/ código'} · {entry.nome} · {entry.tipo_entrada} · {br(entry.data_obito || entry.data_entrada)}{entry.idade !== '' && entry.idade != null ? ` · ${entry.idade} anos` : ''}{entry.mae ? ` · mãe ${entry.mae}` : ''}{entry.notes?.length ? ` — ${entry.notes.join(', ')}` : ''}</li>)}</ul></details>}
      <small className="muted">Checado em {item.iml.checked_at.slice(0, 16).replace('T', ' ')} por {item.iml.checked_by}</small>
    </> : <span className="muted">Não checado</span>}</td>
    <td>{item.neac ? <><span>{br(item.neac.event_date)} · {item.neac.category}</span>
      <small>{item.neac.municipality}{item.neac.same_city ? '' : ' (município diferente)'}{item.neac.fuzzy_name ? ` · grafia diferente no NEAC: ${item.neac.victim} (conferir)` : item.neac.exact_name ? '' : ' · nome semelhante'}</small></>
      : <span className="muted">Não consta</span>}</td>
    <td><span className={`iml-badge iml-${tone[item.verdict]}`}>{item.verdict_label}</span>
      {item.manual && <small className={item.manual.decision === 'confirmed' ? 'success' : undefined}>{item.manual.decision === 'rejected' ? 'Descartado na conferência'
        : item.kind === 'tentativa' ? 'Já confirmada no MVI' : 'Conferido'} · {item.manual.reviewer}</small>}
      {item.verdict === 'tentativa_evoluiu' && !item.manual && <button type="button" disabled={busy || evidenceNote(item).length < 12} onClick={() => onConfirm(item)}>Confirmar como MVI</button>}
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Fechar conferência' : 'Conferir relato e dados'}</button></td>
  </tr>
  {open && <tr className="iml-case-row"><td colSpan={5}><ImlCaseReview item={item} initialNote={evidenceNote(item)} initialDeathDate={deathDate(item)} onSaved={onSaved} /></td></tr>}
  </Fragment>
}

export function ImlCheck() {
  const queryClient = useQueryClient()
  const cpf = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const token = useRef<HTMLInputElement>(null)
  const initial = periodRange('month', localToday())
  const [startDate, setStartDate] = useState(initial.start)
  const [endDate, setEndDate] = useState(initial.end)
  const [preset, setPreset] = useState<PeriodPreset | ''>('month')
  const [filter, setFilter] = useState<ImlVerdict | 'todos'>('todos')
  const [recheck, setRecheck] = useState(false)
  const [error, setError] = useState('')
  const lastCpf = (() => { try { return localStorage.getItem('gtb-v2-last-cad-cpf') || '' } catch { return '' } })()
  const periodError = cadPeriodError(startDate, endDate)
  const report = useQuery({ queryKey: ['iml-check', startDate, endDate], queryFn: () => getImlCheck(startDate, endDate), enabled: !periodError })
  const status = useQuery({ queryKey: ['cad-status'], queryFn: getCadStatus, refetchInterval: 1500 })
  const running = status.data?.phase === 'checking'
  const wasRunning = useRef(false)
  useEffect(() => {
    if (running) { wasRunning.current = true; void report.refetch() }
    else if (wasRunning.current) { wasRunning.current = false; void report.refetch() }
  }, [running, status.data?.message])
  const start = useMutation({ mutationFn: (args: { cpf: string; password: string }) => startImlCheck(args.cpf, args.password, startDate, endDate, !recheck),
    onSuccess: () => { setError(''); void status.refetch() }, onError: failure => setError(failure.message) })
  const verify = useMutation({ mutationFn: submitCadToken, onSuccess: () => void status.refetch(), onError: failure => setError(failure.message) })
  const cancel = useMutation({ mutationFn: cancelCadImport, onSuccess: () => void status.refetch() })
  const [count, setCount] = useState('')
  const saved = (item: ImlCheckItem) => {
    const year = Number(item.event_date.slice(0, 4))
    setError('')
    setCount('')
    void getSummary(year).then(summary => setCount(countMessage(year, summary.mvi_cad)), () => setCount('Decisão salva. Abra o dashboard para ver o total do MVI CAD.'))
  }
  const confirm = useMutation({
    mutationFn: (item: ImlCheckItem) => reviewMviCad(item.natural_key, item.row_hash, 'confirmed', 'Homicídio doloso', evidenceNote(item), deathDate(item) || undefined),
    onSuccess: (_result, item) => { void queryClient.invalidateQueries(); saved(item) }, onError: failure => setError(failure.message) })
  const busy = start.isPending || (!!status.data && !['idle', 'error', 'complete', 'cancelled', 'ready'].includes(status.data.phase))
  const data = report.data
  const items = (data?.items || []).filter(item => filter === 'todos' || item.verdict === filter)

  return <section className="panel iml-check" aria-labelledby="iml-check-title">
    <div className="section-head"><div><p className="eyebrow">Cruzamento de fontes</p>
      <h2 id="iml-check-title">Checagem de óbitos: MVI CAD × IML × NEAC</h2></div>
      <span>Dados pessoais ficam só neste computador</span></div>
    <p className="muted">Para cada vítima de MVI e de tentativa do MVI CAD, o GTB pesquisa o nome na Pesquisa de Pessoas Integrado do CAD, abre a aba Perícia Oficial (IML) e confere entrada de cadáver, data do óbito e idade. O resultado é cruzado com o NEAC (oficial). Tentativas que evoluíram para óbito aparecem primeiro. A checagem roda sozinha após cada importação do MVI CAD pelo CAD, e as tentativas sem óbito são rechecadas a cada 3 dias por até 180 dias. Nada muda no MVI sem a sua confirmação. Em “Conferir relato e dados” você lê o relato e confirma o óbito à mão, mesmo que o caso ainda não esteja no NEAC.</p>
    <div className="iml-controls">
      <div className="cad-presets">{periodPresets.map(item => <button type="button" key={item.id} className={preset === item.id ? 'chip selected' : 'chip'} aria-pressed={preset === item.id}
        onClick={() => { const range = periodRange(item.id, localToday()); setPreset(item.id); setStartDate(range.start); setEndDate(range.end) }}>{item.label}</button>)}</div>
      <label>Data inicial<input type="date" value={startDate} onChange={event => { setStartDate(event.target.value); setPreset('') }} /></label>
      <label>Data final<input type="date" value={endDate} min={startDate} onChange={event => { setEndDate(event.target.value); setPreset('') }} /></label>
    </div>
    {periodError && <p className="error" role="alert">{periodError}</p>}
    <form className="iml-run" onSubmit={event => {
      event.preventDefault()
      const documentId = (cpf.current?.value || '').replace(/\D/g, '')
      if (!status.data?.session_active && documentId.length !== 11) { setError('Informe o CPF da conta do CAD (e a senha, se a sessão expirou).'); return }
      const value = password.current?.value || ''
      if (password.current) password.current.value = ''
      start.mutate({ cpf: documentId, password: value })
    }}>
      {status.data?.session_active ? <p className="success" role="status">Sessão do CAD ativa.</p>
        : <><label>CPF do CAD<input ref={cpf} inputMode="numeric" autoComplete="off" maxLength={14} defaultValue={lastCpf} /></label>
          <label>Senha (se a sessão expirou)<input ref={password} type="password" autoComplete="off" /></label></>}
      <label className="iml-recheck"><input type="checkbox" checked={recheck} onChange={event => setRecheck(event.target.checked)} /> Rechecar também as já consultadas</label>
      <button type="submit" className="primary" disabled={busy || !!periodError}>Checar no IML pelo CAD</button>
      {running && <button type="button" onClick={() => cancel.mutate()}>Cancelar checagem</button>}
    </form>
    {status.data?.phase === 'token' && <form onSubmit={event => {
      event.preventDefault()
      const value = token.current?.value.trim() || ''
      if (token.current) token.current.value = ''
      verify.mutate(value)
    }}><label>Token recebido do CAD<input ref={token} autoComplete="one-time-code" required /></label>
      <button type="submit" disabled={verify.isPending}>Confirmar token</button></form>}
    {status.data && busy && <div className="cad-progress"><div className="cad-progress-heading"><strong>{status.data.message}</strong><span>{status.data.progress}%</span></div>
      <progress value={status.data.progress} max={100} aria-label="Andamento da checagem IML" /></div>}
    {status.data?.phase === 'complete' && status.data.result?.kind === 'iml' && <p className="success" role="status">{status.data.message}</p>}
    {status.data?.phase === 'error' && <p className="error" role="alert">{status.data.message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {report.isError && <p className="error" role="alert">{report.error.message}</p>}
    {data && <>
      <div className="iml-totals">
        <button type="button" className={filter === 'todos' ? 'chip selected' : 'chip'} onClick={() => setFilter('todos')}>Todas ({data.total}) · {data.checked} checadas</button>
        {(Object.keys(data.verdict_labels) as ImlVerdict[]).filter(name => data.totals[name]).map(name =>
          <button type="button" key={name} className={`chip iml-${tone[name]}${filter === name ? ' selected' : ''}`} onClick={() => setFilter(name)}>{data.verdict_labels[name]} ({data.totals[name]})</button>)}
      </div>
      <EvolutionNote items={data.items} start={startDate} end={endDate} />
      {count && <p className="success iml-count" role="status">{count}</p>}
      {items.length ? <div className="iml-table-wrap"><table className="iml-table">
        <thead><tr><th>Ocorrência</th><th>Vítima (MVI CAD)</th><th>IML (pesquisa integrada)</th><th>NEAC (oficial)</th><th>Conclusão</th></tr></thead>
        <tbody>{items.map(item => <Row key={item.natural_key} item={item} busy={confirm.isPending} onConfirm={value => confirm.mutate(value)} onSaved={saved} />)}</tbody>
      </table></div> : <p className="muted">Nenhuma vítima de MVI ou tentativa no MVI CAD para este filtro.</p>}
      {data.neac_only.length > 0 && <div className="iml-neac-only"><h3>No NEAC, sem correspondência no MVI CAD ({data.neac_only.length})</h3>
        <p className="muted">Óbitos oficiais do período sem vítima compatível no MVI CAD (nome, data e idade). Confira se a ocorrência foi registrada no CAD com outra natureza ou grafia.</p>
        <ul>{data.neac_only.map(row => <li key={row.natural_key}>{br(row.event_date)} · {row.victim}{row.age != null ? ` (${row.age})` : ''} · {row.category} · {row.municipality}{row.occurrence ? ` · ocorrência ${row.occurrence}` : ''}</li>)}</ul></div>}
    </>}
  </section>
}
