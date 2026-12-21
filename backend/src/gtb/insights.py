"""Fatos para a central de inteligência, sem nomes, documentos ou relatos.

Cada linha agrega registros iguais em data, hora, local e classificação. Do relato
ficam apenas marcadores derivados (por exemplo, "Motocicleta"); o texto não sai
do computador. Os cálculos de alertas, séries, projeções e boletins são feitos
sobre estes fatos, no aplicativo local e na consulta online.
"""

import json
import re

from gtb.indicators.dynamics import chosen_motive, neac_markers, record_rule_motive
from gtb.indicators.mvi_narrative import infer_narrative_instrument, narrative_values
from gtb.indicators.mvi_time import _hour, mvi_hour
from gtb.indicators.rules import key, plain
from gtb.indicators.teams import canonical_team, team_complexity, team_field, team_group
from gtb.ingestion.adapters.normalize import pick, structured_instrument
from gtb.map_location import incident_location
from gtb.rural_location import occurrence_places, refine_neighborhood, unify_spellings

# Marcadores procurados no relato e nos campos de meio empregado. A lista é
# conservadora: só termos explícitos, sem inferir circunstâncias ausentes.
TAGS = (
    ("Arma de fogo", re.compile(r"\b(?:arma de fogo|dispar\w*|tiros?|balead[oa]|pistola|revolver|"
                                r"espingarda|escopeta|garrucha|fuzil|simulacro)\b")),
    ("Arma branca", re.compile(r"\b(?:arma branca|faca|facao|peixeira|canivete|punhal|"
                               r"esfaquead[oa]|facad[ao]|perfuro ?cortante)\b")),
    ("Motocicleta", re.compile(r"\b(?:moto|motos|motocicleta\w*|motoqueiro\w*|garupa)\b")),
    ("Automóvel", re.compile(r"\b(?:carro|automovel|veiculo|caminhonete|camionete)\b")),
    ("Residência", re.compile(r"\b(?:residencia|casa da vitima|domicilio|imovel residencial)\b")),
    ("Via pública", re.compile(r"\b(?:via publica|em plena rua|na rua|calcada)\b")),
    ("Comércio", re.compile(r"\b(?:estabelecimento comercial|comercio|loja|mercadinho|"
                            r"supermercado|farmacia|posto de combustivel|bar)\b")),
    ("Celular", re.compile(r"\b(?:celular|aparelho telefonico|smartphone|iphone)\b")),
    ("Dois ou mais autores", re.compile(r"\b(?:dois|tres|dupla|trio|elementos|individuos|"
                                        r"comparsas?|bando)\b")),
    ("Embriaguez", re.compile(r"\b(?:embriaguez|embriagad[oa]|alcoolizad[oa]|bebida alcoolica)\b")),
)
NARRATIVE_SOURCES = {"mvi_cad", "mvi_neac", "ocorrencias"}


def record_hour(row: dict) -> int | None:
    """Hora informada; a data sem horário nunca vira meia-noite."""
    hour = mvi_hour(row)
    if hour is None:
        hour = _hour(pick(row, "date"), allow_compact=False)
    return hour


def incident_neighborhood(source: str, row: dict) -> str:
    """Bairro do fato. No NEAC, o bairro simples pode ser o domicílio da vítima."""
    columns = {key(name): value for name, value in row.items() if name.strip()}
    for alias in ("bairro ocorrencia", "bairro da ocorrencia", "bairro do fato",
                  "comunidade ocorrencia"):
        value = str(columns.get(key(alias)) or "").strip()
        if value:
            return value[:100]
    return "" if source == "mvi_neac" else pick(row, "neighborhood")[:100].strip()


def narrative_tags(source: str, row: dict, reviewed: str | None = None,
                   motive: str | None = None) -> list[str]:
    if source not in NARRATIVE_SOURCES:
        return []
    text = plain(" ".join([*narrative_values(row), pick(row, "instrument")]))
    tags = {label for label, pattern in TAGS if pattern.search(text)}
    instrument = ""
    if source in {"mvi_cad", "mvi_neac"}:
        # Coluna própria primeiro (o NEAC informa PAF, BRANCA...), depois conferência e relato.
        instrument = structured_instrument(row) or reviewed or infer_narrative_instrument(row)
    if instrument in {"Arma de fogo", "Arma branca"}:
        tags.add(instrument)
    if source == "mvi_neac":
        tags.update(neac_markers(row))
    if motive:
        tags.add(f"Motivação: {motive}")
    return sorted(tags)


def record_motive(source: str, natural_key: str, row_hash: str, indicators, fields: dict,
                  lookup: dict) -> str | None:
    """Motivação de MVI e tentativas: decisão humana, IA comprovada ou regra."""
    if source not in {"mvi_cad", "mvi_neac"} and not (
            source == "ocorrencias" and "Tentativa de homicídio" in (indicators or [])):
        return None
    ai, confidence, found, reviewed = lookup.get((source, natural_key, row_hash), (None, 0, False, None))
    return chosen_motive(record_rule_motive(fields), (ai, confidence or 0, bool(found)) if ai else None,
                         reviewed)


def insights_dataset(store) -> dict:
    with store.lock, store._connect() as db:
        records = db.execute("""SELECT v.source,v.event_date,v.municipality,v.nature,v.category,
            v.eligible,v.indicators,v.raw_json,m.latitude,m.longitude,o.instrument,v.occurrence,
            v.natural_key,v.row_hash
            FROM record_versions v LEFT JOIN narrative_instrument_overrides o
              ON v.source = o.source AND v.natural_key = o.natural_key AND v.row_hash = o.row_hash LEFT JOIN map_location_overrides m
              ON v.source = m.source AND v.natural_key = m.natural_key AND v.row_hash = m.row_hash
            WHERE v.is_current ORDER BY v.source,v.event_date,v.natural_key""").fetchall()
        updated = db.execute("SELECT max(imported_at) FROM import_batches").fetchone()[0]
        goals = store.goals()
    motives = store.motive_lookup() if hasattr(store, "motive_lookup") else {}
    parsed = [json.loads(record[7]) for record in records]
    places = occurrence_places((record[11], fields) for record, fields in zip(records, parsed)
                               if record[0] == "ocorrencias")
    located = [record[0] in NARRATIVE_SOURCES and record[5] for record in records]
    neighborhoods = unify_spellings([
        (record[2] or "", refine_neighborhood(incident_neighborhood(record[0], fields), fields,
                                              places, record[11]) if wanted else "")
        for record, fields, wanted in zip(records, parsed, located)])
    groups: dict[tuple, dict] = {}
    for (source, day, city, nature, category, eligible, indicators, _raw, manual_lat, manual_lon,
         reviewed, _occurrence, natural_key, row_hash), fields, wanted, refined in zip(
            records, parsed, located, neighborhoods):
        hour = record_hour(fields)
        street = neighborhood = ""
        latitude = longitude = None
        if wanted:
            location = incident_location(source, fields) or {}
            street = location.get("street", "")
            neighborhood = refined
            latitude, longitude = location.get("latitude"), location.get("longitude")
            if manual_lat is not None and manual_lon is not None:
                latitude, longitude = manual_lat, manual_lon
        group, points = "", 0
        if source == "guarnicoes":
            group = team_group(canonical_team(team_field(fields, "team")))
            points = team_complexity(nature or "", pick(fields, "solution"))[0]
        tags = (narrative_tags(source, fields, reviewed,
                               record_motive(source, natural_key, row_hash, indicators, fields, motives))
                if eligible else [])
        identity = (source, day.isoformat(), hour, city, neighborhood, street, latitude, longitude,
                    nature or "", category or "", eligible, tuple(sorted(indicators)), group,
                    tuple(tags))
        fact = groups.setdefault(identity, {
            "source": source, "date": day.isoformat(), "hour": hour, "city": city,
            "neighborhood": neighborhood[:100], "street": street[:160],
            "latitude": latitude, "longitude": longitude,
            "nature": nature or "", "category": category or "", "eligible": eligible,
            "indicators": sorted(indicators), "teamGroup": group, "tags": tags,
            "records": 0, "points": 0,
        })
        fact["records"] += 1
        fact["points"] += points
    return {"rows": list(groups.values()), "goals": goals,
            "updatedAt": str(updated) if updated else None}
