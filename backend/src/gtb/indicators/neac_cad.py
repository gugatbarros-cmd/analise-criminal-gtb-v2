"""Confirmação das MVI do NEAC no CAD: procura cada vítima do NEAC nas pessoas e ocorrências do CAD.

O NEAC não traz o número da ocorrência, por isso a busca usa o nome da vítima, a data e o
município. O NEAC registra a data do óbito; no CAD a vítima pode aparecer antes (tentativa que
evoluiu) ou com outra natureza (morte a esclarecer, achado de cadáver). Sem o nome no CAD,
aponta a ocorrência letal do mesmo município e dia como provável, sempre para conferência.
Os dados do CAD ficam só neste computador.
"""

import re
from collections import defaultdict
from datetime import date

from gtb.cad.iml_check import name_score, similar_name
from gtb.indicators.mvi_narrative import cad_attempted_mvi
from gtb.indicators.rules import key, plain

STATUSES = {
    "confirmado": "Confirmado no MVI CAD",
    "tentativa_evoluiu": "No CAD como tentativa: evoluiu para óbito",
    "fora_mvi_cad": "No CAD com natureza letal, mas fora do MVI CAD",
    "outra_natureza": "Vítima no CAD em outra natureza: conferir",
    "provavel_sem_nome": "Ocorrência letal do mesmo dia e município, com outro nome ou sem nome: conferir",
    "nao_localizado": "Não localizado no CAD",
}
# Ordem de preferência quando a mesma vítima aparece em mais de um registro do CAD.
RANK = {"confirmado": 0, "tentativa_evoluiu": 1, "fora_mvi_cad": 2, "outra_natureza": 3}
# Dias entre o registro no CAD e o óbito no NEAC: tentativas podem levar meses até a morte.
WINDOW = {"confirmado": 30, "tentativa_evoluiu": 180, "fora_mvi_cad": 30, "outra_natureza": 30}
EARLY_DAYS = 2  # NEAC pode registrar o óbito até dois dias antes da ocorrência do CAD (madrugada, lançamento)
LETHAL = re.compile(r"homicid|feminicid|latrocin|morte|cadaver|obito")
NAMELESS_DAYS = 1


def lethal_nature(nature: str | None) -> bool:
    return bool(LETHAL.search(plain(nature or "")))


def cad_status(nature: str | None, eligible: bool, is_victim: bool) -> str | None:
    """Situação de um registro de pessoa do CAD para confirmar um óbito do NEAC."""
    if eligible:
        return "confirmado"
    if cad_attempted_mvi(nature or ""):
        return "tentativa_evoluiu"
    if lethal_nature(nature):
        return "fora_mvi_cad"
    return "outra_natureza" if is_victim else None


def same_victim(neac_name: str, cad_name: str, same_city: bool) -> tuple[bool, bool]:
    """(compatível, grafia aproximada). Grafia aproximada só vale no mesmo município."""
    if similar_name(neac_name, cad_name):
        return True, False
    if same_city and name_score(neac_name, cad_name) >= 0.9:
        return True, True
    return False, False


def nameless_rank(nature: str | None) -> int | None:
    text = plain(nature or "")
    if re.search(r"homicid|feminicid|latrocin", text) and not cad_attempted_mvi(nature or ""):
        return 0
    if re.search(r"cadaver|morte a esclarecer", text):
        return 1
    if cad_attempted_mvi(nature or ""):
        return 2
    return None


def confirm_neac_in_cad(neac: list[dict], people: list[dict], occurrences: list[dict],
                        limit_nameless: int = 3) -> list[dict]:
    """Para cada vítima do NEAC, o melhor registro do CAD e a situação da confirmação.

    neac: victim, event_date (date), municipality, natural_key, instrument.
    people: pessoas do CAD (occurrence, victim, event_date, municipality, nature, eligible,
    is_victim, reason, natural_key). occurrences: ocorrências do CAD sem nome (occurrence,
    event_date, municipality, nature).
    """
    by_first: dict[str, list[dict]] = defaultdict(list)
    for person in people:
        words = plain(person["victim"] or "").split()
        if words:
            by_first[words[0]].append(person)
    lethal_by_day: dict[tuple[str, date], list[dict]] = defaultdict(list)
    for item in occurrences:
        rank = nameless_rank(item["nature"])
        if rank is not None:
            lethal_by_day[(key(item["municipality"]), item["event_date"])].append(
                {"occurrence": item["occurrence"], "event_date": item["event_date"],
                 "municipality": item["municipality"], "nature": item["nature"], "victim": "", "rank": rank})
    # Vítimas de MVI no CAD com nome muito diferente do NEAC: entram como candidatas do mesmo dia.
    for person in people:
        rank = -1 if person["eligible"] else nameless_rank(person["nature"]) if person["is_victim"] else None
        if rank is not None:
            lethal_by_day[(key(person["municipality"]), person["event_date"])].append(
                {"occurrence": person["occurrence"], "event_date": person["event_date"],
                 "municipality": person["municipality"], "nature": person["nature"],
                 "victim": person["victim"], "natural_key": person.get("natural_key"), "rank": rank})
    # 1ª passada: pelo nome. 2ª: ocorrências do dia para quem não foi achado pelo nome, sem
    # reutilizar a pessoa do CAD já ligada a outra vítima; a ocorrência já ligada continua
    # candidata (pode ser duplo homicídio), com o nome da vítima do NEAC a que se ligou.
    results = []
    for row in neac:
        words = plain(row["victim"] or "").split()
        best = None
        for person in by_first.get(words[0], []) if words else []:
            days = (row["event_date"] - person["event_date"]).days
            status = cad_status(person["nature"], person["eligible"], person["is_victim"])
            if status is None or not -EARLY_DAYS <= days <= WINDOW[status]:
                continue
            same_city = key(row["municipality"]) == key(person["municipality"])
            ok, fuzzy = same_victim(row["victim"], person["victim"], same_city)
            if not ok:
                continue
            score = (RANK[status], fuzzy, not same_city, abs(days), key(row["victim"]) != key(person["victim"]))
            if best is None or score < best[0]:
                best = (score, status, {**person, "days_before": days, "same_city": same_city,
                                        "fuzzy_name": fuzzy})
        result = {"neac": row, "status": "nao_localizado", "cad": None, "candidates": []}
        if best:
            result.update(status=best[1], cad=best[2])
        results.append(result)
    claimed_people = {item["cad"].get("natural_key") for item in results if item["cad"]}
    claimed_occurrences = {key(item["cad"]["occurrence"]): item["neac"]["victim"] for item in results if item["cad"]}
    for result in results:
        if result["cad"]:
            continue
        row = result["neac"]
        city = key(row["municipality"])
        found = []
        for offset in range(-NAMELESS_DAYS, NAMELESS_DAYS + 1):
            day = date.fromordinal(row["event_date"].toordinal() + offset)
            found += [{**item, "days_before": -offset} for item in lethal_by_day.get((city, day), [])
                      if not (item.get("natural_key") and item["natural_key"] in claimed_people)]
        found.sort(key=lambda item: (item["rank"], abs(item["days_before"]), not item["victim"], item["occurrence"] or ""))
        unique: dict[str, dict] = {}
        for item in found:  # uma linha por ocorrência, com o nome do CAD quando houver
            unique.setdefault(key(item["occurrence"]) or str(len(unique)), item)
        if unique:
            result.update(status="provavel_sem_nome", candidates=[
                {**{key_: value for key_, value in item.items() if key_ != "rank"},
                 "linked_to": claimed_occurrences.get(key(item["occurrence"]), "")}
                for item in list(unique.values())[:limit_nameless]])
    return results
