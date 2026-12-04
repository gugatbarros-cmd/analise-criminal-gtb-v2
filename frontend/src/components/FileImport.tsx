import { useState } from 'react'
import type { ImportResult, ImportValidation, Source } from '../services/api'
import { sourceFromFilename } from '../services/import-helpers'
import { STALE_SOURCE_DAYS } from './IndicatorNavigation'

type Scope = 'partial' | 'complete'

/** Dias desde a última importação (data local); nulo sem importação. */
export function importAge(value?: string | null, now = new Date()): { date: string; days: number } | null {
  const day = value?.slice(0, 10)
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const imported = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
  return { date: day.split('-').reverse().join('/'), days: Math.max(0, Math.floor((today - imported) / 86400000)) }
}

/** Situação de cada base: última importação e aviso quando passa de 15 dias. */
export function ImportOverview({ sources, labels, lastImportedAt }: {
  sources: Source[]; labels: Record<Source, string>; lastImportedAt?: Partial<Record<Source, string | null>>
}) {
  return <section className="import-overview" aria-label="Situação das bases">
    {sources.map(source => {
      const age = importAge(lastImportedAt?.[source])
      const tone = !age ? 'missing' : age.days >= STALE_SOURCE_DAYS ? 'stale' : 'fresh'
      return <article key={source} className={`import-base base-${tone}`}>
        <strong>{labels[source]}</strong>
        <small>{age ? `Importado em ${age.date}` : 'Nenhum arquivo importado'}</small>
        <span>{!age ? 'Sem importação' : tone === 'stale' ? `${age.days} dias sem atualizar` : age.days === 0 ? 'Atualizado hoje' : 'Em dia'}</span>
      </article>
    })}
  </section>
}

export function FileImport({ title, enabled, healthy, sources, labels, source, scope, file, validation, validationReady,
  validating, validationError, importing, importError, result, onSource, onScope, onFile, onImport }: {
  title: string; enabled: boolean; healthy: boolean; sources: Source[]; labels: Record<Source, string>
  source: Source; scope: Scope; file: File | null; validation?: ImportValidation; validationReady: boolean
  validating: boolean; validationError?: Error | null; importing: boolean; importError?: Error | null; result?: ImportResult
  onSource: (source: Source) => void; onScope: (scope: Scope) => void; onFile: (file: File, detected: Source | null) => void; onImport: () => void
}) {
  const [dragging, setDragging] = useState(false)
  const [detected, setDetected] = useState<Source | null>(null)
  const choose = (chosen?: File | null) => {
    if (!chosen) return
    const guess = sourceFromFilename(chosen.name)
    setDetected(guess)
    onFile(chosen, guess)
  }
  return <section className="panel file-import" aria-labelledby="file-import-title">
    <div className="section-head"><div><p className="eyebrow">Arquivo manual</p><h2 id="file-import-title">{title}</h2></div></div>
    <p className="muted">O arquivo é conferido antes de gravar. O arquivo original, o histórico e o backup anterior ao lote ficam só neste computador.</p>
    <form onSubmit={event => { event.preventDefault(); if (enabled && validationReady) onImport() }}>
      <label className={`drop-zone${dragging ? ' dragging' : ''}${file ? ' has-file' : ''}${enabled ? '' : ' disabled'}`}
        onDragOver={event => { event.preventDefault(); if (enabled) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); if (enabled) choose(event.dataTransfer.files?.[0]) }}>
        <input type="file" accept=".csv,.xls,.xlsx" disabled={!enabled} onChange={event => { choose(event.target.files?.[0]); event.target.value = '' }} />
        <strong>{file ? file.name : 'Arraste o arquivo aqui ou clique para escolher'}</strong>
        <small>{file ? `${(file.size / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB · CSV, XLS ou XLSX` : 'CSV, XLS ou XLSX exportado do CAD, do NEAC ou da planilha de guarnições'}</small>
      </label>
      <div className="file-import-options">
        <label>Base de destino
          <select value={source} disabled={!enabled} onChange={event => onSource(event.target.value as Source)}>
            {sources.map(item => <option key={item} value={item}>{labels[item]}</option>)}
          </select>
          {file && detected && <small className="muted">{detected === source ? 'Reconhecida pelo nome do arquivo.' : `O nome do arquivo indica ${labels[detected]}.`}</small>}
          {file && !detected && <small className="muted">Não reconheci a base pelo nome; confira a escolha.</small>}
        </label>
        <fieldset className="scope-toggle"><legend>Escopo</legend>
          <label className={scope === 'partial' ? 'selected' : ''}><input type="radio" name="import-scope" checked={scope === 'partial'} onChange={() => onScope('partial')} />Parcial<small>Acrescenta e atualiza</small></label>
          <label className={scope === 'complete' ? 'selected' : ''}><input type="radio" name="import-scope" checked={scope === 'complete'} onChange={() => onScope('complete')} />Completo<small>Também aponta ausências</small></label>
        </fieldset>
      </div>
      {validating && <p role="status" className="muted">Conferindo o arquivo…</p>}
      {validationError && <p className="error" role="alert">{validationError.message}</p>}
      {validation && !result && <div className={validation.quarantined ? 'validation-result warning' : 'validation-result success'} role="status">
        <strong>{validationReady ? 'Arquivo conferido e pronto para importar' : 'Conferência desatualizada; escolha o arquivo de novo'}</strong>
        <span>{validation.row_count.toLocaleString('pt-BR')} linhas lidas · {validation.accepted.toLocaleString('pt-BR')} aceitas · {validation.quarantined.toLocaleString('pt-BR')} em quarentena · {validation.ineligible.toLocaleString('pt-BR')} fora da regra do indicador</span>
        {validation.reasons.slice(0, 4).map(item => <small key={item.reason}>{item.count.toLocaleString('pt-BR')} × {item.reason}</small>)}
      </div>}
      <button type="submit" className="primary" disabled={!enabled || !validationReady || importing || !healthy}>
        {importing ? 'Importando…' : validationReady ? `Importar em ${labels[source]}` : 'Importar'}</button>
    </form>
    {importError && <p className="error" role="alert">{importError.message}</p>}
    {result && <p className="success" role="status">{result.repeated ? 'Arquivo já importado.' : `Lote concluído: ${result.inserted} novos, ${result.updated} atualizados, ${result.quarantined} em quarentena.`}</p>}
  </section>
}
