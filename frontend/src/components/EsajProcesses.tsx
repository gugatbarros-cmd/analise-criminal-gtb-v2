import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelEsaj, closeEsaj, consultEsaj, getEsajExport, getEsajProcess, getEsajProcesses, getEsajStatus,
  importEsajList, installEsajExtension, logActivity, openEsaj, openEsajChrome, openEsajDiagnostic, recheckEsaj, openEsajDocument, submitEsajToken,
  type EsajFilter, type EsajListName, type EsajProcess, type EsajStatus,
} from '../services/api'
import { esajCsv, esajFilters, esajStateLabels, progressPercent, requestLabel } from '../services/esaj'
import { esajReport, esajReportHtml, esajWorkbookSheets, listTitles, type Count } from '../services/esaj-report'
import { printReport } from '../services/report-document'
import { loadXlsx } from '../services/report-spreadsheet'
import { APP_VERSION } from '../services/version-update'
import { EsajTracking } from './EsajTracking'
import { EsajDemoAccounts } from './EsajDemoAccounts'
import '../esaj.css'

type Tab = 'acompanhamento' | 'processos' | 'tco' | 'relatorios' | 'exportar' | 'demonstracao'
const tabs: { id: Tab; label: string }[] = [
  { id: 'acompanhamento', label: 'Acompanhamento' }, { id: 'processos', label: 'Processos' }, { id: 'tco', label: 'Painel TCO' },
  { id: 'relatorios', label: 'Relatórios' }, { id: 'exportar', label: 'Exportar Excel e PDF' },
]
const busyPhases = ['opening', 'certificate', 'verifying', 'token', 'reading', 'cancelling']
const CPF_KEY = 'gtb-esaj-cpf'

function SessionCard({ status, canOperate }: { status?: EsajStatus; canOperate: boolean }) {
  const client = useQueryClient()
  const [cpf, setCpf] = useState(() => localStorage.getItem(CPF_KEY) || '')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [shotError, setShotError] = useState('')
  const update = (data: EsajStatus) => client.setQueryData(['esaj-status'], data)
  const login = useMutation({
    mutationFn: () => openEsaj(cpf.replace(/\D/g, ''), password),
    onSuccess: data => { localStorage.setItem(CPF_KEY, cpf.replace(/\D/g, '')); setPassword(''); update(data) },
  })
  const chrome = useMutation({ mutationFn: openEsajChrome, onSuccess: update })
  const recheck = useMutation({ mutationFn: recheckEsaj, onSuccess: update })
  const extension = useMutation({ mutationFn: installEsajExtension })
  const sendToken = useMutation({ mutationFn: () => submitEsajToken(token.trim()), onSuccess: data => { setToken(''); update(data) } })
  const close = useMutation({ mutationFn: closeEsaj, onSuccess: update })
  const phase = status?.phase || 'idle'
  const open = !!status?.session_active
  const error = chrome.error || recheck.error || extension.error || login.error || sendToken.error || close.error
  return <div className="esaj-card esaj-session">
    <div className="section-head"><div><p className="eyebrow">Acesso ao eSAJ (TJAL)</p>
      <h3>{phase === 'ready' || phase === 'reading' ? 'Sessão ativa' : phase === 'token' ? 'Informe o token' : phase === 'certificate' ? 'Entre no eSAJ pelo seu Chrome' : open ? 'Entrando…' : 'Sessão fechada'}</h3></div>
      <span className={`esaj-dot esaj-dot-${phase}`} aria-hidden="true" /></div>
    <p className="muted" role="status">{status?.message || 'Consultando…'}</p>
    {canOperate && <p className={status?.extension ? 'success' : 'muted'}>
      {status?.extension ? 'Extensão GTB eSAJ conectada ao seu Chrome.' : 'Extensão GTB eSAJ não conectada (Chrome fechado ou extensão não instalada).'}</p>}
    {canOperate && !open && <div className="import-actions">
      <button type="button" disabled={chrome.isPending} onClick={() => chrome.mutate()}>Entrar pelo meu Chrome (certificado digital)</button>
      <small className="muted">Usa o seu próprio Google Chrome, com o seu acesso e o Web Signer. Entre no eSAJ como sempre; a extensão GTB eSAJ lê os processos e entrega ao GTB deste computador. O GTB não vê a senha do token.</small>
    </div>}
    {canOperate && phase === 'certificate' && <div className="import-actions">
      <button type="button" className="secondary" disabled={recheck.isPending} onClick={() => recheck.mutate()}>Já entrei no eSAJ</button>
    </div>}
    {canOperate && <details className="esaj-login-cpf" open={!status?.extension && phase === 'certificate'}>
      <summary>Instalar a extensão no Chrome (só na primeira vez)</summary>
      <ol className="esaj-steps">
        <li>Clique em <strong>Preparar a extensão</strong>: o GTB grava a extensão e abre a pasta dela e a página de extensões do Chrome (se não abrir, digite <code>chrome://extensions</code> na barra do Chrome).</li>
        <li>No Chrome, ligue o <strong>Modo do desenvolvedor</strong>, no canto superior direito da página de extensões.</li>
        <li>Clique em <strong>Carregar sem compactação</strong> e escolha a pasta da extensão{extension.data ? <>: <code>{extension.data.path}</code></> : ''}.</li>
        <li>Deixe a extensão <strong>GTB eSAJ</strong> ligada. Ela só abre páginas do eSAJ e só conversa com o GTB deste computador.</li>
      </ol>
      <button type="button" className="secondary" disabled={extension.isPending} onClick={() => extension.mutate()}>Preparar a extensão</button>
    </details>}
    {canOperate && !open && <details className="esaj-login-cpf"><summary>Entrar com CPF e senha</summary>
      <form className="esaj-login" onSubmit={event => { event.preventDefault(); login.mutate() }}>
        <label>CPF<input value={cpf} inputMode="numeric" autoComplete="username" maxLength={14} onChange={event => setCpf(event.target.value)} /></label>
        <label>Senha do eSAJ<input type="password" value={password} autoComplete="current-password" maxLength={200} onChange={event => setPassword(event.target.value)} /></label>
        <button type="submit" disabled={login.isPending || cpf.replace(/\D/g, '').length !== 11 || !password}>Entrar no eSAJ</button>
      </form>
      <small className="muted">CPF, senha e token são usados só para entrar no eSAJ e não ficam gravados no GTB.</small>
    </details>}
    {canOperate && phase === 'token' && <form className="esaj-login" onSubmit={event => { event.preventDefault(); sendToken.mutate() }}>
      <label>Token de acesso<input value={token} autoComplete="one-time-code" maxLength={32} autoFocus onChange={event => setToken(event.target.value)} /></label>
      <button type="submit" disabled={sendToken.isPending || token.trim().length < 4}>Enviar token</button>
    </form>}
    {canOperate && open && <div className="import-actions"><button type="button" className="secondary" onClick={() => close.mutate()}>Encerrar sessão</button></div>}
    {error && <p className="error" role="alert">{error.message}</p>}
    {canOperate && status?.diagnostic && <p className="muted">
      <button type="button" className="secondary" onClick={() => { setShotError(''); void openEsajDiagnostic(status.diagnostic!).catch(failure => setShotError(failure.message)) }}>Ver tela capturada do eSAJ</button>
      {' '}Imagem da última tela do eSAJ na entrada, com os campos apagados, guardada só neste computador.
      {shotError && <span className="error"> {shotError}</span>}</p>}
  </div>
}

function DocumentButtons({ list, item }: { list: EsajListName; item: Pick<EsajProcess, 'numero' | 'pedido_destruicao' | 'documentos'> }) {
  const [error, setError] = useState('')
  const docs = item.documentos || []
  if (!item.pedido_destruicao) return null
  if (!docs.length) return <small className="muted">Sem folha vinculada no eSAJ</small>
  return <span className="esaj-docs">
    {docs.map(doc => <button key={doc.id} type="button" className="secondary" title={doc.descricao}
      onClick={() => { setError(''); void openEsajDocument(list, item.numero, doc.id).catch(failure => setError(failure.message)) }}>
      Folha {doc.data || doc.id}{doc.origem === 'captura' ? ' (captura)' : ''}</button>)}
    {error && <small className="error">{error}</small>}
  </span>
}

function ProcessDetail({ list, numero }: { list: EsajListName; numero: string }) {
  const detail = useQuery({ queryKey: ['esaj-process', list, numero], queryFn: () => getEsajProcess(list, numero) })
  if (detail.isPending) return <p className="muted">Carregando movimentações…</p>
  if (detail.error) return <p className="error">{detail.error.message}</p>
  const moves = detail.data.movimentos
  return <div className="esaj-detail">
    <p><strong>Classe:</strong> {detail.data.classe || '—'} · <strong>Assunto:</strong> {detail.data.assunto || '—'} · <strong>Foro/vara:</strong> {[detail.data.foro, detail.data.vara].filter(Boolean).join(' · ') || '—'}</p>
    <DocumentButtons list={list} item={detail.data} />
    {detail.data.erro && <p className="error">{detail.data.erro}</p>}
    {moves.length ? <ul className="esaj-moves">{moves.map((move, index) => {
      const hit = detail.data.movimentos_destruicao.some(found => found.data === move.data && found.descricao === move.descricao)
      return <li key={index} className={hit ? 'esaj-hit' : ''}><time>{move.data}</time> {move.descricao}</li>
    })}</ul> : <p className="muted">Sem movimentações lidas.</p>}
  </div>
}

function Bars({ title, entries, limit = 12 }: { title: string; entries: Count[]; limit?: number }) {
  const max = Math.max(1, ...entries.map(entry => entry[1]))
  return <div className="esaj-bars"><h4>{title}</h4>
    {entries.length ? entries.slice(0, limit).map(([label, value]) => <div key={label}><span title={label}>{label}</span>
      <i><b style={{ width: `${(value / max) * 100}%` }} /></i><strong>{value}</strong></div>) : <p className="muted">Sem dados.</p>}
  </div>
}

function ListPanel({ list, canOperate, status }: { list: EsajListName; canOperate: boolean; status?: EsajStatus }) {
  const client = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [filter, setFilter] = useState<EsajFilter>(list === 'tco' ? 'todos' : 'com_pedido')
  const [situacao, setSituacao] = useState('')
  const [termInput, setTermInput] = useState('')
  const [term, setTerm] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState('')
  const reading = (status?.phase === 'reading' || status?.phase === 'cancelling') && status.list === list
  const listQuery = useQuery({
    queryKey: ['esaj-processes', list, filter, situacao, term], queryFn: () => getEsajProcesses(list, filter, situacao, term),
    refetchInterval: reading ? 3000 : false,
  })
  useEffect(() => {
    if (!reading) {
      void client.invalidateQueries({ queryKey: ['esaj-processes', list] })
      void client.invalidateQueries({ queryKey: ['esaj-export', list] })
    }
  }, [reading, client, list])
  const refresh = (data?: EsajStatus) => {
    if (data) client.setQueryData(['esaj-status'], data)
    void client.invalidateQueries({ queryKey: ['esaj-processes', list] })
    void client.invalidateQueries({ queryKey: ['esaj-export', list] })
  }
  const importer = useMutation({
    mutationFn: () => file ? importEsajList(list, file) : Promise.reject(new Error('Escolha a planilha XLSX ou CSV com os processos.')),
    onSuccess: () => { setSelected(new Set()); setFile(null); refresh() },
  })
  const consult = useMutation({ mutationFn: (onlyPending: boolean) => consultEsaj(list, onlyPending), onSuccess: data => refresh(data) })
  const cancel = useMutation({ mutationFn: cancelEsaj, onSuccess: data => refresh(data) })
  const items = useMemo(() => listQuery.data?.items || [], [listQuery.data])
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
    link.download = `processos-${list}-selecionados-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    logActivity('csv_exported', `eSAJ (${list}): ${rows.length} processos selecionados`)
  }
  const ready = status?.phase === 'ready'
  const otherReading = (status?.phase === 'reading' || status?.phase === 'cancelling') && status.list !== list
  const summary = listQuery.data

  return <>
    <div className="esaj-grid">
      <div className="esaj-card">
        <p className="eyebrow">Lista {list === 'tco' ? 'de processos de TCO' : 'de processos'}</p>
        <h3>{summary?.file_name || 'Nenhuma lista importada'}</h3>
        {summary?.imported_at && <p className="muted">Importada em {new Date(summary.imported_at).toLocaleString('pt-BR')} por {summary.imported_by}. {summary.total} processos.</p>}
        {canOperate && <>
          <label className="esaj-file">Planilha XLSX ou CSV (o número CNJ pode estar em qualquer coluna; as colunas são mantidas na exportação)
            <input type="file" accept=".xlsx,.csv" onChange={event => setFile(event.target.files?.[0] || null)} disabled={reading} />
          </label>
          <div className="import-actions">
            <button type="button" onClick={() => importer.mutate()} disabled={!file || importer.isPending || reading}>Importar lista</button>
          </div>
          {importer.error && <p className="error" role="alert">{importer.error.message}</p>}
        </>}
      </div>
      <div className="esaj-card">
        <p className="eyebrow">Leitura no eSAJ</p>
        <h3>{summary ? `${summary.consultados} de ${summary.total} consultados` : '—'}</h3>
        {summary && <p className="muted">{list === 'tco' ? `${summary.situacoes.length} situações diferentes` : `${summary.com_pedido} com pedido de incineração ou destruição`} · {summary.pendentes} aguardando consulta</p>}
        {reading && <div className="esaj-progress" role="progressbar" aria-valuenow={progressPercent(status!.done, status!.total)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${progressPercent(status!.done, status!.total)}%` }} /></div>}
        {canOperate && <div className="import-actions">
          {!reading && <>
            <button type="button" onClick={() => consult.mutate(true)} disabled={!ready || !summary?.pendentes}>Consultar pendentes</button>
            <button type="button" className="secondary" onClick={() => consult.mutate(false)} disabled={!ready || !summary?.total}>Reconsultar todos</button>
          </>}
          {reading && <button type="button" className="secondary" onClick={() => cancel.mutate()}>Interromper</button>}
        </div>}
        {otherReading && <small className="muted">Há uma leitura em andamento na outra lista.</small>}
        {!ready && !reading && !otherReading && canOperate && <small className="muted">Entre no eSAJ para liberar a consulta.</small>}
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

    {listQuery.error && <p className="error" role="alert">{listQuery.error.message}</p>}
    {listQuery.isPending ? <p className="muted">Carregando lista…</p> : !items.length ? <p className="empty">Nenhum processo neste filtro.</p> :
      <div className="table-wrap"><table className="esaj-table">
        <thead><tr><th aria-label="Selecionar" /><th>Processo</th><th>Status do processo</th><th>Pedido e folha</th><th>Última movimentação</th><th /></tr></thead>
        <tbody>{items.map(item => <EsajRow key={item.numero} list={list} item={item} term={term} checked={selected.has(item.numero)}
          onToggle={() => toggle(item.numero)} open={expanded === item.numero} onOpen={() => setExpanded(expanded === item.numero ? '' : item.numero)} />)}</tbody>
      </table></div>}
  </>
}

function EsajRow({ list, item, term, checked, onToggle, open, onOpen }: { list: EsajListName; item: EsajProcess; term: string; checked: boolean; onToggle: () => void; open: boolean; onOpen: () => void }) {
  const hit = item.movimentos_destruicao[0]
  return <>
    <tr className={item.pedido_destruicao ? 'esaj-row-hit' : ''}>
      <td><input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Selecionar ${item.numero}`} /></td>
      <td><strong>{item.numero}</strong>{item.classe && <small>{item.classe}</small>}</td>
      <td>{item.estado === 'consultado' ? item.situacao : <span className={`esaj-state esaj-state-${item.estado}`}>{esajStateLabels[item.estado]}</span>}
        {item.erro && <small title={item.erro}>{item.erro}</small>}</td>
      <td>{item.pedido_destruicao ? <><span className="esaj-badge">{requestLabel(item)}</span>{hit && <small>{hit.data} · {hit.descricao}</small>}
        <DocumentButtons list={list} item={item} /></> : item.estado === 'consultado' ? 'Não identificado' : '—'}</td>
      <td>{item.ultima_movimentacao ? <><time>{item.ultima_movimentacao.data}</time><small>{item.ultima_movimentacao.descricao}</small></> : '—'}
        {term && item.movimentos_termo.length > 0 && <small className="esaj-term">“{term}”: {item.movimentos_termo.length} movimentação(ões)</small>}</td>
      <td><button type="button" className="secondary" onClick={onOpen} disabled={!item.total_movimentos && !item.erro} aria-expanded={open}>{open ? 'Fechar' : 'Movimentações'}</button></td>
    </tr>
    {open && <tr className="esaj-detail-row"><td colSpan={6}><ProcessDetail list={list} numero={item.numero} /></td></tr>}
  </>
}

function ListChooser({ value, onChange }: { value: EsajListName; onChange: (list: EsajListName) => void }) {
  return <label>Lista<select value={value} onChange={event => onChange(event.target.value as EsajListName)}>
    <option value="acompanhamento">Acompanhamento (TCO, drogas e materiais)</option><option value="principal">Processos (incineração e destruição)</option><option value="tco">Processos de TCO</option>
  </select></label>
}

function useExport(list: EsajListName, status?: EsajStatus) {
  const reading = status?.phase === 'reading' && status.list === list
  return useQuery({ queryKey: ['esaj-export', list], queryFn: () => getEsajExport(list), refetchInterval: reading ? 5000 : false })
}

function TcoBoard({ status }: { status?: EsajStatus }) {
  const data = useExport('tco', status)
  const report = useMemo(() => esajReport(Object.values(data.data?.processos || {})), [data.data])
  if (!data.data?.total) return null
  return <div className="esaj-board">
    <article><span>Processos de TCO</span><strong>{report.total}</strong></article>
    {report.porSituacao.slice(0, 5).map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}
    <article className="esaj-board-warn"><span>Aguardando consulta ou com falha</span><strong>{report.pendentes + report.falhas}</strong></article>
    <article className="esaj-board-warn"><span>Não encontrados ou restritos</span><strong>{report.naoEncontrados + report.restritos}</strong></article>
  </div>
}

function ReportsPanel({ status }: { status?: EsajStatus }) {
  const [list, setList] = useState<EsajListName>('principal')
  const data = useExport(list, status)
  const report = useMemo(() => esajReport(Object.values(data.data?.processos || {})), [data.data])
  if (data.error) return <p className="error" role="alert">{data.error.message}</p>
  const cards: [string, number][] = [['Processos', report.total], ['Consultados', report.consultados], ['Com pedido', report.comPedido],
    ['Incineração', report.incineracao], ['Destruição', report.destruicao], ['Citam drogas', report.drogas], ['Citam armas', report.armas],
    ['Com folha salva', report.folhas]]
  return <div className="esaj-reports">
    <div className="esaj-filters"><ListChooser value={list} onChange={setList} /></div>
    {data.isPending ? <p className="muted">Montando relatório…</p> : !report.total ? <p className="empty">Importe e consulte uma lista para ver os relatórios.</p> : <>
      <h3>{listTitles[list]}</h3>
      <div className="esaj-board">{cards.map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
      <div className="esaj-report-grid">
        <Bars title="Situação no eSAJ" entries={report.porSituacao} />
        <Bars title="Andamento da consulta" entries={report.porEstado} />
        <Bars title="Varas" entries={report.porVara} />
        <Bars title="Ano do processo" entries={report.porAno} />
      </div>
      <h4>Processos com pedido de incineração ou destruição ({report.comPedido})</h4>
      {report.pedidos.length ? <div className="table-wrap"><table className="esaj-table">
        <thead><tr><th>Processo</th><th>Situação</th><th>Vara</th><th>Pedido</th><th>Movimentação</th><th>Folha</th></tr></thead>
        <tbody>{report.pedidos.map(item => <tr key={item.numero} className="esaj-row-hit">
          <td><strong>{item.numero}</strong></td><td>{item.situacao}</td><td>{item.vara}</td><td>{requestLabel(item)}</td>
          <td><time>{item.movimentos_destruicao[0]?.data}</time><small>{item.movimentos_destruicao[0]?.descricao}</small></td>
          <td><DocumentButtons list={list} item={item} /></td>
        </tr>)}</tbody></table></div> : <p className="muted">Nenhum pedido identificado nesta lista.</p>}
    </>}
  </div>
}

function ExportPanel({ status, username }: { status?: EsajStatus; username?: string }) {
  const [list, setList] = useState<EsajListName>('principal')
  const [author, setAuthor] = useState(username || '')
  const [unit, setUnit] = useState('10º Batalhão de Polícia Militar')
  const [onlyRequests, setOnlyRequests] = useState(false)
  const [notice, setNotice] = useState('')
  const data = useExport(list, status)
  const options = { list, author, unit, onlyRequests, version: APP_VERSION }
  const excel = useMutation({
    mutationFn: async () => {
      if (!data.data) throw new Error('Carregando a lista…')
      const library = await loadXlsx()
      const book = library.utils.book_new()
      for (const [name, rows] of esajWorkbookSheets(data.data, options)) library.utils.book_append_sheet(book, library.utils.aoa_to_sheet(rows), name)
      library.writeFile(book, `esaj-${list}-${new Date().toISOString().slice(0, 10)}.xlsx`)
      logActivity('xlsx_exported', `eSAJ (${list}): ${data.data.total} processos`)
    },
    onSuccess: () => setNotice('Planilha Excel gerada.'),
  })
  const pdf = useMutation({
    mutationFn: async () => {
      if (!data.data) throw new Error('Carregando a lista…')
      await printReport(esajReportHtml(data.data, options))
      logActivity('report_printed', `eSAJ (${list}): ${data.data.total} processos`)
    },
    onSuccess: () => setNotice('Relatório aberto. Escolha “Salvar como PDF” na janela de impressão.'),
  })
  const error = excel.error || pdf.error || data.error
  return <div className="esaj-export">
    <p className="muted">A exportação mantém as colunas e a ordem da planilha importada e acrescenta o resultado do eSAJ: situação, classe, vara, pedido, data e movimentação do pedido, folha salva e última movimentação.</p>
    <div className="esaj-filters">
      <ListChooser value={list} onChange={setList} />
      <label>Responsável<input value={author} maxLength={120} onChange={event => setAuthor(event.target.value)} /></label>
      <label>Unidade<input value={unit} maxLength={120} onChange={event => setUnit(event.target.value)} /></label>
      <label className="esaj-check"><input type="checkbox" checked={onlyRequests} onChange={event => setOnlyRequests(event.target.checked)} /> Somente processos com pedido</label>
    </div>
    <p>{data.data ? `${data.data.file_name || 'Lista sem arquivo'} · ${data.data.total} processos · ${data.data.colunas.length} colunas da planilha original` : 'Carregando…'}</p>
    <div className="import-actions">
      <button type="button" onClick={() => { setNotice(''); excel.mutate() }} disabled={!data.data?.total || excel.isPending}>Exportar Excel (.xlsx)</button>
      <button type="button" onClick={() => { setNotice(''); pdf.mutate() }} disabled={!data.data?.total || pdf.isPending}>Gerar relatório em PDF</button>
      {notice && <span role="status">{notice}</span>}
    </div>
    {error && <p className="error" role="alert">{error.message}</p>}
  </div>
}

export function EsajProcesses({ canOperate, username, isAdmin = false }: { canOperate: boolean; username?: string; isAdmin?: boolean }) {
  const [tab, setTab] = useState<Tab>('acompanhamento')
  const status = useQuery({
    queryKey: ['esaj-status'], queryFn: getEsajStatus,
    refetchInterval: query => (busyPhases.includes(query.state.data?.phase || '') ? 1500 : 8000),
  })
  return <section className="esaj" aria-label="Processos do eSAJ">
    <div className="section-head"><div><p className="eyebrow">Módulo eSAJ · dados somente neste computador</p>
      <h2>Processos do eSAJ: acompanhamento, incineração, destruição e TCO</h2></div></div>
    {!canOperate && <p className="notice">Modo consulta: o login no eSAJ, a importação da lista e a leitura dos processos são feitos no computador onde o GTB está instalado.</p>}
    <SessionCard status={status.data} canOperate={canOperate} />
    <nav className="esaj-tabs" role="tablist">
      {[...tabs, ...(isAdmin ? [{ id: 'demonstracao' as Tab, label: 'Demonstração' }] : [])].map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>{item.label}</button>)}
    </nav>
    {tab === 'acompanhamento' && <EsajTracking canOperate={canOperate} status={status.data} username={username} />}
    {tab === 'processos' && <ListPanel list="principal" canOperate={canOperate} status={status.data} />}
    {tab === 'tco' && <><TcoBoard status={status.data} /><ListPanel list="tco" canOperate={canOperate} status={status.data} /></>}
    {tab === 'relatorios' && <ReportsPanel status={status.data} />}
    {tab === 'exportar' && <ExportPanel status={status.data} username={username} />}
    {tab === 'demonstracao' && isAdmin && <EsajDemoAccounts />}
  </section>
}
