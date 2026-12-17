"""Acompanhamento dos processos do eSAJ ligados ao 10º BPM.

Junta num só lugar todo número de processo (CNJ do TJAL) que o GTB conhece:

* TCOs elaborados pela PM no CAD (campo "E-SAJ" das ocorrências do 10º BPM);
* planilha de materiais apreendidos (coluna "ESAJ"), com drogas, armas e demais bens;
* listas importadas no módulo eSAJ (incineração/destruição e TCO).

Assim que a sessão do eSAJ fica pronta, o GTB lê a situação e as movimentações de cada processo,
registra o que mudou desde a última leitura e calcula o status real pela movimentação mais recente.
Os dados ficam só neste computador (``data/esaj``) e não entram na sincronização online.
"""

from __future__ import annotations

import csv
import io
import re
import urllib.request
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

from gtb.esaj.cases import EsajStore, extract_numbers, fold, in_tjal, keep_extra_documents, now

TRACKING_LIST = "acompanhamento"
SEIZED_SHEET_URL = ("https://docs.google.com/spreadsheets/d/1gjghVFzpHaE4mdcSNdWAu8LNzUEIDYNy1XlPztzL19E"
                    "/gviz/tq?tqx=out:csv&gid=1459598561")
MAX_ORIGINS = 20
MAX_HISTORY = 200
MAX_NEWS = 30
# Releitura: processos em curso a cada 24 horas; encerrados uma vez por semana.
REFRESH_ACTIVE = timedelta(hours=24)
REFRESH_CLOSED = timedelta(days=7)
# Pedido de incineração com link da folha, mas sem a folha guardada: nova tentativa depois deste prazo.
RETRY_DOCUMENT = timedelta(hours=6)

SOURCES = {
    "tco_cad": "TCO do CAD (10º BPM)",
    "materiais": "Materiais apreendidos",
    "lista_principal": "Lista importada (incineração/destruição)",
    "lista_tco": "Lista de TCO importada",
}
MATERIALS = {
    "drogas": re.compile(r"droga|toxico|entorpecente|maconha|cocaina|crack|substancia"),
    "armas": re.compile(r"\barma|munic(?:ao|oes)|espingarda|revolver|pistola|faca|facao|canivete|punhal"),
    "veiculos": re.compile(r"veiculo|transito|\bcnh\b|motocicleta|\bmoto\b|carro|habilitad|dirigir|escape"),
    "som": re.compile(r"\bsom\b|sossego|perturba|caixa de som|paredao|amplificador"),
}
MATERIAL_LABELS = {"drogas": "Drogas", "armas": "Armas", "veiculos": "Veículos/trânsito",
                   "som": "Som/sossego", "outros": "Outros"}
# Status real a partir da movimentação mais recente que se encaixa (do topo para baixo, a primeira regra
# que casar com o texto vence). "Desarquivado" não conta como arquivado.
STATUS_RULES = [
    ("arquivado", "Arquivado", re.compile(r"(?<!des)arquivad|(?<!des)arquivamento|baixa definitiva|\bbaixad")),
    ("transitado", "Trânsito em julgado", re.compile(r"transit\w* em julgado")),
    ("extinto", "Extinta a punibilidade", re.compile(r"extin\w*.{0,30}punibilidade|extint[ao] o processo")),
    ("sentenciado", "Sentenciado", re.compile(r"\bsentenca|julgad\w* (?:im)?procedente|homologad\w*.{0,20}transacao")),
    ("acordo", "Transação penal / suspensão", re.compile(
        r"transacao penal|suspensao condicional|nao persecucao|\banpp\b|cumprimento d[ae] transacao")),
    ("audiencia", "Audiência", re.compile(r"audiencia")),
    ("ministerio_publico", "Com o Ministério Público", re.compile(
        r"ministerio publico|vista ao mp|remetid\w* ao mp|\bmp\b.{0,15}manifest")),
    ("concluso", "Concluso ao juiz", re.compile(r"\bconclus")),
    ("aguardando", "Aguardando providência", re.compile(r"aguardando|intimad|intimacao|citad|citacao|mandado|oficio")),
]
STATUS_LABELS = {code: label for code, label, _ in STATUS_RULES} | {
    "andamento": "Em andamento", "suspenso": "Suspenso", "pendente": "Aguardando leitura",
    "sem_acesso": "Sem acesso no eSAJ", "fora_tjal": "Fora do TJAL"}
CLOSED = {"arquivado", "transitado", "extinto"}
TRACKING_FILTERS = {"todos", "novidades", "com_pedido", "restituicao", "parados", "pendentes", "encerrados",
                    "em_curso"}
STALE_DAYS = 180


def iso_date(value) -> str:
    """dd/mm/aaaa (com ou sem hora), aaaa-mm-dd ou date → aaaa-mm-dd; texto vazio se inválido."""
    if isinstance(value, date):
        return value.isoformat()[:10]
    text = str(value or "").strip()
    match = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", text)
    if match:
        day, month, year = (int(part) for part in match.groups())
    else:
        match = re.match(r"(\d{4})-(\d{2})-(\d{2})", text)
        if not match:
            return ""
        year, month, day = (int(part) for part in match.groups())
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return ""


def material_tags(*texts: str) -> list[str]:
    text = fold(" ".join(str(part or "") for part in texts))
    tags = [name for name, pattern in MATERIALS.items() if pattern.search(text)]
    return tags or ["outros"]


def own_unit(unit: str) -> bool:
    """Ocorrência do 10º BPM (vazio conta como da própria base, que só recebe o 10º BPM)."""
    folded = fold(unit)
    return not folded.strip() or bool(re.search(r"\b10\s*o?\s*bpm", folded))


def cad_origins(rows: list[tuple]) -> dict[str, list[dict]]:
    """TCOs do CAD: (ocorrência, data, município, E-SAJ, tipificação, natureza, unidade)."""
    found: dict[str, list[dict]] = {}
    for occurrence, event_date, municipality, esaj, typification, nature, unit in rows:
        if not own_unit(unit or ""):
            continue
        for number in extract_numbers(str(esaj or "")):
            found.setdefault(number, []).append({
                "fonte": "tco_cad", "ocorrencia": str(occurrence or "").split(" ")[0][:40],
                "data": iso_date(event_date), "cidade": str(municipality or "")[:80],
                "descricao": str(typification or nature or "")[:200],
                "materiais": material_tags(typification, nature), "situacao_material": ""})
    return found


def sheet_origins(text: str) -> dict[str, list[dict]]:
    """Planilha de materiais apreendidos: só as colunas necessárias (sem dados pessoais)."""
    rows = list(csv.reader(io.StringIO(text.lstrip("﻿"))))
    if not rows:
        return {}
    header = [re.sub(r"[^a-z0-9]+", " ", fold(name)).strip() for name in rows[0]]

    def column(*names: str) -> int:
        for name in names:
            if name in header:
                return header.index(name)
        return -1

    position = {"processo": column("esaj"), "ocorrencia": column("n ocorrencia", "no ocorrencia"),
                "data": column("data ocorrencia"), "categoria": column("categoria"),
                "descricao": column("descricao"), "situacao": column("situacao"), "cidade": column("cidade do fato")}
    if position["processo"] < 0:
        raise ValueError("A planilha de materiais apreendidos não tem a coluna “ESAJ”.")

    def read(row: list[str], key: str) -> str:
        index = position[key]
        return row[index].strip() if 0 <= index < len(row) else ""

    found: dict[str, list[dict]] = {}
    for row in rows[1:]:
        for number in extract_numbers(read(row, "processo")):
            category, description = read(row, "categoria"), read(row, "descricao")
            situation = fold(read(row, "situacao"))
            found.setdefault(number, []).append({
                "fonte": "materiais", "ocorrencia": read(row, "ocorrencia")[:40], "data": iso_date(read(row, "data")),
                "cidade": "" if read(row, "cidade") == "#N/D" else read(row, "cidade")[:80],
                "descricao": " · ".join(part for part in (category, description) if part)[:200],
                "materiais": material_tags(category, description),
                "situacao_material": ("Devolvido" if situation.startswith("devolv") else
                                      "Apreendido" if situation.startswith("apreen") else read(row, "situacao")[:40])})
    return found


def fetch_sheet(timeout: float = 30) -> str:
    request = urllib.request.Request(SEIZED_SHEET_URL, headers={"User-Agent": "GTB2"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        text = response.read(8 * 1024 * 1024).decode("utf-8-sig", errors="replace")
    if text.lstrip().startswith("<"):
        raise ValueError("A planilha de materiais apreendidos não está acessível pelo link.")
    return text


def list_origins(store: EsajStore, source: str) -> dict[str, list[dict]]:
    return {number: [{"fonte": source, "ocorrencia": "", "data": "", "cidade": "", "descricao": "",
                      "materiais": [], "situacao_material": ""}]
            for number in store.all_numbers()}


def merge(*groups: dict[str, list[dict]]) -> dict[str, list[dict]]:
    merged: dict[str, list[dict]] = {}
    for group in groups:
        for number, origins in group.items():
            merged.setdefault(number, []).extend(origins)
    return merged


def last_movement_date(item: dict) -> str:
    moves = item.get("movimentos") or []
    dates = [iso_date(move.get("data")) for move in moves]
    return max((value for value in dates if value), default="")


def real_status(item: dict) -> dict:
    """Status real do processo: situação do eSAJ e a movimentação mais recente que define a fase."""
    state = item.get("estado")
    if state == "fora_tjal":
        return {"codigo": "fora_tjal", "rotulo": STATUS_LABELS["fora_tjal"], "data": "", "detalhe": ""}
    if state in {"restrito", "nao_encontrado"}:
        return {"codigo": "sem_acesso", "rotulo": STATUS_LABELS["sem_acesso"], "data": "",
                "detalhe": item.get("erro", "")}
    if state != "consultado":
        return {"codigo": "pendente", "rotulo": STATUS_LABELS["pendente"], "data": "", "detalhe": item.get("erro", "")}
    moves = sorted(item.get("movimentos") or [], key=lambda move: iso_date(move.get("data")), reverse=True)
    situation = fold(item.get("situacao", ""))
    found = None
    for move in moves:
        text = fold(move.get("descricao", ""))
        rule = next(((code, label) for code, label, pattern in STATUS_RULES if pattern.search(text)), None)
        if rule:
            found = (*rule, move)
            break
    if re.search(r"(?<!des)arquivad|baixad|extint", situation) and (not found or found[0] not in CLOSED):
        move = moves[0] if moves else {}
        found = ("arquivado", "Arquivado", move)
    elif "suspens" in situation and (not found or found[0] not in CLOSED):
        move = moves[0] if moves else {}
        found = ("suspenso", STATUS_LABELS["suspenso"], move)
    if not found:
        move = moves[0] if moves else {}
        return {"codigo": "andamento", "rotulo": STATUS_LABELS["andamento"], "data": iso_date(move.get("data")),
                "detalhe": move.get("descricao", "")[:300]}
    code, label, move = found
    return {"codigo": code, "rotulo": label, "data": iso_date(move.get("data")),
            "detalhe": str(move.get("descricao", ""))[:300]}


# Marcos do processo para a linha do tempo, pelo início do texto da movimentação (sem acento).
MILESTONE_RULES = {
    # Entrada no Judiciário: o TCO peticionado pela PM vira processo distribuído no mesmo dia.
    "entrada": re.compile(r"^(?:re)?distribuid|^recebimento de processo|^recebidos os autos|^processo (?:recebido|cadastrado)"),
    "audiencia": re.compile(r"^audiencia (?:preliminar |de instrucao[a-z ]* |de conciliacao )?realizada"),
    "audiencia_designada": re.compile(r"^audiencia (?:designada|redesignada)"),
    "julgamento": re.compile(
        r"^(?:homologacao de transacao|homologad[oa] (?:a |o )?(?:transacao|renuncia|acordo)|julgad[oa] (?:procedente"
        r"|improcedente|parcialmente)|extint[oa] (?:o processo|a punibilidade)|declarada extinta|composicao civil"
        r"|suspensao condicional do processo|sentenca|proferida sentenca)"),
    "transito": re.compile(r"^transitad[oa] em julgado"),
    "arquivamento": re.compile(r"^(?:arquivado definitivamente|baixa definitiva)"),
}
# Etapas da linha do tempo: (código, início, fim).
STAGES = [("fato_entrada", "fato", "entrada"), ("entrada_audiencia", "entrada", "audiencia"),
          ("audiencia_julgamento", "audiencia", "julgamento"), ("julgamento_arquivamento", "julgamento", "arquivamento"),
          ("entrada_julgamento", "entrada", "julgamento"), ("entrada_destinacao", "entrada", "destinacao"),
          ("entrada_arquivamento", "entrada", "arquivamento")]


def _days(start: str, end: str) -> int | None:
    if not start or not end:
        return None
    days = (date.fromisoformat(end) - date.fromisoformat(start)).days
    return days if days >= 0 else None  # fora de ordem (decisão antes da audiência): não entra na conta


def milestones(item: dict, today: date | None = None) -> dict:
    """Datas de cada etapa (fato, entrada, audiência, julgamento, trânsito, destinação do material e
    arquivamento) e os dias entre elas. Sem leitura no eSAJ, só a data do fato."""
    marks = {"fato": item.get("data_referencia") or "", "entrada": "", "audiencia": "", "audiencia_designada": "",
             "audiencia_designada_para": "", "julgamento": "", "julgamento_tipo": "", "transito": "",
             "destinacao": "", "destinacao_tipo": "", "arquivamento": ""}
    moves = sorted(((iso_date(move.get("data")), move.get("descricao") or "") for move in item.get("movimentos") or []),
                   key=lambda pair: pair[0])
    moves = [(day, text) for day, text in moves if day]
    for day, text in moves:  # da mais antiga para a mais recente: vale a primeira de cada marco
        folded = fold(text).strip()
        for name, pattern in MILESTONE_RULES.items():
            if not marks[name] and pattern.search(folded):
                marks[name] = day
                if name == "julgamento":
                    marks["julgamento_tipo"] = re.sub(r"\s+", " ", text).strip()[:80]
                if name == "audiencia_designada":
                    scheduled = re.search(r"data:\s*(\d{2}/\d{2}/\d{4})", folded)
                    marks["audiencia_designada_para"] = iso_date(scheduled.group(1)) if scheduled else ""
    if moves and not marks["entrada"]:
        marks["entrada"] = moves[0][0]
    # Transação homologada "aberta a audiência": a audiência aconteceu no mesmo dia.
    if not marks["audiencia"] and marks["julgamento"] and "audiencia" in fold(marks["julgamento_tipo"]):
        marks["audiencia"] = marks["julgamento"]
    hits = sorted((iso_date(move.get("data")), move.get("tipos") or []) for move in item.get("movimentos_destruicao") or []
                  if iso_date(move.get("data")))
    if hits:
        marks["destinacao"] = hits[0][0]
        kinds = sorted({kind for _day, found in hits for kind in found}) or list(item.get("tipos") or [])
        marks["destinacao_tipo"] = " e ".join({"incineracao": "Incineração", "destruicao": "Destruição"}.get(kind, kind)
                                              for kind in kinds)
    spans = {code: _days(marks[start], marks[end]) for code, start, end in STAGES}
    today = today or date.today()
    end = marks["arquivamento"] or marks["transito"]
    spans["em_aberto"] = None if end or not marks["entrada"] else _days(marks["entrada"], today.isoformat())
    spans["total"] = _days(marks["entrada"], end) if end else spans["em_aberto"]
    return {"marcos": marks, "prazos": spans}


def missing_document(item: dict) -> bool:
    """Pedido de incineração ou destruição (ou termo de restituição) com link da folha no eSAJ, mas sem
    nenhuma folha automática guardada para ele."""
    docs = [doc for doc in item.get("documentos") or [] if doc.get("tipo") != "avulso"]
    destruction = any(doc.get("tipo", "destruicao") == "destruicao" for doc in docs)
    restitution = any(doc.get("tipo") == "restituicao" for doc in docs)
    return ((bool(item.get("pedido_destruicao")) and not destruction
             and any(move.get("link") for move in item.get("movimentos_destruicao") or []))
            or (bool(item.get("restituicao")) and not restitution
                and any(move.get("link") for move in item.get("movimentos_restituicao") or [])))


def _move_key(move: dict) -> tuple[str, str]:
    return (str(move.get("data", "")).strip(), fold(move.get("descricao", "")).strip()[:300])


def _parse_time(value: str | None) -> datetime | None:
    try:
        return datetime.fromisoformat(value) if value else None
    except ValueError:
        return None


class TrackingStore(EsajStore):
    """Lista de acompanhamento, montada a partir das fontes do GTB (não é importada pelo usuário)."""

    def __init__(self, data_dir, name: str = TRACKING_LIST):
        super().__init__(data_dir, name)

    @staticmethod
    def _blank(number: str) -> dict:
        return {**EsajStore._blank(number), "origens": [], "fontes": [], "materiais_origem": [],
                "historico": [], "novidades": [], "novidades_em": None, "status_real": None,
                "data_referencia": ""}

    def sync(self, origins: dict[str, list[dict]], report: dict | None = None) -> dict:
        """Atualiza a lista com as fontes; processos já lidos mantêm leitura e histórico."""
        with self.lock:
            data = self._load()
            previous = {item["numero"]: item for item in data["items"]}
            failed = {name for name, value in (report or {}).items()
                      if isinstance(value, dict) and value.get("ok") is False}
            origins = {number: list(entries) for number, entries in origins.items()}
            for number, item in previous.items():  # fonte fora do ar: mantém o que ela trouxe antes
                kept = [entry for entry in item.get("origens") or [] if entry.get("fonte") in failed]
                if kept:
                    origins.setdefault(number, []).extend(kept)
            items = []
            for number, entries in origins.items():
                unique = list({(entry["fonte"], entry["ocorrencia"], entry["descricao"]): entry
                               for entry in entries}.values())[:MAX_ORIGINS]
                item = {**self._blank(number), **previous.get(number, {})}
                item["origens"] = unique
                item["fontes"] = sorted({entry["fonte"] for entry in unique})
                item["materiais_origem"] = sorted({tag for entry in unique for tag in entry["materiais"]})
                item["data_referencia"] = max((entry["data"] for entry in unique if entry["data"]), default="")
                item["status_real"] = real_status(item)
                items.append(item)
            items.sort(key=lambda item: item["data_referencia"], reverse=True)
            data.update({"file_name": "Acompanhamento automático", "imported_at": now(),
                         "imported_by": "GTB", "items": items, "fontes_sync": report or {}})
            self._save(data)
            return self.summary(data)

    def numbers(self, only_pending: bool, moment: datetime | None = None) -> list[str]:
        """Sem ``only_pending``: todos. Com: os nunca lidos, com falha e os com leitura vencida."""
        moment = moment or datetime.now(UTC)
        with self.lock:
            items = [item for item in self._load()["items"] if item["estado"] != "fora_tjal"]
        if not only_pending:
            return [item["numero"] for item in items]
        first, later = [], []
        for item in items:
            if item["estado"] in {"pendente", "erro"}:
                first.append(item["numero"])
                continue
            checked = _parse_time(item.get("consultado_em"))
            if missing_document(item) and (not checked or moment - checked >= RETRY_DOCUMENT):
                first.append(item["numero"])
                continue
            closed = (item.get("status_real") or {}).get("codigo") in CLOSED
            if not checked or moment - checked >= (REFRESH_CLOSED if closed else REFRESH_ACTIVE):
                later.append(item["numero"])
        return first + later

    def save_result(self, number: str, result: dict) -> None:
        with self.lock:
            data = self._load()
            for index, item in enumerate(data["items"]):
                if item["numero"] != number:
                    continue
                merged = {**self._blank(number), **item, **result, "numero": number, "consultado_em": now()}
                if "documentos" in result:
                    merged["documentos"] = keep_extra_documents(item.get("documentos"), result["documentos"])
                history = list(item.get("historico") or [])
                news: list[dict] = []
                if result.get("estado") == "consultado":
                    if item.get("estado") == "consultado":
                        known = {_move_key(move) for move in item.get("movimentos") or []}
                        news = [move for move in result.get("movimentos") or [] if _move_key(move) not in known]
                        if item.get("situacao") and item["situacao"] != result.get("situacao"):
                            history.append({"em": now(), "tipo": "situacao",
                                            "descricao": f"Situação: {item['situacao']} → {result.get('situacao')}"})
                        history.extend({"em": now(), "tipo": "movimentacao", "data": move.get("data", ""),
                                        "descricao": move.get("descricao", "")[:500]} for move in reversed(news))
                    else:
                        history.append({"em": now(), "tipo": "primeira_leitura",
                                        "descricao": f"Primeira leitura: {result.get('situacao', '')}"})
                previous_status = (item.get("status_real") or {}).get("codigo")
                merged["status_real"] = real_status(merged)
                if previous_status and previous_status != "pendente" and merged["status_real"]["codigo"] != previous_status:
                    history.append({"em": now(), "tipo": "status",
                                    "descricao": f"Status: {STATUS_LABELS.get(previous_status, previous_status)} → "
                                                 f"{merged['status_real']['rotulo']}"})
                if news:
                    merged["novidades"] = news[:MAX_NEWS]
                    merged["novidades_em"] = now()
                merged["historico"] = history[-MAX_HISTORY:]
                data["items"][index] = merged
                self._save(data)
                return

    def mark_seen(self) -> dict:
        """Zera o aviso de novidades depois que o usuário conferiu."""
        with self.lock:
            data = self._load()
            for item in data["items"]:
                item["novidades"] = []
            self._save(data)
            return self.summary(data)

    def summary(self, data: dict | None = None) -> dict:
        data = data or self._load()
        base = super().summary(data)
        items = data["items"]
        status_counts: dict[str, int] = {}
        for item in items:
            code = (item.get("status_real") or {}).get("codigo", "pendente")
            status_counts[code] = status_counts.get(code, 0) + 1
        sources_count = {name: sum(name in item.get("fontes", []) for item in items) for name in SOURCES}
        materials_count = {name: sum(name in item.get("materiais_origem", []) for item in items)
                           for name in MATERIAL_LABELS}
        return {**base, "novidades": sum(bool(item.get("novidades")) for item in items),
                "por_status": status_counts, "por_fonte": sources_count, "por_material": materials_count,
                "fontes_sync": data.get("fontes_sync") or {}}

    def tracking(self, filter_name: str = "todos", source: str = "", material: str = "", status: str = "",
                 term: str = "", order: str = "movimentacao", today: date | None = None) -> dict:
        if filter_name not in TRACKING_FILTERS:
            raise ValueError("Filtro desconhecido.")
        today = today or date.today()
        term_folded = fold(term.strip())[:120]
        with self.lock:
            data = self._load()
        rows = []
        for item in data["items"]:
            status_real = item.get("status_real") or real_status(item)
            last = last_movement_date(item)
            idle = (today - date.fromisoformat(last)).days if last else None
            if source and source not in item.get("fontes", []):
                continue
            if material and material not in item.get("materiais_origem", []):
                continue
            if status and status_real["codigo"] != status:
                continue
            if not _tracking_match(item, filter_name, status_real, idle):
                continue
            if term_folded and term_folded not in fold(" ".join(
                    [item["numero"], item.get("situacao", ""), item.get("classe", ""), item.get("vara", "")]
                    + [f"{entry['ocorrencia']} {entry['descricao']} {entry['cidade']}" for entry in item.get("origens", [])]
                    + [move.get("descricao", "") for move in (item.get("movimentos") or [])[:30]])):
                continue
            row = {key: value for key, value in item.items() if key not in {"movimentos", "historico"}}
            row.update({"status_real": status_real, "data_ultima_movimentacao": last, "dias_sem_movimentacao": idle,
                        "total_movimentos": len(item.get("movimentos") or []), "movimentos_termo": [],
                        **milestones(item, today)})
            rows.append(row)
        key: Callable[[dict], tuple]
        if order == "fato":
            key = lambda row: (row["data_referencia"], row["data_ultima_movimentacao"])
        else:
            key = lambda row: (row["data_ultima_movimentacao"], row["data_referencia"])
        rows.sort(key=key, reverse=True)
        return {**self.summary(data), "items": rows, "rotulos_status": STATUS_LABELS,
                "rotulos_fonte": SOURCES, "rotulos_material": MATERIAL_LABELS}

    def history(self, number: str) -> list[dict]:
        item = self.detail(number)
        return list(reversed((item or {}).get("historico") or []))


def _tracking_match(item: dict, filter_name: str, status_real: dict, idle: int | None) -> bool:
    if filter_name == "novidades":
        return bool(item.get("novidades"))
    if filter_name == "com_pedido":
        return bool(item.get("pedido_destruicao"))
    if filter_name == "restituicao":
        return bool(item.get("restituicao"))
    if filter_name == "pendentes":
        return item["estado"] != "consultado"
    if filter_name == "encerrados":
        return status_real["codigo"] in CLOSED
    if filter_name == "em_curso":
        return item["estado"] == "consultado" and status_real["codigo"] not in CLOSED
    if filter_name == "parados":
        return status_real["codigo"] not in CLOSED and idle is not None and idle >= STALE_DAYS
    return True


def collect(store, lists: dict[str, EsajStore], sheet: Callable[[], str] | None = None) -> tuple[dict, dict]:
    """Reúne os números das fontes. Uma fonte que falhar não impede as demais."""
    report: dict[str, dict] = {"em": now()}
    groups = []
    try:
        rows = store.esaj_occurrence_processes()
        cad = cad_origins(rows)
        groups.append(cad)
        report["tco_cad"] = {"ok": True, "processos": len(cad)}
    except Exception as error:  # noqa: BLE001 (a base local pode estar ocupada)
        report["tco_cad"] = {"ok": False, "erro": f"Não foi possível ler as ocorrências do CAD: {error}"[:300]}
    try:
        seized = sheet_origins((sheet or fetch_sheet)())
        groups.append(seized)
        report["materiais"] = {"ok": True, "processos": len(seized)}
    except Exception as error:  # noqa: BLE001 (sem internet ou planilha fora do ar)
        report["materiais"] = {"ok": False, "erro": f"Planilha de materiais apreendidos indisponível: {error}"[:300]}
    for name, source in (("principal", "lista_principal"), ("tco", "lista_tco")):
        if name in lists:
            found = list_origins(lists[name], source)
            groups.append(found)
            report[source] = {"ok": True, "processos": len(found)}
    origins = merge(*groups)
    # Processos de outros tribunais entram na lista, mas sem leitura (o módulo só consulta o TJAL).
    report["total"] = len(origins)
    report["fora_tjal"] = sum(not in_tjal(number) for number in origins)
    return origins, report
