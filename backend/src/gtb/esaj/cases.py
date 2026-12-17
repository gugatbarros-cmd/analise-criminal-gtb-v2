"""Lista local de processos do eSAJ (TJAL) e identificação de pedidos de destruição.

Os dados ficam só neste computador (``data/esaj``) e não entram na sincronização online.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import threading
import unicodedata
from datetime import UTC, datetime
from pathlib import Path

from openpyxl import load_workbook

MAX_LIST_BYTES = 8 * 1024 * 1024
MAX_PROCESSES = 2000
MAX_ROWS = 5000
MAX_COLUMNS = 60
LISTS = {"principal": "processos", "tco": "tco"}
# Número único do CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO (aceita o número sem pontuação).
CNJ = re.compile(r"(?<!\d)(\d{7})-?(\d{2})\.?(\d{4})\.?(\d)\.?(\d{2})\.?(\d{4})(?!\d)")
TJAL = ("8", "02")
STATES = {"pendente", "consultado", "nao_encontrado", "restrito", "fora_tjal", "erro"}
FILTERS = {"todos", "com_pedido", "incineracao", "destruicao", "sem_pedido", "pendentes", "restituicao"}
KINDS = {
    "incineracao": re.compile(r"\bincinera\w*|\bincinere\w*"),
    "destruicao": re.compile(r"\bdestru\w*"),
}
# Termo de restituição ou de devolução de material apreendido (sem acento, minúsculas). "Devolução"
# sozinha não basta: o eSAJ usa a palavra para mandados, autos e cartas precatórias.
RESTITUTION = re.compile(
    r"\btermo de (?:restituicao|devolucao|entrega)"
    r"|\brestitui\w*"
    r"|\bdevolu\w*,? (?:d[aoe]s? |de |dos? )?(?:\w+ ){0,2}(?:materia(?:l|is)|objetos?|bens?\b|arma\w*|aparelhos?|celular\w*"
    r"|veiculos?|valor\w*|fianca|pertences|coisas?|motocicletas?|dinheiro|quantia|apreendid\w*)"
    r"|\bentrega (?:de |dos? |das? )?(?:bens|objetos?|materia(?:l|is)|coisas?|veiculos?|pertences|apreendid\w*)")
NOT_RESTITUTION = re.compile(r"\brestitui\w* (?:de |do |dos )?prazo")
OBJECTS = {
    "drogas": re.compile(r"\bdroga|entorpecente|\bmaconha|\bcocaina|\bcrack\b|substancia"),
    "armas": re.compile(r"\barma\b|\barmas\b|\barmamento|\bmunic(?:ao|oes)|\bespingarda|\brevolver|\bpistola"),
}


def fold(text: str) -> str:
    """Minúsculas sem acentos, para comparar termos com ou sem acentuação."""
    normalized = unicodedata.normalize("NFKD", str(text or "").lower())
    return "".join(char for char in normalized if not unicodedata.combining(char))


def format_cnj(match: re.Match) -> str:
    seq, dv, year, justice, court, origin = match.groups()
    return f"{seq}-{dv}.{year}.{justice}.{court}.{origin}"


def cnj_valid(number: str) -> bool:
    """Confere o dígito verificador (módulo 97, Resolução CNJ 65/2008)."""
    match = CNJ.fullmatch(number)
    if not match:
        return False
    seq, dv, year, justice, court, origin = match.groups()
    return 98 - int(f"{seq}{year}{justice}{court}{origin}00") % 97 == int(dv)


def extract_numbers(text: str) -> list[str]:
    """Números CNJ válidos do texto, na ordem em que aparecem e sem repetição."""
    seen: dict[str, None] = {}
    for match in CNJ.finditer(text):
        number = format_cnj(match)
        if cnj_valid(number):
            seen.setdefault(number, None)
    return list(seen)


def _cell(value) -> str:
    if value is None:
        return ""
    if hasattr(value, "strftime"):
        return value.strftime("%d/%m/%Y")
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _sheets(filename: str, content: bytes) -> list[list[list[str]]]:
    if not content:
        raise ValueError("O arquivo está vazio.")
    if len(content) > MAX_LIST_BYTES:
        raise ValueError("O arquivo passa de 8 MB.")
    suffix = Path(filename).suffix.lower()
    if suffix == ".csv":
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("cp1252")
        return [[[cell.strip() for cell in row]
                 for row in csv.reader(io.StringIO(text), delimiter=_delimiter(text))]]
    if suffix == ".xlsx":
        try:
            workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        except Exception as error:  # openpyxl usa várias exceções para arquivos inválidos
            raise ValueError("Não foi possível abrir a planilha XLSX.") from error
        sheets = [[[_cell(value) for value in row] for row in sheet.iter_rows(values_only=True)]
                  for sheet in workbook]
        workbook.close()
        return sheets
    raise ValueError("Envie a lista em planilha XLSX ou CSV.")


def read_table(filename: str, content: bytes) -> dict:
    """Números CNJ da planilha e a estrutura original (colunas e linhas) para a exportação."""
    columns: list[str] = []
    rows: list[dict] = []
    for sheet in _sheets(filename, content):
        body = [row for row in sheet if any(row)]
        if not body:
            continue
        header_is_data = bool(extract_numbers(" ".join(body[0])))
        header = ([f"Coluna {index + 1}" for index in range(len(body[0]))] if header_is_data
                  else [name or f"Coluna {index + 1}" for index, name in enumerate(body[0])])
        for name in header[:MAX_COLUMNS]:
            if name not in columns:
                columns.append(name)
        for row in body if header_is_data else body[1:]:
            found = extract_numbers(" ".join(row))
            values = {header[index]: value[:500] for index, value in enumerate(row[:MAX_COLUMNS])
                      if index < len(header)}
            rows.append({"valores": values, "numero": found[0] if found else ""})
    numbers = list(dict.fromkeys(number for row in rows for number in extract_numbers(
        " ".join(row["valores"].values()))))
    if not numbers:
        raise ValueError("Nenhum número de processo válido (formato CNJ) foi encontrado no arquivo.")
    if len(numbers) > MAX_PROCESSES:
        raise ValueError(f"A lista tem {len(numbers)} processos; o limite por importação é {MAX_PROCESSES}.")
    if len(rows) > MAX_ROWS:
        raise ValueError(f"A planilha tem {len(rows)} linhas; o limite é {MAX_ROWS}.")
    return {"numbers": numbers, "columns": columns, "rows": rows}


def read_list(filename: str, content: bytes) -> list[str]:
    """Lê números de processo de qualquer célula de uma planilha XLSX ou CSV."""
    return read_table(filename, content)["numbers"]


def _delimiter(text: str) -> str:
    try:
        return csv.Sniffer().sniff(text[:4096], delimiters=",;\t").delimiter
    except csv.Error:
        return ";"


def classify(movements: list[dict]) -> dict:
    """Marca as movimentações que citam incineração ou destruição e o material envolvido."""
    hits = []
    kinds: set[str] = set()
    objects: set[str] = set()
    for movement in movements:
        text = fold(movement.get("descricao", ""))
        found = sorted(kind for kind, pattern in KINDS.items() if pattern.search(text))
        if not found:
            continue
        kinds.update(found)
        objects.update(name for name, pattern in OBJECTS.items() if pattern.search(text))
        hits.append({"data": movement.get("data", ""), "descricao": movement.get("descricao", ""),
                     "tipos": found, "link": movement.get("link", "")})
    return {"pedido_destruicao": bool(hits), "tipos": sorted(kinds), "materiais": sorted(objects),
            "movimentos_destruicao": hits}


def is_restitution(text: str) -> bool:
    folded = fold(text)
    return bool(RESTITUTION.search(folded)) and not NOT_RESTITUTION.search(folded)


def classify_restitution(movements: list[dict]) -> dict:
    """Marca as movimentações com termo de restituição ou devolução de material."""
    hits = [{"data": movement.get("data", ""), "descricao": movement.get("descricao", ""),
             "link": movement.get("link", "")}
            for movement in movements if is_restitution(movement.get("descricao", ""))]
    return {"restituicao": bool(hits), "movimentos_restituicao": hits}


def movement_key(movement: dict) -> str:
    """Identificador estável de uma movimentação (data e texto), para guardar a folha avulsa."""
    raw = f"{str(movement.get('data', '')).strip()}|{fold(movement.get('descricao', '')).strip()[:300]}"
    return "m" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


def keep_extra_documents(previous: list[dict] | None, current: list[dict] | None) -> list[dict]:
    """Nova leitura: mantém as folhas abertas sob demanda que a leitura automática não baixa."""
    current = list(current or [])
    ids = {doc.get("id") for doc in current}
    return current + [doc for doc in previous or [] if doc.get("tipo") == "avulso" and doc.get("id") not in ids]


def in_tjal(number: str) -> bool:
    parts = number.split(".")
    return (parts[2], parts[3]) == TJAL


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class EsajStore:
    """Arquivo JSON local com a lista importada e o resultado de cada consulta."""

    def __init__(self, data_dir: Path, name: str = "processos"):
        self.dir = data_dir / "esaj"
        self.file = self.dir / f"{name}.json"
        self.documents = self.dir / "documentos"
        self.lock = threading.RLock()

    def _load(self) -> dict:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            if isinstance(data.get("items"), list):
                return data
        except (OSError, ValueError, AttributeError):
            pass
        return {"file_name": None, "imported_at": None, "imported_by": None, "items": [],
                "colunas": [], "linhas": []}

    def _save(self, data: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        temporary = self.file.with_suffix(".tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        temporary.replace(self.file)

    def import_list(self, filename: str, numbers: list[str], username: str,
                    table: dict | None = None) -> dict:
        """Substitui a lista; processos já consultados mantêm o último resultado."""
        with self.lock:
            previous = {item["numero"]: item for item in self._load()["items"]}
            items = [previous.get(number) or self._blank(number) for number in numbers]
            data = {"file_name": Path(filename).name[:200], "imported_at": now(),
                    "imported_by": username, "items": items,
                    "colunas": (table or {}).get("columns", []), "linhas": (table or {}).get("rows", [])}
            self._save(data)
            return self.summary(data)

    @staticmethod
    def _blank(number: str) -> dict:
        return {"numero": number, "estado": "pendente" if in_tjal(number) else "fora_tjal",
                "situacao": "", "classe": "", "assunto": "", "foro": "", "vara": "",
                "ultima_movimentacao": None, "movimentos": [], "pedido_destruicao": False,
                "tipos": [], "materiais": [], "movimentos_destruicao": [], "documentos": [],
                "restituicao": False, "movimentos_restituicao": [], "url": "", "pasta_digital": "",
                "consultado_em": None, "erro": ""}

    def all_numbers(self) -> list[str]:
        with self.lock:
            return [item["numero"] for item in self._load()["items"]]

    def numbers(self, only_pending: bool) -> list[str]:
        with self.lock:
            return [item["numero"] for item in self._load()["items"]
                    if item["estado"] != "fora_tjal"
                    and (not only_pending or item["estado"] in {"pendente", "erro"})]

    def save_result(self, number: str, result: dict) -> None:
        with self.lock:
            data = self._load()
            for index, item in enumerate(data["items"]):
                if item["numero"] == number:
                    if "documentos" in result:
                        result = {**result, "documentos": keep_extra_documents(item.get("documentos"),
                                                                               result["documentos"])}
                    data["items"][index] = {**item, **result, "numero": number, "consultado_em": now()}
                    self._save(data)
                    return

    def summary(self, data: dict | None = None) -> dict:
        data = data or self._load()
        items = data["items"]
        return {"file_name": data["file_name"], "imported_at": data["imported_at"],
                "imported_by": data["imported_by"], "total": len(items),
                "consultados": sum(item["estado"] == "consultado" for item in items),
                "pendentes": sum(item["estado"] in {"pendente", "erro"} for item in items),
                "com_pedido": sum(item["pedido_destruicao"] for item in items),
                "com_restituicao": sum(bool(item.get("restituicao")) for item in items),
                "situacoes": sorted({item["situacao"] for item in items if item["situacao"]})}

    def query(self, filter_name: str = "todos", situacao: str = "", term: str = "") -> dict:
        if filter_name not in FILTERS:
            raise ValueError("Filtro desconhecido.")
        term_folded = fold(term.strip())[:120]
        with self.lock:
            data = self._load()
        rows = []
        for item in data["items"]:
            if not _matches(item, filter_name, situacao):
                continue
            term_hits = ([movement for movement in item["movimentos"]
                          if term_folded in fold(movement.get("descricao", ""))]
                         if term_folded else [])
            if term_folded and not term_hits:
                continue
            row = {key: value for key, value in item.items() if key != "movimentos"}
            row["total_movimentos"] = len(item["movimentos"])
            row["movimentos_termo"] = term_hits[:20]
            rows.append(row)
        return {**self.summary(data), "items": rows}

    def all_items(self) -> list[dict]:
        with self.lock:
            return self._load()["items"]

    def detail(self, number: str) -> dict | None:
        with self.lock:
            return next((item for item in self._load()["items"] if item["numero"] == number), None)

    def export(self) -> dict:
        """Lista completa com a estrutura da planilha importada, para Excel e PDF."""
        with self.lock:
            data = self._load()
        items = {item["numero"]: {key: value for key, value in item.items() if key != "movimentos"}
                 for item in data["items"]}
        columns = data.get("colunas") or ["Processo"]
        rows = data.get("linhas") or [{"valores": {"Processo": number}, "numero": number}
                                      for number in items]
        return {**self.summary(data), "colunas": columns, "linhas": rows, "processos": items}

    def add_document(self, number: str, document: dict) -> dict | None:
        """Registra uma folha aberta sob demanda (substitui a anterior com o mesmo id)."""
        with self.lock:
            data = self._load()
            for item in data["items"]:
                if item["numero"] == number:
                    docs = [doc for doc in item.get("documentos") or [] if doc.get("id") != document["id"]]
                    item["documentos"] = docs + [document]
                    self._save(data)
                    return item
        return None

    def document_path(self, number: str, document_id: str) -> Path | None:
        item = self.detail(number)
        if not item or not any(doc.get("id") == document_id for doc in item.get("documentos", [])):
            return None
        path = self.documents / "".join(char for char in number if char.isdigit()) / f"{document_id}.pdf"
        return path if path.is_file() and path.resolve().is_relative_to(self.documents.resolve()) else None


def _matches(item: dict, filter_name: str, situacao: str) -> bool:
    if situacao and item["situacao"] != situacao:
        return False
    if filter_name == "com_pedido":
        return item["pedido_destruicao"]
    if filter_name in {"incineracao", "destruicao"}:
        return filter_name in item["tipos"]
    if filter_name == "restituicao":
        return bool(item.get("restituicao"))
    if filter_name == "sem_pedido":
        return item["estado"] == "consultado" and not item["pedido_destruicao"]
    if filter_name == "pendentes":
        return item["estado"] != "consultado"
    return True


def result_from_page(page_data: dict) -> dict:
    """Converte a leitura da página do processo no registro local."""
    if page_data.get("loginNecessario"):
        return {"estado": "erro", "erro": "O eSAJ pediu login novamente."}
    movements = [{"data": str(move.get("data", ""))[:40], "descricao": str(move.get("descricao", ""))[:2000],
                  "link": str(move.get("link") or "")[:1000]}
                 for move in page_data.get("movimentos") or [] if move.get("descricao")]
    if not movements and not page_data.get("situacao") and not page_data.get("classe"):
        if page_data.get("segredo"):
            return {"estado": "restrito", "erro": "Processo em segredo de justiça ou sem acesso para esta conta."}
        if page_data.get("naoEncontrado"):
            return {"estado": "nao_encontrado", "erro": "Processo não encontrado na consulta do eSAJ."}
        return {"estado": "erro", "erro": "A página do processo não trouxe dados reconhecíveis."}
    return {"estado": "consultado", "erro": "",
            "situacao": str(page_data.get("situacao", ""))[:80] or "Sem situação informada",
            "classe": str(page_data.get("classe", ""))[:200],
            "assunto": str(page_data.get("assunto", ""))[:200],
            "foro": str(page_data.get("foro", ""))[:200], "vara": str(page_data.get("vara", ""))[:200],
            "ultima_movimentacao": movements[0] if movements else None,
            "url": _esaj_link(page_data.get("url")), "pasta_digital": _esaj_link(page_data.get("pasta")),
            "movimentos": movements[:1000], "documentos": [], **classify(movements),
            **classify_restitution(movements)}


def _esaj_link(value) -> str:
    value = str(value or "")[:1000]
    return value if value.startswith("https://www2.tjal.jus.br/") else ""
