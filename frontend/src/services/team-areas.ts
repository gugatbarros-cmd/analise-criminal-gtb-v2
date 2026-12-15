import { bpmCities } from './report-model'

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/**
 * Guarnição responsável por cada município, conforme a escala de serviço do 10º BPM
 * (dezembro de 2026). Só o nome da guarnição e a cidade: nenhum policial é registrado aqui.
 * RP 01, RP 02, PELOPES e policiamento comunitário não trazem cidade na escala e
 * ficam na sede do batalhão (Palmeira dos Índios).
 */
export const teamAreas: { team: string; cities: string[] }[] = [
  { team: 'RP 01', cities: ['Palmeira dos Índios'] },
  { team: 'RP 02', cities: ['Palmeira dos Índios'] },
  { team: 'RP 03', cities: ['Maribondo'] },
  { team: 'RP 04', cities: ['Belém', "Tanque d'Arca"] },
  { team: 'RP 05', cities: ['Quebrangulo'] },
  { team: 'RP 06', cities: ['Paulo Jacinto', 'Mar Vermelho'] },
  { team: 'RP 07', cities: ['Igaci'] },
  { team: 'RP 08', cities: ['Estrela de Alagoas', 'Minador do Negrão'] },
  { team: 'RP 09', cities: ['Cacimbinhas'] },
  { team: 'PELOPES 01', cities: ['Palmeira dos Índios'] },
  { team: 'PATRULHA MARIA DA PENHA', cities: ['Palmeira dos Índios'] },
  { team: 'RONDA COMUNITÁRIA', cities: ['Palmeira dos Índios'] },
  { team: 'RONDA ESCOLAR', cities: ['Palmeira dos Índios'] },
  { team: 'PROERD', cities: ['Palmeira dos Índios'] },
]

/** Atuam em todo o batalhão e são contados sem cidade fixa. */
export const teamsWithoutFixedCity = ['TÁTICO RURAL 01', 'TÁTICO RURAL 02', 'TÁTICO URBANO']
export const noFixedCity = 'Sem cidade fixa'

/** Todas as guarnições com sede no município. */
export function cityTeams(city: string): string[] {
  return teamAreas.filter(area => area.cities.some(item => fold(item) === fold(city))).map(area => area.team)
}

/** Guarnições de radiopatrulha (RP) do município, usadas nos informes. */
export function cityPatrolTeams(city: string): string[] {
  return cityTeams(city).filter(team => /^RP \d{2}$/.test(team))
}

/** Cidade da guarnição; táticos e nomes fora da escala ficam sem cidade fixa. */
export function teamCity(team: string): string {
  const name = fold(team).replace(/\s+0*(\d+)$/, ' $1')
  const area = teamAreas.find(item => fold(item.team).replace(/\s+0*(\d+)$/, ' $1') === name)
    ?? (/^ronda escolar/.test(name) ? teamAreas.find(item => item.team === 'RONDA ESCOLAR') : undefined)
  return area ? area.cities.join(' / ') : noFixedCity
}

/** Quadro município → guarnições, na ordem dos municípios do 10º BPM, mais a linha sem cidade fixa. */
export function teamAreaTable(): [string, string][] {
  return [...bpmCities.map(city => [city, cityTeams(city).join(', ') || 'Não definida'] as [string, string]),
    [noFixedCity, teamsWithoutFixedCity.join(', ')]]
}
