import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelEsaj, closeEsaj, confirmEsajLogin, consultEsaj, getEsajProcess, getEsajProcesses, getEsajStatus, importEsajList,
  logActivity, openEsaj, type EsajFilter, type EsajProcess, type EsajStatus,
} from '../services/api'
import { esajCsv, esajFilters, esajStateLabels, progressPercent, requestLabel } from '../services/esaj'
import '../esaj.css'

function SessionCard({ status, canOperate }: { status?: EsajStatus; canOperate: boolean }) {
  const client = useQueryClient()
  const action = useMutation({
    mutationFn: (run: () => Promise<EsajStatus>) => run(),
    onSuccess: data => client.setQueryData(['esaj-status'], data),
  })
  const phase = status?.phase || 'idle'
  const open = !!status?.session_active
  return <div className="esaj-card">
    <div className="section-head"><div><p className="eyebrow">1. Acesso ao eSAJ (TJAL)</p>
      <h3>{phase === 'ready' || phase === 'reading' ? 'Sessão ativa' : phase === 'login' ? 'Aguardando seu login' : 'Sessão fechada'}</h3></div>
      <span className={`esaj-dot esaj-dot-${phase}`} aria-hidden="true" /></div>
    <p className="muted" role="status">{status?.message || 'Consultando…'}</p>
    {phase === 'login' && <ol className="esaj-steps">
      <li>Use a janela do eSAJ que abriu neste computador.</li>
      <li>Informe login, senha e o token de acesso. O GTB não vê nem guarda esses dados.</li>
      <li>Ao entrar, a sessão fica pronta sozinha. Se não reconhecer, clique em “Já entrei”.</li>
    </ol>}
    {canOperate && <div className="import-actions">
      {!open && <button type="button" onClick={() => action.mutate(openEsaj)} disabled={action.isPending}>Entrar no eSAJ</button>}
      {phase === 'login' && <button type="button" onClick={() => action.mutate(confirmEsajLogin)}>Já entrei</button>}
      {open && <button type="button" className="secondary" onClick={() => action.mutate(closeEsaj)}>Encerrar sessão</button>}
    </div>}
    {action.error && <p className="error" role="alert">{action.error.message}</p>}
  </div>
}

function ProcessDetail({ numero }: { numero: string }) {
  const detail = useQuery({ queryKey: ['esaj-process', numero], queryFn: () => getEsajProcess(numero) })
  if (detail.isPending) return <p className="muted">Carregando movimentações…</p>
  if (detail.error) return <p className="error">{detail.error.message}</p>
  const moves = detail.data.movimentos
  return <div className="esaj-detail">
    <p><strong>Classe:</strong> {detail.data.classe || '—'} · <strong>Assunto:</strong> {detail.data.assunto || '—'} · <strong>Foro/vara:</strong> {[detail.data.foro, detail.data.vara].filter(Boolean).join(' · ') || '—'}</p>
    {detail.data.erro && <p className="error">{detail.data.erro}</p>}
    {moves.length ? <ul className="esaj-moves">{moves.map((move, index) => {
      const hit = detail.data.movimentos_destruicao.some(found => found.data === move.data && found.descricao === move.descricao)
      return <li key={index} className={hit ? 'esaj-hit' : ''}><time>{move.data}</time> {move.descricao}</li>
    })}</ul> : <p className="muted">Sem movimentações lidas.</p>}
  </div>
}

export function EsajProcesses({ canOperate }: { canOperate: boolean }) {
  const client = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [filter, setFilter] = useState<EsajFilter>('com_pedido')
  const [situacao, setSituacao] = useState('')
  const [termInput, setTermInput] = useState('')
  const [term, setTerm] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState('')
  const status = useQuery({
    queryKey: ['esaj-status'], queryFn: getEsajStatus,
    refetchInterval: query => (['opening', 'login', 'reading', 'cancelling'].includes(query.state.data?.phase || '') ? 1500 : 8000),
  })
  const reading = status.data?.phase === 'reading' || status.data?.phase === 'cancelling'
  const list = useQuery({
    queryKey: ['esaj-processes', filter, situacao, term], queryFn: () => getEsajProcesses(filter, situacao, term),
    refetchInterval: reading ? 3000 : false,
  })
  useEffect(() => {
    if (!reading) void client.invalidateQueries({ queryKey: ['esaj-processes'] })
  }, [reading, client])
  const refreshAll = (data?: EsajStatus) => {
    if (data) client.setQueryData(['esaj-status'], data)
    void client.invalidateQueries({ queryKey: ['esaj-processes'] })
  }
  const importer = useMutation({
    mutationFn: () => file ? importEsajList(file) : Promise.reject(new Error('Escolha a planilha XLSX ou CSV com os processos.')),
    onSuccess: () => { setSelected(new Set()); setFile(null); refreshAll() },
  })
  const consult = useMutation({ mutationFn: consultEsaj, onSuccess: data => refreshAll(data) })
  const cancel = useMutation({ mutationFn: cancelEsaj, onSuccess: data => refreshAll(data) })
  const items = useMemo(() => list.data?.items || [], [list.data])
  const withRequest = items.filter(item => item.pedido_destruicao)
  const chosen = items.filter(item => selected.has(item.numero))
  const toggle = (numero: string) => setSelected(current => {
    const next = new Set(current)
    if (next.has(numero)) next.delete(numero)
    else next.add(numero)
    return next
  })
  const exportChosen = (rows: EsajProcess[]) => {
    const blob = new Blob([esajCsv(rows)], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `processos-incineracao-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    logActivity('csv_exported', `eSAJ: ${rows.length} processos com pedido de incineração/destruição`)
  }
  const ready = status.data?.phase === 'ready'
  const summary = list.data

  return <section className="esaj" aria-label="Processos do eSAJ">
    <div className="section-head"><div><p className="eyebrow">Módulo eSAJ · dados somente neste computador</p>
      <h2>Processos com pedido de incineração ou destruição</h2></div></div>
    {!canOperate && <p className="notice">Modo consulta: o login no eSAJ, a importação da lista e a leitura dos processos são feitos no computador onde o GTB está instalado.</p>}

    <div className="esaj-grid">
      <SessionCard status={status.data} canOperate={canOperate} />
      <div className="esaj-card">
        <p className="eyebrow">2. Lista de processos</p>
        <h3>{summary?.file_name || 'Nenhuma lista importada'}</h3>
        {summary?.imported_at && <p className="muted">Importada em {new Date(summary.imported_at).toLocaleString('pt-BR')} por {summary.imported_by}. {summary.total} processos.</p>}
        {canOperate && <>
          <label className="esaj-file">Planilha XLSX ou CSV (o número CNJ pode estar em qualquer coluna)
            <input type="file" accept=".xlsx,.csv" onChange={event => setFile(event.target.files?.[0] || null)} disabled={reading} />
          </label>
          <div className="import-actions">
            <button type="button" onClick={() => importer.mutate()} disabled={!file || importer.isPending || reading}>Importar lista</button>
          </div>
          {importer.error && <p className="error" role="alert">{importer.error.message}</p>}
        </>}
      </div>
      <div className="esaj-card">
        <p className="eyebrow">3. Leitura dos processos</p>
        <h3>{summary ? `${summary.consultados} de ${summary.total} consultados` : '—'}</h3>
        {summary && <p className="muted">{summary.com_pedido} com pedido de incineração ou destruição · {summary.pendentes} aguardando consulta</p>}
        {reading && <div className="esaj-progress" role="progressbar" aria-valuenow={progressPercent(status.data!.done, status.data!.total)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${progressPercent(status.data!.done, status.data!.total)}%` }} /></div>}
        {canOperate && <div className="import-actions">
          {!reading && <>
            <button type="button" onClick={() => consult.mutate(true)} disabled={!ready || !summary?.pendentes}>Consultar pendentes</button>
            <button type="button" className="secondary" onClick={() => consult.mutate(false)} disabled={!ready || !summary?.total}>Reconsultar todos</button>
          </>}
          {reading && <button type="button" className="secondary" onClick={() => cancel.mutate()}>Interromper</button>}
        </div>}
        {!ready && !reading && canOperate && <small className="muted">Entre no eSAJ para liberar a consulta.</small>}
        {(consult.error || cancel.error) && <p className="error" role="alert">{(consult.error || cancel.error)!.message}</p>}
      </div>
    </div>

    <form className="esaj-filters" onSubmit={event => { event.preventDefault(); setTerm(termInput.trim()) }}>
      <label>Filtro<select value={filter} onChange={event => setFilter(event.target.value as EsajFilter)}>
        {esajFilters.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>
      <label>Situação do processo<select value={situacao} onChange={event => setSituacao(event.target.value)}>
        <option value="">Todas</option>
        {summary?.situacoes.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Buscar nas movimentações<input value={termInput} maxLength={120} placeholder="ex.: auto de incineração, laudo, arma" onChange={event => setTermInput(event.target.value)} /></label>
      <button type="submit">Buscar</button>
      {term && <button type="button" className="secondary" onClick={() => { setTerm(''); setTermInput('') }}>Limpar busca</button>}
    </form>

    <div className="import-actions esaj-selection">
      <span>{items.length} processos no filtro · {selected.size} selecionados</span>
      <button type="button" className="secondary" onClick={() => setSelected(new Set(withRequest.map(item => item.numero)))} disabled={!withRequest.length}>Selecionar os com pedido ({withRequest.length})</button>
      <button type="button" className="secondary" onClick={() => setSelected(new Set())} disabled={!selected.size}>Limpar seleção</button>
      <button type="button" onClick={() => exportChosen(chosen)} disabled={!chosen.length}>Exportar selecionados (CSV)</button>
    </div>

    {list.error && <p className="error" role="alert">{list.error.message}</p>}
    {list.isPending ? <p className="muted">Carregando lista…</p> : !items.length ? <p className="empty">Nenhum processo neste filtro.</p> :
      <div className="table-wrap"><table className="esaj-table">
        <thead><tr><th aria-label="Selecionar" /><th>Processo</th><th>Status do processo</th><th>Pedido</th><th>Última movimentação</th><th /></tr></thead>
        <tbody>{items.map(item => <EsajRow key={item.numero} item={item} term={term} checked={selected.has(item.numero)}
          onToggle={() => toggle(item.numero)} open={expanded === item.numero} onOpen={() => setExpanded(expanded === item.numero ? '' : item.numero)} />)}</tbody>
      </table></div>}
  </section>
}

function EsajRow({ item, term, checked, onToggle, open, onOpen }: { item: EsajProcess; term: string; checked: boolean; onToggle: () => void; open: boolean; onOpen: () => void }) {
  const hit = item.movimentos_destruicao[0]
  return <>
    <tr className={item.pedido_destruicao ? 'esaj-row-hit' : ''}>
      <td><input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Selecionar ${item.numero}`} /></td>
      <td><strong>{item.numero}</strong>{item.classe && <small>{item.classe}</small>}</td>
      <td>{item.estado === 'consultado' ? item.situacao : <span className={`esaj-state esaj-state-${item.estado}`}>{esajStateLabels[item.estado]}</span>}
        {item.erro && <small title={item.erro}>{item.erro}</small>}</td>
      <td>{item.pedido_destruicao ? <><span className="esaj-badge">{requestLabel(item)}</span>{hit && <small>{hit.data} · {hit.descricao}</small>}</> : item.estado === 'consultado' ? 'Não identificado' : '—'}</td>
      <td>{item.ultima_movimentacao ? <><time>{item.ultima_movimentacao.data}</time><small>{item.ultima_movimentacao.descricao}</small></> : '—'}
        {term && item.movimentos_termo.length > 0 && <small className="esaj-term">“{term}”: {item.movimentos_termo.length} movimentação(ões)</small>}</td>
      <td><button type="button" className="secondary" onClick={onOpen} disabled={!item.total_movimentos && !item.erro} aria-expanded={open}>{open ? 'Fechar' : 'Movimentações'}</button></td>
    </tr>
    {open && <tr className="esaj-detail-row"><td colSpan={6}><ProcessDetail numero={item.numero} /></td></tr>}
  </>
}
