"""Vínculos entre registros e risco em violência doméstica.

Usa nomes, telefones e endereços: o resultado é pessoal e só existe no GTB local,
para administradores. Nada daqui entra nos fatos da central nem na sincronização.

- Histórico antes da morte: ocorrências anteriores em que a vítima de MVI aparece
  como solicitante ou citada pelo nome completo no relato.
- Endereços recorrentes: o mesmo endereço (ou ocorrências vinculadas) com repetidos
  fatos violentos, drogas ou armas.
- Risco doméstico: casos agrupados por endereço, solicitante ou telefone, com
  reincidência, escalada e fatores de risco inspirados no Formulário Nacional de
  Avaliação de Risco (Lei 14.149/2021). É triagem para priorizar visitas, não laudo.
"""

import re
from collections import defaultdict
from datetime import date, timedelta

from gtb.indicators.mvi_narrative import narrative_values
from gtb.indicators.rules import key, plain

GENERIC_NAMES = {"nao informado", "ni", "desconhecido", "vitima", "sem nome", "anonimo",
                 "nao identificado", "ignorado", "a esclarecer"}
NAME_PARTICLES = {"da", "de", "do", "das", "dos", "e"}
GENERIC_STREETS = {"", "ni", "naoinformado", "zonarural", "sitio", "povoado", "semnumero", "sn",
                   "centro", "rua", "avenida", "rodovia", "br", "al"}

VIOLENT = re.compile(r"homicidio|feminicidio|latrocinio|roubo|disparo|arma|lesao corporal|"
                     r"ameaca|violencia|estupro|rixa|vias de fato|trafico|droga|entorpecente|"
                     r"medida protetiva|sequestro|carcere|extorsao")

# Gravidade crescente para medir escalada dentro do mesmo caso doméstico.
SEVERITY = (
    (5, re.compile(r"feminicidio|homicidio")),
    (4, re.compile(r"tentativa de (?:feminicidio|homicidio)|estupro|carcere|sequestro")),
    (3, re.compile(r"descumprimento de medida|lesao corporal|perseguicao|stalking")),
    (2, re.compile(r"violencia (?:contra a mulher|fisica|psicologica)|vias de fato|dano")),
    (1, re.compile(r"ameaca|injuria|difamacao|calunia|perturbacao")),
)
RISK_FACTORS = (
    ("Arma de fogo", 3, re.compile(r"\b(?:arma de fogo|revolver|pistola|espingarda|garrucha|dispar\w*)\b")),
    ("Ameaça de morte", 3, re.compile(r"\b(?:ameac\w* (?:de )?mat\w*|ameac\w* de morte|vou te matar|"
                                      r"ia matar|iria matar|disse que (?:a )?mataria)\b")),
    ("Estrangulamento ou sufocação", 3, re.compile(r"\b(?:estrangul\w*|esgan\w*|sufoc\w*|"
                                                   r"enforc\w*|apertou o pescoco)\b")),
    ("Descumprimento de medida protetiva", 3, re.compile(r"\bdescumpr\w* (?:a |da |de )?medida\w*\b")),
    ("Arma branca", 2, re.compile(r"\b(?:faca|facao|peixeira|canivete|arma branca|tesoura)\b")),
    ("Gestante", 2, re.compile(r"\b(?:gravida|gestante|gestacao)\b")),
    ("Separação recente ou não aceita", 1, re.compile(r"\b(?:separa\w*|termino|nao aceita\w*|"
                                                     r"fim do relacionamento|ex[ -]?companheir\w*)\b")),
    ("Ciúme ou controle", 1, re.compile(r"\b(?:ciume\w*|ciument\w*|controla\w*|persegu\w*)\b")),
    ("Álcool ou drogas", 1, re.compile(r"\b(?:embriagad\w*|alcooliz\w*|bebad\w*|drogad\w*|"
                                       r"sob efeito)\b")),
    ("Crianças presentes", 1, re.compile(r"\b(?:filhos? (?:presenc\w*|menores)|na frente d[oa]s? filh\w*|"
                                         r"crianca\w* presenc\w*)\b")),
)


def _field(row: dict, *names: str) -> str:
    wanted = {key(name) for name in names}
    for column, value in row.items():
        if key(column) in wanted and str(value or "").strip():
            return str(value).strip()
    return ""


def person_key(name: str) -> str:
    """Nome completo normalizado; vazio se genérico ou com menos de dois nomes."""
    text = re.sub(r"[^a-z ]+", " ", plain(name))
    text = " ".join(text.split())
    if text in GENERIC_NAMES:
        return ""
    tokens = [token for token in text.split() if token not in NAME_PARTICLES]
    return text if len(tokens) >= 2 and len(text) >= 8 else ""


def phone_key(value: str) -> str:
    digits = re.sub(r"\D+", "", value or "")
    digits = digits[-9:] if len(digits) >= 8 else ""
    return digits if digits and len(set(digits)) > 2 else ""


def address_key(row: dict, city: str) -> str:
    """Logradouro + número + bairro + município; vazio quando genérico demais."""
    street = _field(row, "Logradouro", "Endereço", "Endereco", "Rua")
    number = re.sub(r"\D+", "", _field(row, "Nº", "N°", "Número", "Numero", "No"))
    district = _field(row, "Bairro")
    street_key = key(street)
    if street_key in GENERIC_STREETS or len(street_key) < 6:
        return ""
    if not number:
        return ""
    return "|".join([key(city), street_key, number, key(district)])


def address_label(row: dict) -> str:
    parts = [_field(row, "Logradouro", "Endereço", "Endereco"), _field(row, "Nº", "N°", "Número", "Numero"),
             _field(row, "Bairro")]
    return ", ".join(part for part in parts if part)


class _Union:
    def __init__(self):
        self.parent: dict[int, int] = {}

    def find(self, item: int) -> int:
        self.parent.setdefault(item, item)
        while self.parent[item] != item:
            self.parent[item] = self.parent[self.parent[item]]
            item = self.parent[item]
        return item

    def join(self, first: int, second: int) -> None:
        self.parent[self.find(first)] = self.find(second)


def severity(nature: str) -> int:
    text = plain(nature)
    return next((level for level, pattern in SEVERITY if pattern.search(text)), 1)


def risk_factors(texts: list[str]) -> list[tuple[str, int]]:
    joined = plain(" ".join(texts))
    return [(label, weight) for label, weight, pattern in RISK_FACTORS if pattern.search(joined)]


# ------------------------------------------------------------- Risco doméstico

def _case_keys(record: dict) -> list[str]:
    fields = record["fields"]
    keys = [address_key(fields, record["city"]),
            "p:" + person_key(_field(fields, "Nome do Solicitante", "Solicitante", "Vítima", "Vitima")),
            "t:" + phone_key(_field(fields, "Telefone do Solicitante", "Telefone"))]
    return [item for item in keys if item and not item.endswith(":")]


# Uma chave presente em muitos registros é institucional (delegacia, 190, a própria guarnição).
MAX_KEY_SHARE = 12


def domestic_risk(records: list[dict], reference: date, limit: int = 200) -> dict:
    """``records``: ocorrências domésticas e de medida protetiva, com ``fields`` (linha original)."""
    union = _Union()
    owners: dict[str, int] = {}
    keys = [_case_keys(record) for record in records]
    frequency: dict[str, int] = defaultdict(int)
    for items in keys:
        for item in set(items):
            frequency[item] += 1
    for index, items in enumerate(keys):
        union.find(index)
        for item in items:
            if frequency[item] <= MAX_KEY_SHARE:
                if item in owners:
                    union.join(index, owners[item])
                else:
                    owners[item] = index
    groups: dict[int, list[int]] = defaultdict(list)
    for index in range(len(records)):
        groups[union.find(index)].append(index)
    cases = []
    for members in groups.values():
        items = sorted((records[index] for index in members), key=lambda item: item["date"])
        domestic = [item for item in items if not item["protective"]]
        if not domestic:
            continue
        factors: dict[str, int] = {}
        for item in domestic:
            for label, weight in risk_factors(narrative_values(item["fields"])):
                factors[label] = weight
        levels = [severity(item["nature"]) for item in domestic]
        escalation = len(levels) >= 2 and levels[-1] > max(levels[:-1])
        last = domestic[-1]["date"]
        recent = (reference - last).days <= 90
        protective = any(item["protective"] for item in items) or "Descumprimento de medida protetiva" in factors
        repeat = len(domestic) - 1
        score = min(6, 2 * repeat) + sum(factors.values()) + (2 if escalation else 0) + (2 if recent else 0) \
            + (1 if protective else 0)
        level = "alto" if score >= 9 else "médio" if score >= 5 else "baixo"
        if level == "baixo" and not repeat:
            continue
        first = domestic[0]["fields"]
        cases.append({
            "score": score, "level": level, "occurrences": len(domestic), "escalation": escalation,
            "recent": recent, "protective": protective, "first_date": str(domestic[0]["date"]),
            "last_date": str(last), "city": domestic[-1]["city"],
            "address": address_label(domestic[-1]["fields"]) or address_label(first),
            "requester": _field(domestic[-1]["fields"], "Nome do Solicitante", "Solicitante"),
            "factors": sorted(factors, key=lambda label: (-factors[label], label)),
            "history": [{"date": str(item["date"]), "occurrence": item["occurrence"], "nature": item["nature"],
                         "protective": item["protective"]} for item in items][-12:],
        })
    cases.sort(key=lambda case: (-case["score"], -int(case["last_date"].replace("-", ""))))
    summary = {level: sum(1 for case in cases if case["level"] == level) for level in ("alto", "médio", "baixo")}
    return {"reference": str(reference), "total": len(cases), "summary": summary, "cases": cases[:limit]}


# ------------------------------------------------------------------ Vínculos

def prior_contacts(victims: list[dict], occurrences: list[dict], window_days: int = 730) -> list[dict]:
    """Ocorrências anteriores em que a vítima aparece como solicitante ou pelo nome no relato."""
    by_name: dict[str, list[dict]] = defaultdict(list)
    by_token: dict[str, set[str]] = defaultdict(set)
    for victim in victims:
        name = person_key(victim["victim"])
        if not name:
            continue
        by_name[name].append(victim)
        tokens = [token for token in name.split() if token not in NAME_PARTICLES]
        by_token[tokens[-1]].add(name)
    found: dict[tuple, list[dict]] = defaultdict(list)
    for occurrence in occurrences:
        fields = occurrence["fields"]
        requester = person_key(_field(fields, "Nome do Solicitante", "Solicitante"))
        matches = {(requester, "solicitante")} if requester in by_name else set()
        text = " " + " ".join(" ".join(re.sub(r"[^a-z ]+", " ", plain(value)).split())
                              for value in narrative_values(fields)) + " "
        if len(text) > 2:
            for token in set(text.split()) & by_token.keys():
                for name in by_token[token]:
                    if len(name.split()) >= 3 and f" {name} " in text:
                        matches.add((name, "citada no relato"))
        for name, role in matches:
            for victim in by_name[name]:
                gap = (victim["date"] - occurrence["date"]).days
                if 0 < gap <= window_days:
                    found[(victim["source"], victim["natural_key"])].append(
                        {"date": str(occurrence["date"]), "occurrence": occurrence["occurrence"],
                         "nature": occurrence["nature"], "city": occurrence["city"], "role": role,
                         "days_before": gap})
    result = []
    for victims_list in by_name.values():
        for victim in victims_list:
            history = found.get((victim["source"], victim["natural_key"]))
            if history:
                unique = {(item["occurrence"], item["role"]): item for item in history}.values()
                result.append({"victim": victim["victim"], "date": str(victim["date"]), "city": victim["city"],
                               "source": victim["source"], "category": victim["category"],
                               "contacts": sorted(unique, key=lambda item: item["date"])})
    return sorted(result, key=lambda item: item["date"], reverse=True)


def recurring_places(occurrences: list[dict], reference: date, months: int = 24, minimum: int = 3) -> list[dict]:
    """Endereços (e ocorrências vinculadas) com fatos violentos, drogas ou armas repetidos."""
    start = reference - timedelta(days=months * 30)
    selected = [item for item in occurrences if item["date"] >= start and VIOLENT.search(plain(item["nature"]))]
    union = _Union()
    owners: dict[str, int] = {}
    numbers = {re.sub(r"\D+", "", item["occurrence"]): index for index, item in enumerate(selected)
               if re.sub(r"\D+", "", item["occurrence"])}
    for index, item in enumerate(selected):
        union.find(index)
        place = address_key(item["fields"], item["city"])
        if place:
            if place in owners:
                union.join(index, owners[place])
            else:
                owners[place] = index
        linked = re.sub(r"\D+", "", _field(item["fields"], "Ocorrência Vinculada a", "Ocorrencia Vinculada a"))
        if linked and linked in numbers:
            union.join(index, numbers[linked])
    groups: dict[int, list[dict]] = defaultdict(list)
    for index, item in enumerate(selected):
        groups[union.find(index)].append(item)
    places = []
    for items in groups.values():
        if len(items) < minimum:
            continue
        items.sort(key=lambda item: item["date"])
        natures: dict[str, int] = defaultdict(int)
        for item in items:
            natures[item["nature"] or "Não informada"] += 1
        label = next((address_label(item["fields"]) for item in reversed(items) if address_label(item["fields"])), "")
        places.append({"address": label or "Ocorrências vinculadas", "city": items[-1]["city"],
                       "occurrences": len(items), "first_date": str(items[0]["date"]),
                       "last_date": str(items[-1]["date"]),
                       "natures": [{"name": name, "total": total} for name, total in
                                   sorted(natures.items(), key=lambda entry: (-entry[1], entry[0]))],
                       "numbers": [item["occurrence"] for item in items][-15:]})
    places.sort(key=lambda item: item["last_date"], reverse=True)
    return sorted(places, key=lambda item: -item["occurrences"])
