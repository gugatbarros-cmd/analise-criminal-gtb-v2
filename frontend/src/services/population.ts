/** População oficial e taxas por 100 mil habitantes. */
import { fold } from './report-model'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const round = (value: number, digits = 2) => Number(value.toFixed(digits))

/** População residente, Censo Demográfico 2022 (IBGE, tabela 4709). */
export const population2022: Record<string, number> = {
  'Palmeira dos Índios': 71574, Igaci: 23995, 'Estrela de Alagoas': 15429, Maribondo: 13679, Quebrangulo: 11080,
  Cacimbinhas: 10482, 'Paulo Jacinto': 6576, "Tanque d'Arca": 5796, 'Minador do Negrão': 4845, Belém: 4722, 'Mar Vermelho': 3155,
}
export const populationSource = 'IBGE, Censo Demográfico 2022 (tabela 4709)'
/** Referência nacional: homicídios dolosos por 100 mil habitantes em 2025 (20º Anuário Brasileiro de Segurança Pública). */
export const nationalReference = { label: 'Brasil 2025 · homicídios dolosos', rate: 15.4, source: '20º Anuário Brasileiro de Segurança Pública (FBSP), via Agência Gov' }
export function populationOf(city = ''): number {
  if (!city) return sum(Object.values(population2022))
  const found = Object.entries(population2022).find(([name]) => fold(name) === fold(city))
  return found ? found[1] : 0
}
/** Taxa por 100 mil habitantes ao ano; `days` permite anualizar um período parcial. */
export function ratePer100k(total: number, city = '', days = 365): number | null {
  const people = populationOf(city)
  return people && days > 0 ? round(total / people * 100000 * 365 / days, 1) : null
}

