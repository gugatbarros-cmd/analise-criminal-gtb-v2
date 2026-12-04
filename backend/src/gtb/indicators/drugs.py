"""Indicadores provisórios da planilha de drogas conforme funções do legado."""

import hashlib
import json
import re

from gtb.indicators.rules import key

FIELDS = {
    "type": ("tipo de droga", "substancia", "entorpecente", "droga", "drogas", "drogras"),
    "quantity": ("quantidade apreendida", "quantidade", "peso", "massa", "qtd"),
    "unit": ("unidade de medida", "unidade", "medida"),
    "location": ("local da apreensao", "local do fato", "bairro", "localidade",
                 "logradouro", "endereco"),
}


def drug_field(row: dict[str, str], field: str) -> str:
    headers = [(key(column), str(value).strip()) for column, value in row.items()]
    for alias in FIELDS[field]:
        wanted = key(alias)
        for column, value in headers:
            if column == wanted and value:
                return value
        for column, value in headers:
            if column.startswith(wanted) and value and "id" not in column[:2] and "fk" not in column[:2]:
                return value
    return ""


SUPPORT_NOTE = "Registro de apoio: drogas contam somente para o titular da ocorrência"


def drug_support_row(row: dict[str, str]) -> bool:
    """Linha da guarnição de apoio; o mesmo material já consta na linha do titular.

    O CAD repete a droga para cada guarnição envolvida (titular e apoio). Somar as
    linhas de apoio conta o mesmo material duas ou mais vezes.
    """
    for column, value in row.items():
        if key(column).startswith("titularouapoio"):
            answer = key(str(value))
            return answer in {"ap", "a"} or answer.startswith("apoio")
    return False


def drug_identity(row: dict[str, str], year: int) -> str:
    for column, value in row.items():
        if "idocordespcenvldrog" in key(column) and str(value).strip():
            return f"{year}|drug-id:{key(str(value))}"
    canonical = {key(column): str(value).strip() for column, value in row.items()}
    digest = hashlib.sha256(json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return f"{year}|drug-row:{digest}"


def drug_type(row: dict[str, str]) -> str:
    explicit = drug_field(row, "type")
    if explicit:
        return explicit
    text = key(" ".join(str(value) for value in row.values()))
    for name, pattern in (("Maconha", "maconha|cannabis"), ("Cocaína", "cocaina"),
                          ("Crack", "crack"), ("Ecstasy/MDMA", "ecstasy|mdma"),
                          ("LSD", "lsd"), ("Skunk", "skunk"),
                          ("Pasta base", "pastabase"), ("Inalantes", "lolo|inalante")):
        if re.search(pattern, text):
            return name
    return "Não informado"


def drug_quantity(row: dict[str, str]) -> float | None:
    value = drug_field(row, "quantity")
    if not value:
        return None
    normalized = value.replace(".", "").replace(",", ".") if "," in value else value
    match = re.search(r"-?\d+(?:\.\d+)?", normalized)
    quantity = float(match.group()) if match else None
    return quantity if quantity is not None and quantity >= 0 else None


def drug_weight_grams(row: dict[str, str]) -> float | None:
    if drug_support_row(row):
        return None
    quantity = drug_quantity(row)
    if quantity is None:
        return None
    headers = " ".join(column for column in row if key(column).startswith(
        ("quantidade", "peso", "massa", "qtd")))
    text = key(" ".join((drug_field(row, "unit"), headers, drug_field(row, "quantity"))))
    if re.search(r"kg|quilo|quilograma", text):
        return quantity * 1000
    if re.search(r"mg|miligrama", text):
        return quantity / 1000
    if re.search(r"grama|grs|gr|g", text):
        return quantity
    return None


# Tipo de ocorrência (COP, TCO, flagrante...): vem da base de ocorrências, pelo número do
# boletim. No CAD, o boletim da planilha de drogas é o início do "Nº Ocorrência".
PROCEDURE_EMPTY = "Sem tipo informado"
PROCEDURE_NOT_FOUND = "Ocorrência não encontrada"
PROCEDURE_CONFLICT = "Tipo divergente"
OCCURRENCE_NUMBER_KEYS = ("noocorrencia", "nocorrencia", "numerodaocorrencia", "numeroocorrencia")
OCCURRENCE_PROCEDURE_KEY = "tipododespachonogeral"
BULLETIN_DIGITS = 7


def procedure_label(value: object) -> str:
    text = " ".join(str(value or "").split())
    return text or PROCEDURE_EMPTY


def procedure_index(pairs) -> dict[str, str]:
    """Número da ocorrência (bloco antes da barra e seus 7 primeiros dígitos) -> tipo."""
    index: dict[str, str] = {}
    for number, kind in pairs:
        block = re.sub(r"\D", "", str(number or "").split("/")[0])
        if not block:
            continue
        label = procedure_label(kind)
        for code in {block, block[:BULLETIN_DIGITS]}:
            index[code] = label if index.get(code, label) == label else PROCEDURE_CONFLICT
    return index


def drug_bulletin(row: dict[str, str]) -> str:
    for column, value in row.items():
        if key(column) == "boletim":
            return re.sub(r"\D", "", str(value))
    return ""


def drug_procedure(row: dict[str, str], index: dict[str, str]) -> str:
    bulletin = drug_bulletin(row)
    if not bulletin:
        return PROCEDURE_NOT_FOUND
    return index.get(bulletin) or index.get(bulletin.lstrip("0")) or PROCEDURE_NOT_FOUND


def wanted_procedures(values: list[str] | None) -> set[str] | None:
    chosen = {key(value) for value in values or [] if str(value).strip()}
    return chosen or None
