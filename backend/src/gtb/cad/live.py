"""Ocorrências do CAD em tempo real, mapa do menu e materiais apreendidos.

Tudo aqui é local: o painel ao vivo fica só na memória do aplicativo, o mapa do menu guarda
apenas nomes e endereços das telas, e os materiais lidos do CAD descartam colunas pessoais.
Nada deste módulo entra na sincronização online.
"""

from __future__ import annotations

import re
import threading
from datetime import date, datetime, timedelta

from gtb.indicators.rules import key, plain
from gtb.ingestion.adapters.normalize import pick

MIN_INTERVAL_MINUTES = 5
MAX_INTERVAL_MINUTES = 60
DEFAULT_INTERVAL_MINUTES = 10
BUSINESS_HOURS = (7, 19)
MAX_ENTRIES = 3000
HISTORY_LIMIT = 20
# Campos acompanhados entre leituras: a mudança entra no histórico da ocorrência.
TRACKED = {"status": "Situação", "dispatch_status": "Status do despacho", "solution": "Solução", "team": "Guarnição",
           "closed_at": "Fechamento"}
MENU_LIMIT = 600

CAD_PATH = re.compile(r"(?:https?://[^/\s'\"]+)?(/app/cad/[a-z0-9_]+)/?", re.IGNORECASE)
CAD_APP = re.compile(r"(?<![a-z0-9_/])(cad_[a-z0-9_]+)(?:/|\b)", re.IGNORECASE)
SEIZED_WORDS = re.compile(r"apreen|materia|objeto|bens|veicul|droga|arma|municao|deposito", re.IGNORECASE)
SAFE_SCREEN = re.compile(r"^/app/cad/[a-z0-9_]+/$", re.IGNORECASE)
DATE_TIME = re.compile(r"(\d{1,2})/(\d{1,2})/(\d{4})(?:\D+(\d{1,2}):(\d{2}))?")
ISO_DATE_TIME = re.compile(r"(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?")

# Script enviado às janelas do menu: devolve só rótulos e endereços de telas, nunca registros.
MENU_SCRIPT = """() => {
  const found = [];
  const pattern = /\\/app\\/cad\\/|cad_[a-z0-9_]+/i;
  for (const element of document.querySelectorAll('a,[onclick],[href],[data-url],[item-url],[data-href],option')) {
    for (const name of element.getAttributeNames()) {
      const value = element.getAttribute(name) || '';
      if (pattern.test(value)) {
        const label = (element.innerText || element.textContent || element.title || '').replace(/\\s+/g, ' ').trim();
        found.push({ label: label.slice(0, 160), raw: value.slice(0, 500) });
        break;
      }
    }
    if (found.length >= 3000) break;
  }
  return found;
}"""


def _column(row: dict[str, str], *aliases: str) -> str:
    columns = {key(column): str(value).strip() for column, value in row.items() if str(column).strip()}
    for alias in aliases:
        value = columns.get(key(alias))
        if value:
            return value
    return ""


def split_date_time(value: str) -> tuple[str, str]:
    """dd/mm/aaaa hh:mm ou aaaa-mm-dd hh:mm → (aaaa-mm-dd, hh:mm); valores inválidos ficam vazios."""
    text = str(value or "").strip()
    match = DATE_TIME.search(text)
    if match:
        day, month, year, hour, minute = match.groups()
    else:
        match = ISO_DATE_TIME.search(text)
        if not match:
            return "", ""
        year, month, day, hour, minute = match.groups()
    try:
        when = date(int(year), int(month), int(day)).isoformat()
    except ValueError:
        return "", ""
    clock = f"{int(hour):02d}:{minute}" if hour is not None and int(hour) < 24 and int(minute) < 60 else ""
    return when, clock


def _coordinate(row: dict[str, str], *aliases: str, low: float, high: float) -> float | None:
    text = _column(row, *aliases).replace(",", ".")
    try:
        value = float(text)
    except ValueError:
        return None
    return value if low <= value <= high else None


def live_entry(row: dict[str, str]) -> dict | None:
    """Campos operacionais de uma ocorrência.

    Não lê solicitante, telefone, envolvidos, atendente, coordenador nem matrículas; dos textos livres,
    só o "Texto para divulgação", que o CAD já prepara para publicação.
    """
    occurrence = pick(row, "occurrence")
    if not occurrence:
        return None
    when, clock = split_date_time(pick(row, "date"))
    street = _column(row, "logradouro", "endereco")
    number = _column(row, "no", "n", "numero")
    closed_day, closed_clock = split_date_time(_column(row, "data hora de fechamento", "data de fechamento"))
    return {
        "address": ", ".join(part for part in (street, number) if part)[:200],
        "complement": _column(row, "complemento")[:200],
        "reference": _column(row, "ponto de referencia")[:200],
        "establishment": _column(row, "estabelecimento")[:120],
        "environment": _column(row, "ambiente")[:80],
        "unit": _column(row, "unidade")[:120],
        "general_nature": _column(row, "natureza geral", "tipificacao geral", "tipicidade geral")[:160],
        "attendance_nature": _column(row, "tipificacao no atendimento")[:160],
        "dispatch_status": _column(row, "status do despacho")[:80],
        "dispatch_role": _column(row, "despacho titular ou apoio")[:40],
        "solution": _column(row, "solucao da ocorrencia", "solucao")[:160],
        "closed_at": f"{closed_day} {closed_clock}".strip() if closed_day else "",
        "elapsed": _column(row, "tempo percorrido")[:40],
        "materials": {label: value[:40] for label, value in (
            ("Armas", _column(row, "armas")), ("Drogas", _column(row, "drogas", "drogras")),
            ("Veículos", _column(row, "veiculos")), ("Objetos", _column(row, "objetos")),
            ("Animais", _column(row, "animais"))) if value and key(value) not in {"0", "nao", "n"}},
        "summary": _column(row, "texto para divulgacao")[:1500],
        "latitude": _coordinate(row, "latitude pelo quimera", "latitude abertura de ocor", "latitude", low=-10.7, high=-8.7),
        "longitude": _coordinate(row, "longitude pelo quimera", "longitude abertura de ocor", "longitude", low=-38, high=-35),
        "occurrence": occurrence,
        "date": when,
        "time": clock or _hour_only(_column(row, "hora", "hora da ocorrencia", "hora do fato")),
        "nature": pick(row, "dispatch") or pick(row, "type"),
        "municipality": pick(row, "city"),
        "neighborhood": pick(row, "neighborhood"),
        "status": _column(row, "situacao da ocorrencia", "status da ocorrencia", "situacao", "status"),
        "team": _column(row, "guarnicao", "viatura", "recurso", "prefixo"),
    }


def _hour_only(value: str) -> str:
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*", value or "")
    return f"{int(match.group(1)):02d}:{match.group(2)}" if match and int(match.group(1)) < 24 else ""


class LiveFeed:
    """Acompanhamento das ocorrências do dia na sessão CAD aberta."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.enabled = False
        self.interval_minutes = DEFAULT_INTERVAL_MINUTES
        self.business_hours_only = True
        self.entries: dict[str, dict] = {}
        self.day = ""
        self.polls = 0
        self.last_attempt: datetime | None = None
        self.last_poll: datetime | None = None
        self.running = False
        self.message = "Tempo real desligado."
        self.error = ""
        self.last_new = 0

    def configure(self, enabled: bool, interval_minutes: int, business_hours_only: bool) -> None:
        if not MIN_INTERVAL_MINUTES <= int(interval_minutes) <= MAX_INTERVAL_MINUTES:
            raise ValueError(f"Escolha um intervalo entre {MIN_INTERVAL_MINUTES} e {MAX_INTERVAL_MINUTES} minutos.")
        with self.lock:
            turning_on = enabled and not self.enabled
            self.enabled = bool(enabled)
            self.interval_minutes = int(interval_minutes)
            self.business_hours_only = bool(business_hours_only)
            if turning_on:
                self.last_attempt = None
                self.error = ""
            self.message = ("Tempo real ligado. A primeira leitura começa em instantes." if turning_on
                            else "Tempo real ligado." if self.enabled else "Tempo real desligado.")

    def in_hours(self, now: datetime) -> bool:
        return not self.business_hours_only or BUSINESS_HOURS[0] <= now.hour < BUSINESS_HOURS[1]

    def due(self, now: datetime) -> bool:
        with self.lock:
            if not self.enabled or self.running or not self.in_hours(now):
                return False
            return self.last_attempt is None or now - self.last_attempt >= timedelta(minutes=self.interval_minutes)

    def begin(self, now: datetime) -> None:
        with self.lock:
            self.running = True
            self.last_attempt = now
            self.message = "Consultando as ocorrências de hoje no CAD…"

    def note(self, message: str) -> None:
        with self.lock:
            if self.running:
                self.message = message

    def update(self, rows: list[dict[str, str]], day: str, now: datetime) -> int:
        with self.lock:
            if day != self.day:
                self.entries, self.day, self.polls = {}, day, 0
            baseline = self.polls == 0
            stamp = now.isoformat(timespec="seconds")
            new = 0
            for row in rows:
                entry = live_entry(row)
                if not entry:
                    continue
                identity = key(entry["occurrence"])
                current = self.entries.get(identity)
                if current:
                    for field, label in TRACKED.items():
                        before, after = current.get(field) or "", entry.get(field) or ""
                        if after and before != after:
                            current["history"] = [*current["history"], {"at": stamp, "field": label, "before": before,
                                                                         "after": after}][-HISTORY_LIMIT:]
                            current["updated_at"] = stamp
                    current.update(entry)
                    continue
                if len(self.entries) >= MAX_ENTRIES:
                    break
                entry["first_seen"] = stamp
                entry["updated_at"] = stamp
                entry["history"] = []
                entry["new"] = not baseline
                new += not baseline
                self.entries[identity] = entry
            self.polls += 1
            self.last_poll = now
            self.last_new = new
            self.running = False
            self.error = ""
            self.message = (f"{len(self.entries)} ocorrência(s) hoje; {new} nova(s) nesta leitura." if not baseline
                            else f"{len(self.entries)} ocorrência(s) hoje. As próximas novas serão destacadas.")
            return new

    def fail(self, message: str) -> None:
        with self.lock:
            self.running = False
            self.error = message
            self.message = "A última leitura não foi concluída."

    def session_closed(self) -> None:
        with self.lock:
            self.running = False
            if self.enabled:
                self.enabled = False
                self.message = "Tempo real pausado: a sessão do CAD foi encerrada. Entre novamente para retomar."

    def acknowledge(self) -> None:
        with self.lock:
            for entry in self.entries.values():
                entry["new"] = False

    def snapshot(self, now: datetime, session_active: bool) -> dict:
        with self.lock:
            entries = sorted(self.entries.values(), key=lambda item: (item["date"], item["time"], item["first_seen"]),
                             reverse=True)
            next_poll = None
            if self.enabled and session_active:
                base = self.last_attempt + timedelta(minutes=self.interval_minutes) if self.last_attempt else now
                if not self.in_hours(max(base, now)):
                    start = max(base, now).replace(hour=BUSINESS_HOURS[0], minute=0, second=0, microsecond=0)
                    base = start if max(base, now).hour < BUSINESS_HOURS[0] else start + timedelta(days=1)
                next_poll = max(base, now).isoformat(timespec="seconds")
            return {
                "enabled": self.enabled, "interval_minutes": self.interval_minutes,
                "business_hours_only": self.business_hours_only, "business_hours": list(BUSINESS_HOURS),
                "session_active": session_active, "running": self.running,
                "in_hours": self.in_hours(now), "day": self.day,
                "last_poll": self.last_poll.isoformat(timespec="seconds") if self.last_poll else None,
                "next_poll": next_poll, "message": self.message, "error": self.error,
                "last_new": self.last_new, "total": len(entries),
                "new_count": sum(1 for entry in entries if entry["new"]),
                "entries": [{**entry, "history": list(entry["history"])} for entry in entries],
            }


def menu_entries(raw: list[dict]) -> list[dict]:
    """Telas do CAD encontradas no menu, sem repetição; as ligadas a apreensões vêm primeiro."""
    screens: dict[str, dict] = {}
    for item in raw or []:
        value = str((item or {}).get("raw") or "")
        label = re.sub(r"\s+", " ", str((item or {}).get("label") or "")).strip()[:160]
        match = CAD_PATH.search(value)
        name = match.group(1).rsplit("/", 1)[-1] if match else None
        if not name:
            app = CAD_APP.search(value)
            name = app.group(1) if app else None
        if not name or name.lower() in {"cad_gestao_login", "cad_blank_menu_respons"}:
            continue
        path = f"/app/cad/{name.lower()}/"
        current = screens.get(path)
        if current is None:
            screens[path] = {"path": path, "label": label or name, "seized": False}
        elif label and current["label"] == name:
            current["label"] = label
    for screen in screens.values():
        screen["seized"] = bool(SEIZED_WORDS.search(plain(screen["label"]) + " " + screen["path"]))
        screen["kind"] = ("grade" if "_grid_" in screen["path"] else "formulario" if "_form_" in screen["path"]
                          else "outra")
    ordered = sorted(screens.values(), key=lambda item: (not item["seized"], item["kind"] != "grade",
                                                          plain(item["label"])))
    return ordered[:MENU_LIMIT]


def safe_screen(path: str) -> str:
    value = str(path or "").strip()
    if not SAFE_SCREEN.fullmatch(value):
        raise ValueError("Escolha uma tela do CAD listada no mapa do menu.")
    return value.lower()


def seized_items(rows: list[dict[str, str]]) -> list[dict]:
    """Bens apreendidos de uma grade do CAD; só colunas do bem e da ocorrência são lidas."""
    items = []
    for row in rows:
        occurrence = pick(row, "occurrence")
        description = _column(row, "descricao do material", "descricao do objeto", "descricao do bem", "descricao",
                              "material", "objeto", "bem apreendido", "bem", "marca modelo", "especificacao")
        category = _column(row, "categoria", "tipo de material", "tipo do material", "tipo de objeto",
                           "tipo do objeto", "tipo de bem", "especie", "tipo")
        if not occurrence or not (description or category):
            continue
        when, _ = split_date_time(pick(row, "date"))
        items.append({
            "source": "cad",
            "occurrence": occurrence,
            "date": when,
            "municipality": pick(row, "city"),
            "category": category or "Não informada",
            "description": description or category,
            "quantity": _column(row, "quantidade", "quantidade apreendida", "qtd", "qtde"),
            "situation": _column(row, "situacao do material", "situacao do objeto", "situacao", "status"),
        })
    return items


def occurrence_key(value: str) -> str:
    """Número de ocorrência comparável entre CAD e planilha: só dígitos, sem zeros à esquerda."""
    digits = re.sub(r"\D+", "", str(value or ""))
    return digits.lstrip("0") or key(value)
