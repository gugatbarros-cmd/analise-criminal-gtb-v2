/**
 * Cruzamento entre os bens apreendidos registrados no CAD (drogas, armas e a tela de materiais
 * escolhida no mapa do menu) e a planilha de controle dos depósitos, pelo número da ocorrência.
 * Só roda no aplicativo local: a planilha continua somente leitura.
 */
import type { CadSeizedRecord } from './api'
import type { SeizedItem } from './seized-materials'

/** Mesmo critério do backend: só dígitos sem zeros à esquerda; sem dígitos, texto sem acentos. */
export function occurrenceKey(value: string): string {
  const digits = (value || '').replace(/\D+/g, '').replace(/^0+/, '')
  return digits || (value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

export type SeizedMatch = { key: string; occurrence: string; date: string; municipality: string; cad: CadSeizedRecord[]; sheet: SeizedItem[] }
export type SeizedCrossReference = { both: SeizedMatch[]; cadOnly: SeizedMatch[]; sheetOnly: SeizedMatch[] }

const inPeriod = (value: string, start: string, end: string) => !!value && value >= start && value <= end

export function crossReference(items: SeizedItem[], records: CadSeizedRecord[], start: string, end: string): SeizedCrossReference {
  const groups = new Map<string, SeizedMatch>()
  const group = (key: string, occurrence: string, date: string, municipality: string) => {
    const current = groups.get(key)
    if (current) return current
    const created: SeizedMatch = { key, occurrence, date, municipality, cad: [], sheet: [] }
    groups.set(key, created)
    return created
  }
  for (const record of records) {
    const key = record.occurrence_key || occurrenceKey(record.occurrence)
    if (key) group(key, record.occurrence, record.date, record.municipality).cad.push(record)
  }
  const cadKeys = new Set(groups.keys())
  for (const item of items) {
    const key = occurrenceKey(item.occurrence)
    if (!key) continue
    // Itens da planilha fora do período só entram quando a mesma ocorrência foi lida no CAD.
    if (!cadKeys.has(key) && !inPeriod(item.occurrenceDate, start, end)) continue
    group(key, item.occurrence, item.occurrenceDate, item.city).sheet.push(item)
  }
  const sorted = (list: SeizedMatch[]) => list.sort((a, b) => b.date.localeCompare(a.date) || a.occurrence.localeCompare(b.occurrence, 'pt-BR'))
  const all = [...groups.values()]
  return {
    both: sorted(all.filter(match => match.cad.length && match.sheet.length)),
    cadOnly: sorted(all.filter(match => match.cad.length && !match.sheet.length)),
    sheetOnly: sorted(all.filter(match => !match.cad.length && match.sheet.length)),
  }
}

export const cadItemLabel = (record: CadSeizedRecord) =>
  [record.category === 'Drogas' || record.category === 'Armas' ? record.description : `${record.category}: ${record.description}`,
    record.quantity && `(${record.quantity})`].filter(Boolean).join(' ')
