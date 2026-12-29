"""Mapeia colunas do legado sem misturar fontes."""

from dataclasses import dataclass
from functools import lru_cache

from gtb.indicators.arms import arm_field, arm_identity
from gtb.indicators.drugs import SUPPORT_NOTE, drug_identity, drug_support_row, drug_type
from gtb.indicators.mvi_narrative import infer_consumed_cad_homicide, probable_instrument
from gtb.indicators.rules import (
    cvp_class,
    death_confirmed,
    domestic_triage,
    elaborated_tco,
    event_date,
    event_text,
    homicide_attempt,
    key,
    meaningful,
    mvi_class,
    mvi_instrument,
    operational_action,
    victim_role,
    warrant_outcome,
)
from gtb.indicators.teams import canonical_team, team_field, team_identity
from gtb.indicators.vehicles import vehicle_labels
from gtb.ingestion.adapters.neac_model import is_neac_model, model_date

SOURCES = ("mvi_cad", "mvi_neac", "ocorrencias", "armas", "drogas", "guarnicoes")

ALIASES = {
    "occurrence": ("numero da ocorrencia", "n da ocorrencia", "numero ocorrencia", "n ocorrencia",
                   "nº ocorrencia", "no ocorrencia",
                   "ocorrencia atual", "ocorrencia",
                   "cad", "bo", "numero do boletim"),
    "date": ("data da ocorrencia", "data do fato", "data do evento",
             "dt hora registro ocorrencia", "data de servico", "dt hora incluiu o recurso",
             "data hora da ocorrencia", "dia da ocorrencia",
             "data apreensao",
             "data inclusao arma",
             "data da inclusao", "data inclusao", "dt incluiu", "data registro", "data", "dia"),
    "city": ("cidade ocorrencia", "municipio", "cidade", "municipio do fato"),
    "victim": ("nome da vitima", "nome vitima", "vitima", "nome"),
    "nic": ("n nic", "numero nic", "nic", "identificador da vitima"),
    "role": ("envolvimento", "tipo de envolvimento", "papel"),
    "death": ("obito", "obito?", "obito da vitima"),
    "dispatch": ("tipificacao no despacho", "tipicidade no despacho", "natureza no despacho",
                 "tipicidade geral"),
    "type": ("classificacao", "natureza final", "tipificacao geral", "tipicidade geral",
             "natureza geral", "natureza", "tipo de ocorrencia", "tipo",
             "tipificacao no atendimento", "tipo de crime"),
    "solution": ("solucao da ocorrencia", "solucao ocorrencia", "solucao",
                 "desfecho", "providencia"),
    "tco_solution": ("solucao da ocorrencia", "solucao ocorrencia", "solucao"),
    "age": ("idade", "idade da vitima"),
    "sex": ("sexo", "sexo da vitima"),
    "address": ("logradouro", "endereco"),
    "neighborhood": ("bairro",),
    "instrument": ("instrumento empregado", "instrumento utilizado", "meio empregado",
                   "meio utilizado", "arma utilizada", "tipo de arma", "instrumento",
                   "tipo de agressao sofrida", "tipo de agressao", "agressao sofrida",
                   "causa da lesao", "causa da morte", "arma", "meio"),
}
ALIASES['neac_type'] = ('subjetividade complementar', *ALIASES['type'])


@lru_cache(maxsize=512)
def _column_key(column: str) -> str:
    return key(column)


class _PreparedRow(dict):
    def __init__(self, row: dict):
        super().__init__(row)
        self.columns = {_column_key(column): value for column, value in row.items() if column.strip()}


def pick(row: dict[str, str], field: str) -> str:
    normalized = row.columns if isinstance(row, _PreparedRow) else {
        _column_key(column): value for column, value in row.items() if column.strip()}
    if is_neac_model(normalized):
        if field == 'date':
            return model_date(normalized)
        if field == 'neighborhood':
            adjacent = ('coluna1', 'coluna3') if 'ano' in normalized else ('coluna3', 'coluna1')
            return str(normalized.get('bairro') or normalized.get('neacbairroadjacente')
                       or next((normalized[name] for name in adjacent if normalized.get(name)), '')).strip()
    for alias in ALIASES[field]:
        value = normalized.get(_column_key(alias))
        if value is not None and str(value).strip():
            return str(value).strip()
    return ""


def structured_instrument(row: dict[str, str]) -> str:
    """Meio informado em coluna própria da fonte; vazio quando ausente ou genérico."""
    normalized = {key(column): value for column, value in row.items() if column.strip()}
    for alias in ALIASES["instrument"]:
        value = normalized.get(key(alias))
        if value:
            group = mvi_instrument(str(value))
            if group != "Não identificado":
                return group
    return ""


def declared_instrument(row: dict[str, str], reviewed: str | None = None,
                        linked: dict[str, str] | None = None) -> str:
    """Prioriza meio estruturado; depois a conferência humana do relato; por fim as regras.

    ``linked`` traz o relato da ocorrência de mesmo número (o MVI CAD vem da grade de
    envolvidos, quase sempre sem relato), lido só quando o próprio registro não indica o meio.
    """
    return structured_instrument(row) or reviewed or probable_instrument(row, linked)


@dataclass(frozen=True)
class Record:
    natural_key: str
    event_date: str
    year: int
    municipality: str
    occurrence: str
    victim: str
    nature: str
    category: str
    eligible: bool
    reason: str
    indicators: tuple[str, ...]


def normalize(source: str, row: dict[str, str]) -> Record:
    if source not in SOURCES:
        raise ValueError("Fonte desconhecida")
    row = _PreparedRow(row)
    when = event_date(pick(row, "date"))
    occurrence = pick(row, "occurrence")
    city = pick(row, "city")
    if key(city) == "tanquedarca":
        city = "Tanque d'Arca"
    victim = pick(row, "victim")
    nic = pick(row, "nic")
    nature = pick(row, "dispatch") if source in {"mvi_cad", "guarnicoes"} else ""
    nature = nature or pick(row, 'neac_type' if source == 'mvi_neac' else 'type')
    if not when:
        raise ValueError("Data do fato inválida ou ausente")
    if not city:
        raise ValueError("Município ausente")
    if source.startswith("mvi_"):
        indicators: tuple[str, ...] = ()
        if not (meaningful(victim) or meaningful(nic)):
            raise ValueError("Vítima sem identidade confiável")
        identity = key(nic) or key(victim)
        if occurrence:
            natural_key = f"{when.year}|{key(occurrence)}|{identity}"
        elif source == "mvi_neac" and len(victim.split()) >= 2 and any(
            pick(row, field) for field in ("age", "sex", "address", "neighborhood")
        ):
            context = "|".join(key(pick(row, field)) for field in
                               ("age", "sex", "address", "neighborhood"))
            natural_key = f"{when.isoformat()}|{key(city)}|{key(victim)}|{context}"
        else:
            raise ValueError("Sem ocorrência e contexto estável para identificar a vítima")
        category = mvi_class(nature) or ""
        eligible = bool(category)
        reason = "" if eligible else "Natureza fora da regra MVI"
        if source == "mvi_cad":
            death_value = pick(row, "death")
            inferred = infer_consumed_cad_homicide(row) if not death_value or not category else None
            if inferred and not category and not any(term in key(nature) for term in
                    ("culposo", "transito", "intervencao", "resistencia")):
                category = inferred
            if not victim_role(pick(row, "role")):
                eligible, reason = False, "Envolvimento não é vítima"
            elif not death_confirmed(death_value):
                eligible = False
                reason = ("Relato sugere morte violenta; confirmação humana pendente" if inferred
                          else "Óbito da vítima não confirmado; revisar relato" if category
                          else "Natureza e óbito não confirmados; revisar relato")
    elif source == "armas":
        natural_key = arm_identity(row, occurrence, when.year)
        category = arm_field(row, "type") or "Não informado"
        indicators = ()
        eligible, reason = True, ""
    elif source == "drogas":
        natural_key = drug_identity(row, when.year)
        category = drug_type(row)
        indicators = ()
        eligible, reason = (False, SUPPORT_NOTE) if drug_support_row(row) else (True, "")
    elif source == "guarnicoes":
        natural_key = team_identity(row, occurrence, when.year)
        category = canonical_team(team_field(row, "team"))
        indicators = ()
        eligible, reason = True, ""
    else:
        if not occurrence:
            raise ValueError("Número da ocorrência ausente; revisar chave natural")
        natural_key = f"{when.year}|{key(occurrence)}"
        category = ""
        labels: list[str] = []
        if source == "ocorrencias":
            classification = " ".join(str(value) for column, value in row.items()
                                      if value and any(term in _column_key(column) for term in
                                      ("tipificacao", "tipicidade", "natureza", "indicadorcriminal",
                                       "tipodeocorrencia", "classificacao")))
            cvp = cvp_class(classification or nature)
            category = "CVP " + cvp if cvp else ""
            if cvp:
                labels.append("CVP")
            attempt_text = event_text(row)
            if homicide_attempt(attempt_text or nature, pick(row, "solution")):
                labels.append("Tentativa de homicídio")
                category = category or "Tentativa de homicídio"
            if elaborated_tco(pick(row, "tco_solution")):
                labels.append("TCO")
            for action in ("Mandados", "Visitas", "Sossego"):
                if operational_action(row, action)[0]:
                    labels.append(action)
            warrant = warrant_outcome(row)
            if warrant:
                labels.append(f"Mandado:{warrant['status']}")
            labels.extend(vehicle_labels(row))
            domestic_status = domestic_triage(row)["status"]
            if domestic_status == "recognized":
                labels.append("Doméstica")
            elif domestic_status in {"pending", "excluded", "outside"}:
                labels.append(f"Doméstica:{domestic_status}")
        indicators = tuple(labels)
        eligible, reason = True, ""
    return Record(natural_key, when.isoformat(), when.year, city, occurrence, victim,
                  nature, category, eligible, reason, indicators)
