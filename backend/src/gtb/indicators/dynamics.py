"""Motivação provável e dinâmica de mortes violentas e tentativas.

Três camadas, nesta ordem de prioridade:
1. decisão do analista (conferência humana);
2. leitura da IA local com trecho comprovado no relato e confiança suficiente;
3. regras conservadoras sobre o relato (termos explícitos).

No NEAC, as colunas estruturadas de ambiente e antecedente da vítima viram
marcadores próprios. Nenhum nome sai daqui: só categorias.
"""

import re

from gtb.indicators.mvi_narrative import narrative_values
from gtb.indicators.rules import key, plain

MOTIVES = ("Drogas ou facção", "Desentendimento ou rixa", "Passional ou doméstica",
           "Patrimonial", "Vingança ou execução", "Não identificada")
AI_MIN_CONFIDENCE = 0.7

# Ordem importa: a primeira regra com termo explícito vence.
_RULES = (
    ("Patrimonial", re.compile(r"\b(?:latrocinio|roubo|assalt\w*|subtrai\w*|"
                               r"anunciou o assalto|levaram (?:a|o) (?:moto|celular|carro))\b")),
    ("Passional ou doméstica", re.compile(r"\b(?:feminicidio|ciume\w*|ex[ -]?companheir\w*|"
                                          r"ex[ -]?marido|ex[ -]?esposa|ex[ -]?namorad\w*|"
                                          r"companheir[oa] da vitima|maria da penha|"
                                          r"violencia domestica|termino do relacionamento|"
                                          r"nao aceitava (?:a|o) (?:separacao|fim))\b")),
    ("Drogas ou facção", re.compile(r"\b(?:trafico|traficante\w*|boca de fumo|faccao|"
                                    r"organizacao criminosa|divida de drogas?|"
                                    r"comando vermelho|\bpcc\b|ponto de venda de drogas?)\b")),
    ("Vingança ou execução", re.compile(r"\b(?:vinganca|acerto de contas|jurad[oa] de morte|"
                                        r"execucao|executad[oa]|queima de arquivo|"
                                        r"ja havia sido ameacad[oa])\b")),
    ("Desentendimento ou rixa", re.compile(r"\b(?:discussao|discutiram|briga|brigaram|"
                                           r"desentendimento|desavenca|rixa|confusao|"
                                           r"vias de fato|bebedeira)\b")),
)
_NEGATED = re.compile(r"\b(?:nao|sem|nega\w*)\s+(?:\w+\s+){0,2}$")

NEAC_AMBIENT = {"viasoulocaispublicos": "Via pública", "casaouimediacoes": "Residência",
                "locaisermos": "Local ermo"}
NEAC_IGNORED_BACKGROUND = {"ni", "", "naoinformado", "seminformacoes"}


def rule_motive(texts: list[str]) -> str:
    """Motivação por termo explícito; ``Não identificada`` sem evidência."""
    for label, pattern in _RULES:
        for text in texts:
            normalized = plain(text)
            for match in pattern.finditer(normalized):
                if not _NEGATED.search(normalized[max(0, match.start() - 30):match.start()]):
                    return label
    return "Não identificada"


def record_rule_motive(row: dict) -> str:
    return rule_motive(narrative_values(row))


def _column(row: dict, *names: str) -> str:
    wanted = {key(name) for name in names}
    for column, value in row.items():
        if key(column) in wanted and str(value or "").strip():
            return str(value).strip()
    return ""


def neac_markers(row: dict) -> list[str]:
    """Ambiente e antecedente informados nas colunas próprias do NEAC."""
    markers = []
    ambient = NEAC_AMBIENT.get(key(_column(row, "Ambiente")))
    if ambient:
        markers.append(ambient)
    background = _column(row, "Vítima Antecedente", "Vitima Antecedente")
    if key(background) not in NEAC_IGNORED_BACKGROUND:
        markers.append("Antecedente: " + ("nada constatado" if key(background) == "nadaconstatado"
                                          else background[:60]))
    return markers


def chosen_motive(rule: str, ai: tuple[str, float, bool] | None, reviewed: str | None) -> str:
    """Decisão humana > IA comprovada > regra."""
    if reviewed:
        return reviewed
    if ai and ai[0] in MOTIVES and ai[2] and ai[1] >= AI_MIN_CONFIDENCE and ai[0] != "Não identificada":
        return ai[0]
    return rule
