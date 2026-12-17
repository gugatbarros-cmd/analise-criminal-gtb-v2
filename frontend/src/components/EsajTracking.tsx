import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelEsaj, consultEsaj, getEsajTracked, getEsajTracking, logActivity, markEsajTrackingSeen, syncEsajTracking,
  type EsajStatus, type EsajTracked, type EsajTrackingQuery,
} from '../services/api'
import { progressPercent } from '../services/esaj'
import { brDate, idleLabel, materialLabels, originText, sourceLabels, statusTone, trackingCsv, trackingFilters } from '../services/esaj-tracking'
import { daysLabel, timelineReportHtml, timelineSheets, timelineSummary } from '../services/esaj-timeline'
import { printReport } from '../services/report-document'
import { loadXlsx } from '../services/report-spreadsheet'
import { APP_VERSION } from '../services/version-update'
import { DocumentButtons, EsajAiAsk, EsajAiSearch, EsajLinks, MovementList, RestitutionBadge } from './EsajProcessFiles'

const PAGE = 150
const LIST = 'acompanhamento'
const historyLabels: Record<string, string> = {
  primeira_leitura: 'Primeira leitura', situacao: 'Situação', movimentacao: 'Nova movimentação', status: 'Status',
}

/** Datas de cada etapa do processo e os dias entre elas. */
function MilestoneStrip({ item }: { item: EsajTracked }) {
  const marks = item.marcos
  const spans = item.prazos
  if (!marks) return null
  const hearing = marks.audiencia ? brDate(marks.audiencia) : marks.audiencia_designada_para ? `designada p/ ${brDate(marks.audiencia_designada_para)}` : ''
  const steps: [string, string, string, number | null][] = [
    ['Fato', brDate(marks.fato), '', null],
    ['Peticionado', brDate(marks.entrada), '', spans.fato_entrada],
    ['Audiência', hearing, marks.audiencia ? '' : 'ainda não realizada', spans.entrada_audiencia],
    ['Julgado', brDate(marks.julgamento), marks.julgamento_tipo, spans.audiencia_julgamento],
    ['Destinação do material', brDate(marks.destinacao), marks.destinacao_tipo, spans.entrada_destinacao],
    ['Arquivado', brDate(marks.arquivamento || marks.transito), !marks.arquivamento && marks.transito ? 'trânsito em julgado' : '', spans.julgamento_arquivamento],
  ]
  return <div className="esaj-milestones">
    <h4>Linha do tempo {spans.total !== null && <small>{spans.em_aberto !== null ? `em curso há ${daysLabel(spans.em_aberto)}` : `concluído em ${daysLabel(spans.total)}`} desde o peticionamento</small>}</h4>
    <ol>{steps.map(([label, day, note, gap], index) => <li key={label} className={day && !(label === 'Audiência' && !marks.audiencia) ? 'done' : ''}>
      {index > 0 && gap !== null && <span className="esaj-gap">+{gap} d</span>}
      <strong>{label}</strong><time>{day || '—'}</time>{note && <small title={note}>{note}</small>}</li>)}</ol>
  </div>
}

function TrackedDetail({ numero, item, canOperate, demo }: { numero: string; item: EsajTracked; canOperate: boolean; demo: boolean }) {
  const detail = useQuery({ queryKey: ['esaj-tracked', numero], queryFn: () => getEsajTracked(numero) })
  if (detail.isPending) return <p className="muted">Carregando movimentações…</p>
  if (detail.error) return <p className="error">{detail.error.message}</p>
  const data = detail.data
  const news = new Set(data.novidades.map(move => `${move.data}|${move.descricao}`))
  return <div className="esaj-detail esaj-track-detail">
    <MilestoneStrip item={item} />
    <p><strong>Classe:</strong> {data.classe || '—'} · <strong>Assunto:</strong> {data.assunto || '—'} · <strong>Foro/vara:</strong> {[data.foro, data.vara].filter(Boolean).join(' · ') || '—'}</p>
    {!demo && <EsajLinks item={data} />}
    <RestitutionBadge item={data} />
    {!demo && <DocumentButtons list={LIST} item={data} />}
    {!demo && <EsajAiAsk list={LIST} numero={numero} documents={data.documentos} canOperate={canOperate} />}
    <h4>Origem no 10º BPM</h4>
    <ul className="esaj-origins">{data.origens.map((origin, index) => <li key={index}><strong>{originText(origin)}</strong>
      {origin.descricao && <> · {origin.descricao}</>}{origin.cidade && <> · {origin.cidade}</>}
      {origin.situacao_material && <> · material {origin.situacao_material.toLowerCase()}</>}</li>)}</ul>
    {data.erro && <p className="error">{data.erro}</p>}
    <div className="esaj-track-columns">
      <div><h4>Movimentações (mais recente primeiro)</h4>
        {demo ? data.movimentos.length ? <ul className="esaj-moves">{data.movimentos.map((move, index) =>
          <li key={index} className={news.has(`${move.data}|${move.descricao}`) ? 'esaj-new' : ''}><time>{move.data}</time> {move.descricao}</li>)}</ul>
          : <p className="muted">Sem movimentações lidas.</p>
          : <MovementList list={LIST} numero={numero} moves={data.movimentos} documents={data.documentos} canOperate={canOperate}
            className={move => [news.has(`${move.data}|${move.descricao}`) ? 'esaj-new' : '',
              (data.movimentos_restituicao || []).some(found => found.data === move.data && found.descricao === move.descricao) ? 'esaj-return' : ''].join(' ').trim()} />}</div>
      <div><h4>O que mudou nas leituras do GTB</h4>
        {data.historico.length ? <ul className="esaj-moves">{data.historico.map((entry, index) => <li key={index}>
          <time>{new Date(entry.em).toLocaleDateString('pt-BR')}</time> <strong>{historyLabels[entry.tipo] || entry.tipo}:</strong> {entry.data ? `${entry.data} · ` : ''}{entry.descricao}</li>)}</ul>
          : <p className="muted">Ainda sem leituras registradas.</p>}</div>
    </div>
  </div>
}

function TrackedRow({ item, open, onOpen, canOperate, demo }: { item: EsajTracked; open: boolean; onOpen: () => void; canOperate: boolean; demo: boolean }) {
  const status = item.status_real
  const stale = item.dias_sem_movimentacao !== null && item.dias_sem_movimentacao >= 180 && statusTone(status.codigo) !== 'closed'
  return <>
    <tr className={item.novidades.length ? 'esaj-row-new' : ''}>
      <td><time>{brDate(item.data_ultima_movimentacao) || '—'}</time>
        {item.dias_sem_movimentacao !== null && <small className={stale ? 'esaj-stale' : ''}>{idleLabel(item.dias_sem_movimentacao)}</small>}</td>
      <td><strong>{item.numero}</strong>{item.classe && <small>{item.classe}</small>}{item.vara && <small>{item.vara}</small>}</td>
      <td>{item.fontes.map(source => <span key={source} className="esaj-chip">{sourceLabels[source] || source}</span>)}
        {item.materiais_origem.filter(name => name !== 'outros').map(name => <span key={name} className={`esaj-chip esaj-chip-${name}`}>{materialLabels[name]}</span>)}
        {item.origens[0] && <small>{item.origens[0].descricao}{item.origens[0].data && ` · fato em ${brDate(item.origens[0].data)}`}</small>}</td>
      <td><span className={`esaj-status esaj-status-${statusTone(status.codigo)}`}>{status.rotulo}</span>
        {status.data && <small>desde {brDate(status.data)}</small>}
        {status.detalhe && <small title={status.detalhe}>{status.detalhe}</small>}
        {item.pedido_destruicao && <span className="esaj-badge">Pedido de destruição</span>}
        <RestitutionBadge item={item} detail={false} />
        {item.novidades.length > 0 && <span className="esaj-badge esaj-badge-new">{item.novidades.length} nova(s)</span>}</td>
      <td>{item.situacao || '—'}</td>
      <td>{item.ultima_movimentacao ? <small>{item.ultima_movimentacao.descricao}</small> : '—'}</td>
      <td><button type="button" className="secondary" onClick={onOpen} aria-expanded={open}>{open ? 'Fechar' : 'Detalhes'}</button></td>
    </tr>
    {open && <tr className="esaj-detail-row"><td colSpan={7}><TrackedDetail numero={item.numero} item={item} canOperate={canOperate} demo={demo} /></td></tr>}
  </>
}

/**
 * Acompanhamento automático: todo processo do eSAJ ligado ao 10º BPM (TCO do CAD, materiais apreendidos e listas),
 * com o status real pela movimentação mais recente, em ordem de data. Ao entrar no eSAJ, o GTB lê sozinho os processos
 * novos e os com leitura vencida (24 horas em curso; 7 dias encerrados).
 */
export function EsajTracking({ canOperate, status, username, demo = false }: { canOperate: boolean; status?: EsajStatus; username?: string; demo?: boolean }) {
  const client = useQueryClient()
  const [query, setQuery] = useState<EsajTrackingQuery>({ filter: 'todos', source: '', material: '', status: '', term: '', order: 'movimentacao' })
  const [termInput, setTermInput] = useState('')
  const [expanded, setExpanded] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const reading = (status?.phase === 'reading' || status?.phase === 'cancelling') && status.list === LIST
  const data = useQuery({ queryKey: ['esaj-tracking', query], queryFn: () => getEsajTracking(query), refetchInterval: reading ? 5000 : false })
  useEffect(() => { if (!reading) void client.invalidateQueries({ queryKey: ['esaj-tracking'] }) }, [reading, client])
  useEffect(() => setLimit(PAGE), [query])
  const refresh = (next?: EsajStatus) => {
    if (next) client.setQueryData(['esaj-status'], next)
    void client.invalidateQueries({ queryKey: ['esaj-tracking'] })
  }
  const sync = useMutation({ mutationFn: syncEsajTracking, onSuccess: () => refresh() })
  const consult = useMutation({ mutationFn: (onlyPending: boolean) => consultEsaj(LIST, onlyPending), onSuccess: next => refresh(next) })
  const cancel = useMutation({ mutationFn: cancelEsaj, onSuccess: next => refresh(next) })
  const seen = useMutation({ mutationFn: markEsajTrackingSeen, onSuccess: () => refresh() })
  const summary = data.data
  const items = useMemo(() => summary?.items || [], [summary])
  const set = (values: Partial<EsajTrackingQuery>) => setQuery(current => ({ ...current, ...values }))
  const ready = status?.phase === 'ready'
  const otherReading = (status?.phase === 'reading' || status?.phase === 'cancelling') && status.list !== LIST
  const sources = Object.entries(summary?.fontes_sync || {}).filter(([, value]) => typeof value === 'object') as [string, { ok: boolean; processos?: number; erro?: string }][]
  const closed = ['arquivado', 'transitado', 'extinto'].reduce((sum, code) => sum + (summary?.por_status[code] || 0), 0)
  const exportCsv = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([trackingCsv(items)], { type: 'text/csv;charset=utf-8' }))
    link.download = `acompanhamento-esaj-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    logActivity('csv_exported', `eSAJ (acompanhamento): ${items.length} processos`)
  }
  const filterLabel = () => [trackingFilters.find(option => option.value === query.filter)?.label,
    query.source && `origem: ${sourceLabels[query.source]}`, query.material && `material: ${materialLabels[query.material]}`,
    query.status && `status: ${summary?.rotulos_status[query.status]}`, query.term && `busca: “${query.term}”`].filter(Boolean).join(' · ')
  const reportOptions = () => ({ author: username || '', unit: '10º Batalhão de Polícia Militar', version: APP_VERSION, filterLabel: filterLabel(), demo })
  const timelinePdf = useMutation({
    mutationFn: async () => {
      await printReport(timelineReportHtml(items, reportOptions()))
      logActivity('report_printed', `eSAJ (prazos): ${items.length} processos`)
    },
  })
  const timelineExcel = useMutation({
    mutationFn: async () => {
      const library = await loadXlsx()
      const book = library.utils.book_new()
      for (const [name, rows] of timelineSheets(items, reportOptions())) library.utils.book_append_sheet(book, library.utils.aoa_to_sheet(rows), name)
      library.writeFile(book, `prazos-esaj-${new Date().toISOString().slice(0, 10)}.xlsx`)
      logActivity('xlsx_exported', `eSAJ (prazos): ${items.length} processos`)
    },
  })
  const timeline = useMemo(() => timelineSummary(items), [items])
  const error = data.error || sync.error || consult.error || cancel.error || seen.error || timelinePdf.error || timelineExcel.error

  return <div className="esaj-tracking">
    {!demo && <p className="muted">Reúne todo processo do eSAJ ligado ao 10º BPM: TCOs elaborados pela PM (campo E-SAJ das ocorrências do CAD), materiais apreendidos (coluna ESAJ da planilha, com drogas e armas) e as listas importadas. Ao entrar no eSAJ, o GTB lê sozinho os processos novos e os com leitura vencida e mostra o status real pela movimentação mais recente. Os dados ficam só neste computador.</p>}
    <div className="esaj-board">
      <article><span>Processos acompanhados</span><strong>{summary?.total ?? '—'}</strong></article>
      <article><span>TCO do CAD</span><strong>{summary?.por_fonte.tco_cad ?? '—'}</strong></article>
      <article><span>Materiais apreendidos</span><strong>{summary?.por_fonte.materiais ?? '—'}</strong></article>
      <article><span>Ligados a drogas</span><strong>{summary?.por_material.drogas ?? '—'}</strong></article>
      <article><span>Ligados a armas</span><strong>{summary?.por_material.armas ?? '—'}</strong></article>
      <article><span>Encerrados</span><strong>{summary ? closed : '—'}</strong></article>
      <article className={summary?.novidades ? 'esaj-board-new' : ''}><span>Com movimentação nova</span><strong>{summary?.novidades ?? '—'}</strong></article>
      <article className="esaj-board-warn"><span>Aguardando leitura</span><strong>{summary?.pendentes ?? '—'}</strong></article>
    </div>

    <div className="esaj-card">
      <p className="eyebrow">Leitura automática</p>
      <h3>{summary ? `${summary.consultados} de ${summary.total} lidos no eSAJ` : 'Carregando…'}</h3>
      {summary?.imported_at && <p className="muted">Fontes atualizadas em {new Date(summary.imported_at).toLocaleString('pt-BR')}.
        {sources.map(([name, value]) => <span key={name} className={value.ok ? '' : 'error'}> {sourceLabels[name] || name}: {value.ok ? `${value.processos} processos` : value.erro}.</span>)}</p>}
      {reading && <div className="esaj-progress" role="progressbar" aria-valuenow={progressPercent(status!.done, status!.total)} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${progressPercent(status!.done, status!.total)}%` }} /></div>}
      {reading && <p className="muted" role="status">{status!.message}</p>}
      {canOperate && <div className="import-actions">
        <button type="button" className="secondary" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending ? 'Atualizando fontes…' : 'Atualizar fontes (CAD e planilha)'}</button>
        {!reading && <>
          <button type="button" onClick={() => consult.mutate(true)} disabled={!ready || !summary?.total}>Ler novos e vencidos</button>
          <button type="button" className="secondary" onClick={() => consult.mutate(false)} disabled={!ready || !summary?.total}>Reler todos</button>
        </>}
        {reading && <button type="button" className="secondary" onClick={() => cancel.mutate()}>Interromper</button>}
        <button type="button" className="secondary" onClick={() => seen.mutate()} disabled={!summary?.novidades || seen.isPending}>Marcar novidades como vistas</button>
      </div>}
      {otherReading && <small className="muted">Há uma leitura em andamento em outra lista.</small>}
      {canOperate && !ready && !reading && !otherReading && <small className="muted">Entre no eSAJ: a leitura do acompanhamento começa sozinha assim que a sessão ficar pronta.</small>}
    </div>

    <form className="esaj-filters" onSubmit={event => { event.preventDefault(); set({ term: termInput.trim() }) }}>
      <label>Mostrar<select value={query.filter} onChange={event => set({ filter: event.target.value as EsajTrackingQuery['filter'] })}>
        {trackingFilters.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>Origem<select value={query.source} onChange={event => set({ source: event.target.value })}>
        <option value="">Todas</option>{Object.entries(sourceLabels).map(([value, label]) => <option key={value} value={value}>{label} ({summary?.por_fonte[value] ?? 0})</option>)}</select></label>
      <label>Material<select value={query.material} onChange={event => set({ material: event.target.value })}>
        <option value="">Todos</option>{Object.entries(materialLabels).map(([value, label]) => <option key={value} value={value}>{label} ({summary?.por_material[value] ?? 0})</option>)}</select></label>
      <label>Status real<select value={query.status} onChange={event => set({ status: event.target.value })}>
        <option value="">Todos</option>{Object.entries(summary?.rotulos_status || {}).filter(([code]) => summary?.por_status[code])
          .map(([code, label]) => <option key={code} value={code}>{label} ({summary!.por_status[code]})</option>)}</select></label>
      <label>Ordem<select value={query.order} onChange={event => set({ order: event.target.value as EsajTrackingQuery['order'] })}>
        <option value="movimentacao">Última movimentação (mais recente)</option><option value="fato">Data do fato (mais recente)</option></select></label>
      <label>Buscar<input value={termInput} maxLength={120} placeholder="processo, ocorrência, tipificação, movimentação" onChange={event => setTermInput(event.target.value)} /></label>
      <button type="submit">Buscar</button>
      {query.term && <button type="button" className="secondary" onClick={() => { setTermInput(''); set({ term: '' }) }}>Limpar busca</button>}
    </form>

    {!demo && <EsajAiSearch list={LIST} canOperate={canOperate} onOpen={numero => { setTermInput(numero); set({ filter: 'todos', source: '', material: '', status: '', term: numero }); setExpanded(numero) }} />}

    <div className="import-actions esaj-selection">
      <span>{items.length} processos no filtro</span>
      <button type="button" onClick={exportCsv} disabled={!items.length}>Exportar filtro (CSV)</button>
      <button type="button" onClick={() => timelinePdf.mutate()} disabled={!timeline.lidos || timelinePdf.isPending}>Relatório de prazos (PDF)</button>
      <button type="button" className="secondary" onClick={() => timelineExcel.mutate()} disabled={!timeline.lidos || timelineExcel.isPending}>Prazos em Excel</button>
    </div>
    {timeline.lidos > 0 && <div className="esaj-board esaj-board-times" aria-label="Prazos medianos do filtro">
      {timeline.totals.slice(0, 3).map(stats => <article key={stats.code}><span>{stats.label}</span><strong>{daysLabel(stats.median)}</strong><small>mediana de {stats.n} processos</small></article>)}
      <article><span>Em curso desde o peticionamento</span><strong>{daysLabel(timeline.totals[3].median)}</strong><small>mediana de {timeline.totals[3].n} processos</small></article>
    </div>}
    {error && <p className="error" role="alert">{error.message}</p>}
    {data.isPending ? <p className="muted">Carregando acompanhamento…</p> : !items.length ? <p className="empty">{summary?.total ? 'Nenhum processo neste filtro.' : 'Clique em “Atualizar fontes” ou entre no eSAJ para montar o acompanhamento.'}</p> : <>
      <div className="table-wrap"><table className="esaj-table esaj-track-table">
        <thead><tr><th>Última movimentação</th><th>Processo</th><th>Origem e material</th><th>Status real</th><th>Situação eSAJ</th><th>Movimentação mais recente</th><th /></tr></thead>
        <tbody>{items.slice(0, limit).map(item => <TrackedRow key={item.numero} item={item} canOperate={canOperate} demo={demo} open={expanded === item.numero}
          onOpen={() => setExpanded(expanded === item.numero ? '' : item.numero)} />)}</tbody>
      </table></div>
      {items.length > limit && <div className="import-actions"><button type="button" className="secondary" onClick={() => setLimit(limit + PAGE)}>Mostrar mais ({items.length - limit} restantes)</button></div>}
    </>}
  </div>
}
