import type { ImlCheckItem, ImlCheckReport } from './api'
import { escapeHtml } from './report-document'

export type EvolutionCase = {
  occurrence: string; eventDate: string; municipality: string; victim: string; age: number | null
  deathDate: string; daysAfter: number | null; imlCode: string; cause: string; neac: string; confirmed: boolean; manual: boolean
}

const br = (value?: string | null) => value ? value.split('-').reverse().join('/') : 'não informada'
const after = (value: number | null) => value == null ? '' : value === 0 ? ' (no mesmo dia do fato)' : ` (${value} dia(s) após o fato)`
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)

/** Iniciais para divulgação: "Joana Ribeiro da Lima" → "J. R. L." */
export function initials(name: string): string {
  return name.split(/\s+/).filter(word => word && !/^(d[aeo]s?|e)$/i.test(word)).map(word => `${word[0].toUpperCase()}.`).join(' ')
}

/** Tentativas com óbito constatado no IML, no NEAC ou na conferência manual (sem as descartadas), da mais antiga para a mais recente. */
export function evolvedCases(report: Pick<ImlCheckReport, 'items'>): EvolutionCase[] {
  return report.items.filter((item: ImlCheckItem) => item.kind === 'tentativa' && item.review !== 'rejected'
    && (item.verdict === 'tentativa_evoluiu' || item.verdict === 'confirmado_manual')).map(item => {
    const match = item.iml?.match?.death ? item.iml.match : null
    const manual = item.verdict === 'confirmado_manual'
    const death = (item.review === 'confirmed' && item.manual?.death_date) || match?.data_obito || match?.data_entrada || item.neac?.event_date || ''
    return {
      occurrence: item.occurrence, eventDate: item.event_date, municipality: item.municipality, victim: item.victim,
      age: item.age ?? (typeof match?.idade === 'number' ? match.idade : null) ?? item.neac?.age ?? null,
      deathDate: death, daysAfter: death ? Math.max(0, days(item.event_date, death)) : null,
      imlCode: match?.cod_obito || '', cause: match?.tipo_morte || '',
      neac: item.neac ? `${item.neac.category} (${br(item.neac.event_date)})` : '', confirmed: item.review === 'confirmed', manual,
    }
  }).sort((a, b) => a.eventDate.localeCompare(b.eventDate))
}

const sourcesOf = (item: EvolutionCase) => [item.imlCode ? `IML ${item.imlCode}${item.cause ? ` (${item.cause})` : ''}` : '',
  item.neac ? `NEAC: ${item.neac}` : '', item.manual ? 'conferência manual do analista' : ''].filter(Boolean).join(' · ')
/** A nota só cita a conferência manual quando algum caso depende dela. */
const origin = (cases: EvolutionCase[]) => cases.some(item => item.manual)
  ? 'O cruzamento entre o MVI CAD, a Perícia Oficial (IML) e o NEAC, somado à conferência manual do analista,' : 'O cruzamento entre o MVI CAD, a Perícia Oficial (IML) e o NEAC'
const sourcesLine = (cases: EvolutionCase[]) => `Fontes: CAD (Pesquisa de Pessoas Integrado — Perícia Oficial/IML)${cases.some(item => item.manual) ? ', NEAC e conferência manual' : ' e NEAC'}. Conferência por nome, data do óbito e idade.`

type NoteOptions = { start: string; end: string; issued: string; hideNames: boolean; unit?: string }

function caseLines(item: EvolutionCase, index: number, hideNames: boolean): string[] {
  const victim = hideNames ? initials(item.victim) : item.victim
  const sources = sourcesOf(item)
  return [
    `${index + 1}. Ocorrência ${item.occurrence || 's/ nº'} — ${br(item.eventDate)} — ${item.municipality}`,
    `   Vítima: ${victim}${item.age != null ? `, ${item.age} anos` : ''}`,
    `   Óbito: ${br(item.deathDate)}${after(item.daysAfter)}${sources ? ` — ${sources}` : ''}`,
    `   Situação no MVI: ${item.confirmed ? 'incluída após confirmação' : 'pendente de confirmação'}`,
  ]
}

/** Texto da nota, pronto para copiar ou enviar por mensagem. */
export function evolutionNoteText(cases: EvolutionCase[], options: NoteOptions): string {
  const unit = options.unit || '10º BPM'
  const lines = [
    'NOTA INFORMATIVA — EVOLUÇÃO DE TENTATIVAS DE HOMICÍDIO PARA ÓBITO',
    `${unit} · Ocorrências de ${br(options.start)} a ${br(options.end)} · Emitida em ${br(options.issued)}`,
    '',
    cases.length
      ? `${origin(cases)} constatou que ${cases.length} vítima(s) de tentativa de homicídio do período evoluíram para óbito. Esses casos deixam de ser tentativa e passam a integrar a contagem de Mortes Violentas Intencionais (MVI) após a confirmação.`
      : 'O cruzamento entre o MVI CAD, a Perícia Oficial (IML) e o NEAC não constatou evolução de tentativa de homicídio para óbito no período.',
    '',
    ...cases.flatMap((item, index) => [...caseLines(item, index, options.hideNames), '']),
    sourcesLine(cases),
    'Documento de uso institucional. Não divulgar dados pessoais além do necessário.',
  ]
  return lines.join('\n')
}

/** Versão para imprimir ou salvar em PDF. */
export function evolutionNoteHtml(cases: EvolutionCase[], options: NoteOptions): string {
  const unit = options.unit || '10º BPM'
  const rows = cases.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.occurrence || 's/ nº')}</td><td>${br(item.eventDate)}</td><td>${escapeHtml(item.municipality)}</td>`
    + `<td>${escapeHtml(options.hideNames ? initials(item.victim) : item.victim)}${item.age != null ? `, ${item.age} anos` : ''}</td><td>${br(item.deathDate)}${item.daysAfter != null ? `<br><small>${item.daysAfter === 0 ? 'no mesmo dia' : `${item.daysAfter} dia(s) após`}</small>` : ''}</td>`
    + `<td>${escapeHtml(sourcesOf(item))}</td>`
    + `<td>${item.confirmed ? 'Incluída no MVI' : 'Pendente de confirmação'}</td></tr>`).join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Nota — evolução de tentativas de homicídio</title><style>
@page{size:A4 landscape;margin:14mm}body{font:13px/1.5 Segoe UI,Arial,sans-serif;color:#17324d;margin:24px}h1{font-size:20px;color:#0b335e;border-bottom:3px solid #d5a83e;padding-bottom:8px}
.meta{color:#5b6f82}table{width:100%;border-collapse:collapse;margin:16px 0;font-size:12px}th,td{border:1px solid #d7e0eb;padding:7px;text-align:left;vertical-align:top}th{background:#eaf0f8}tr{break-inside:avoid}small,.foot{color:#637789;font-size:11px}
</style></head><body><h1>Nota informativa — evolução de tentativas de homicídio para óbito</h1>
<p class="meta">${escapeHtml(unit)} · Ocorrências de ${br(options.start)} a ${br(options.end)} · Emitida em ${br(options.issued)}</p>
<p>${cases.length ? `${origin(cases)} constatou que <strong>${cases.length} vítima(s)</strong> de tentativa de homicídio do período evoluíram para óbito. Esses casos deixam de ser tentativa e passam a integrar a contagem de Mortes Violentas Intencionais (MVI) após a confirmação.` : 'Não foi constatada evolução de tentativa de homicídio para óbito no período.'}</p>
${cases.length ? `<table><thead><tr><th>#</th><th>Ocorrência</th><th>Data do fato</th><th>Município</th><th>Vítima</th><th>Óbito</th><th>Confirmação</th><th>Situação no MVI</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
<p class="foot">${sourcesLine(cases)} Documento de uso institucional.</p></body></html>`
}
