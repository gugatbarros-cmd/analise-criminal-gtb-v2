import { describe, expect, it } from 'vitest'
import { buildBulletin, lastClosedWeek, type InsightFact } from '../services/insights-model'
import { bulletinHtml, withAnalysis } from './IntelligenceCenter'

const fact: InsightFact = {
  source: 'ocorrencias', date: '2026-06-10', hour: 21, city: 'Igaci', neighborhood: 'Centro', street: '', latitude: null, longitude: null,
  nature: 'Roubo consumado', category: '', eligible: true, indicators: ['CVP'], teamGroup: '', tags: [], records: 1, points: 0,
}

describe('análise do boletim', () => {
  it('entra antes do rodapé da mensagem e no PDF só quando preenchida', () => {
    const message = 'a\nb\n--------------------\nrodapé'
    expect(withAnalysis(message, '  ')).toBe(message)
    expect(withAnalysis(message, ' CVP caiu. ').split('\n')).toEqual(['a', 'b', '--------------------', '\u{1F9ED} *Análise*', 'CVP caiu.', '--------------------', 'rodapé'])
    const bulletin = buildBulletin([fact], lastClosedWeek('2026-06-17'))
    expect(bulletinHtml(bulletin, '0.1.0')).not.toContain('<h2>Análise</h2>')
    expect(bulletinHtml(bulletin, '0.1.0', 'Roubos <subiram>')).toContain('<h2>Análise</h2><p>Roubos &lt;subiram&gt;</p>')
  })
})
