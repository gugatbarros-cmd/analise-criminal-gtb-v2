"""Consulta CAD iniciada pelo usuário e importação local de ocorrências."""

from __future__ import annotations

import base64
import json
import queue
import re
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.cad.iml_check import WINDOW_DAYS, ImlPageDriver, assess
from gtb.cad.live import (
    MENU_SCRIPT,
    LiveFeed,
    menu_entries,
    safe_screen,
    seized_items,
    split_date_time,
)
from gtb.db.store import MAX_UPLOAD_BYTES, Store
from gtb.ingestion.adapters.normalize import pick
from gtb.ingestion.adapters.tabular import read_rows
from gtb.sync.cloud import protect

CAD_ORIGIN = "https://analisacad.seguranca.al.gov.br"
LOGIN_URL = CAD_ORIGIN + "/app/cad/cad_gestao_login/"
MENU_PATH = "/app/cad/cad_blank_menu_respons/cad_blank_menu_respons.php"
MENU_URL = CAD_ORIGIN + MENU_PATH
OCCURRENCES_URL = CAD_ORIGIN + "/app/cad/cad_grid_tb_ocor_consulta_com_cadastro/"
DRUGS_URL = CAD_ORIGIN + "/app/cad/cad_grid_droga_boletim/"
ARMS_URL = CAD_ORIGIN + "/app/cad/cad_grid_arma_boletim/"
# Grade de envolvidos (vítimas, autores e outros) de onde sai o MVI CAD.
MVI_URL = CAD_ORIGIN + "/app/cad/cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa/"
CAD_SOURCES = ("ocorrencias", "drogas", "armas", "mvi_cad")
SOURCE_URLS = {"ocorrencias": OCCURRENCES_URL, "drogas": DRUGS_URL, "armas": ARMS_URL,
               "mvi_cad": MVI_URL}
GRID_SOURCES = {"drogas", "armas", "mvi_cad", "apreendidos"}
# Layout da janela de colunas de cada grade; a grade de apreendidos segue o padrão de armas.
GRADES = {"drogas": "drogas", "armas": "armas", "mvi_cad": "mvi_cad", "apreendidos": "armas"}
JOBS = {"import", "iml", "menu", "seized", "live", "session", "auto"}
# Bases que o dashboard mantém atualizadas sozinho; o NEAC continua só na importação manual.
# O MVI CAD vem logo depois das ocorrências por ser o indicador principal; cada base roda por
# conta própria, e a falha de uma não impede as seguintes.
AUTO_SOURCES = ("ocorrencias", "mvi_cad", "drogas", "armas")
SOURCE_NAMES = {"ocorrencias": "ocorrências", "drogas": "drogas", "armas": "armas", "mvi_cad": "MVI CAD"}
# Telas do CAD que informam consulta sem resultado (texto visível, sem acentos e em maiúsculas).
EMPTY_GRID_PATTERN = (r"NENHUM (REGISTRO|RESULTADO|DADO)|NENHUMA INFORMACAO|"
                      r"NAO (HA|EXISTEM?|FORAM ENCONTRADOS?) (REGISTROS?|RESULTADOS?|DADOS)|"
                      r"REGISTROS? NAO ENCONTRADOS?|SEM REGISTROS")
# A atualização automática relê alguns dias antes da última importação (registros corrigidos no CAD)
# e nunca pede mais que este intervalo de uma vez.
AUTO_OVERLAP_DAYS = 7
AUTO_MAX_DAYS = 180
TOKEN_WORDS = re.compile(r"token|c[oó]digo|verification|otp|2fa", re.IGNORECASE)
ACTIONS = Path(__file__).with_name("page_actions.js").read_text(encoding="utf-8").strip()
XLS_DOWNLOAD_TIMEOUT_SECONDS = 15 * 60
# O token do CAD vale 24 horas: a sessão guardada é reaproveitada só dentro desse prazo.
TOKEN_VALID_SECONDS = 24 * 60 * 60
CAD_HOST = urlparse(CAD_ORIGIN).hostname or ""


def check_period(start_date: str, end_date: str) -> None:
    try:
        start, end = date.fromisoformat(start_date), date.fromisoformat(end_date)
    except ValueError as error:
        raise ValueError("Informe as datas inicial e final do intervalo.") from error
    if start.isoformat() != start_date or end.isoformat() != end_date or start > end:
        raise ValueError("Informe um intervalo válido com a data inicial anterior à final.")


def auto_update_plan(last_imports: dict[str, str | None], today: date) -> dict:
    """Bases do CAD sem importação hoje e o intervalo que as completa até hoje."""
    stale, missing, starts = [], [], []
    for source in AUTO_SOURCES:
        day = last_imports.get(source)
        if not day:
            missing.append(source)  # nunca importada: a primeira carga é feita em Importações
            continue
        imported = date.fromisoformat(day)
        if imported >= today:
            continue
        starts.append(max(imported - timedelta(days=AUTO_OVERLAP_DAYS), today - timedelta(days=AUTO_MAX_DAYS)))
        stale.append(source)
    return {"sources": stale, "missing": missing, "end_date": today.isoformat(),
            "start_date": min(starts).isoformat() if starts else None}


class CadCancelled(Exception):
    """A consulta foi interrompida pelo usuário antes de gravar o lote."""


class CadImportManager:
    def __init__(self, store: Store, data_dir: Path, on_import=None):
        self.store = store
        self.download_dir = data_dir / "cad-downloads"
        self.profile_dir = data_dir / "cad-browser-profile"
        self.on_import = on_import
        self.commands: queue.Queue[tuple[str, str]] = queue.Queue()
        self.stop = threading.Event()
        self.cancel_requested = threading.Event()
        self.lock = threading.Lock()
        self.worker: threading.Thread | None = None
        self.phase = "idle"
        self.message = "Informe CPF, senha e o intervalo desejado para consultar o CAD."
        self.progress = 0
        self.result: dict | None = None
        self.session_active = False
        self.session_owner = ""
        self.live = LiveFeed()
        self.quiet = False
        self.menu_file = data_dir / "cad-menu.json"
        self.seized_file = data_dir / "cad-seized.json"
        # Dia da última consulta sem registros de cada base (ex.: semana sem armas apreendidas).
        self.checked_file = data_dir / "cad-consultas-vazias.json"
        # Cookies da sessão do CAD, criptografados pelo Windows (DPAPI) para esta conta do Windows.
        self.session_file = data_dir / "cad-sessao.json"
        self.token_sent = False
        self.token_at = self._saved_session().get("token_at")
        # CPF e senha ficam só na memória enquanto o GTB estiver aberto, para pedir um novo token
        # quando o atual vencer; nunca são gravados e somem ao encerrar ou esquecer a sessão.
        self._access = ("", "")
        self.login_required = False
        self.auto_day = ""

    def _set(self, phase: str, message: str, result: dict | None = None,
             progress: int | None = None) -> None:
        if self.quiet:
            # Leituras do tempo real não mexem no andamento exibido na importação.
            self.live.note(message)
            return
        with self.lock:
            self.phase, self.message, self.result = phase, message, result
            if progress is not None:
                self.progress = max(self.progress, min(100, max(0, progress)))

    def status(self, owner: str = "") -> dict:
        with self.lock:
            if owner and self.session_owner and owner != self.session_owner:
                return {"phase": "idle", "message": "A sessão CAD pertence a outro perfil local.",
                        "progress": 0, "result": None, "session_active": False}
            return {"phase": self.phase, "message": self.message,
                    "progress": self.progress, "result": self.result,
                    "session_active": self.session_active,
                    "token_valid_until": self.token_valid_until(),
                    "login_required": self.login_required and not self.session_active,
                    "auto_day": self.auto_day}

    def start(self, cpf: str, password: str, start_date: str, end_date: str, owner: str = "",
              sources: list[str] | None = None) -> dict:
        check_period(start_date, end_date)
        sources = sources if sources is not None else ["ocorrencias"]
        if not sources or len(sources) != len(set(sources)) or any(source not in CAD_SOURCES for source in sources):
            raise ValueError("Marque ocorrências, drogas, armas e/ou MVI CAD para consultar o CAD.")
        return self._submit(("import", (start_date, end_date, sources)), cpf, password, owner)

    def start_iml(self, cpf: str, password: str, start_date: str, end_date: str, owner: str = "",
                  only_pending: bool = True) -> dict:
        """Checa no IML (pesquisa integrada) as vítimas de MVI e tentativas do período."""
        check_period(start_date, end_date)
        if not self.store.iml_candidates(start_date, end_date):
            raise ValueError("Nenhuma vítima de MVI ou tentativa no MVI CAD deste período. Importe o MVI CAD antes.")
        return self._submit(("iml", (start_date, end_date, bool(only_pending), owner)), cpf, password, owner)

    def configure_live(self, enabled: bool, interval_minutes: int, business_hours_only: bool,
                       cpf: str = "", password: str = "", owner: str = "") -> dict:
        """Liga ou desliga a leitura periódica das ocorrências do dia na sessão aberta."""
        with self.lock:
            if self.session_owner and owner and owner != self.session_owner:
                raise ValueError("A sessão CAD pertence a outro perfil local.")
            alive = self.worker is not None and self.worker.is_alive() and self.session_active
        self.live.configure(enabled, interval_minutes, business_hours_only)
        if enabled and not alive:
            try:
                self._submit(("live", ()), cpf, password, owner)
            except ValueError:
                self.live.configure(False, interval_minutes, business_hours_only)
                raise
        return self.live_status(owner)

    def live_status(self, owner: str = "") -> dict:
        with self.lock:
            other = bool(owner and self.session_owner and owner != self.session_owner)
            active = self.session_active and not other
        snapshot = self.live.snapshot(datetime.now(), active)
        if other:
            snapshot.update(entries=[], total=0, new_count=0, message="A sessão CAD pertence a outro perfil local.")
        return snapshot

    def start_session(self, cpf: str, password: str, owner: str = "") -> dict:
        """Entrada pelo dashboard: abre a sessão, liga o tempo real e atualiza as bases defasadas."""
        with self.lock:
            alive = self.worker is not None and self.worker.is_alive() and self.session_active
            if alive and self.session_owner and owner != self.session_owner:
                raise ValueError("A sessão CAD pertence a outro perfil local.")
        if alive:
            return self.status(owner)
        return self._submit(("auto", ()), cpf, password, owner)

    def start_auto(self, owner: str = "") -> dict:
        """Chamado quando o dashboard abre: reaproveita o token em vigor sem pedir nada ao usuário.

        Com a sessão aberta, confere uma vez por dia se as bases do CAD estão atualizadas e liga o
        tempo real. Sem sessão, entra sozinho se a sessão guardada (token de 24 horas) ainda vale;
        caso contrário devolve login_required para o dashboard pedir CPF, senha e token.
        """
        today = date.today().isoformat()
        with self.lock:
            alive = self.worker is not None and self.worker.is_alive()
            other = alive and bool(self.session_owner) and owner != self.session_owner
            idle = self.session_active and self.phase in {"ready", "complete", "error", "cancelled"}
            entering = alive and not self.session_active
        if other:
            return self.status(owner) | {"login_required": False}
        if entering:
            return self.status(owner)
        if alive:
            if idle and self.auto_day != today:
                return self._submit(("auto", ()), "", "", owner)
            if self.session_active and not self.live.enabled:
                self.live.configure(True, self.live.interval_minutes, self.live.business_hours_only)
            return self.status(owner)
        if self._saved_session():
            return self._submit(("auto", ()), "", "", owner)
        with self.lock:
            self.login_required = True
        return self.status(owner)

    def start_menu(self, cpf: str, password: str, owner: str = "") -> dict:
        """Lista as telas do menu do CAD (nomes e endereços) para escolher novas consultas."""
        return self._submit(("menu", ()), cpf, password, owner)

    def menu(self) -> dict:
        try:
            return json.loads(self.menu_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"mapped_at": None, "screens": [], "seized_screen": None}

    def set_seized_screen(self, path: str) -> dict:
        data = self.menu()
        path = safe_screen(path) if path else ""
        screen = next((item for item in data.get("screens", []) if item["path"] == path), None)
        if path and screen is None:
            raise ValueError("Escolha uma tela do CAD listada no mapa do menu.")
        data["seized_screen"] = screen
        self.menu_file.parent.mkdir(parents=True, exist_ok=True)
        self.menu_file.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        return data

    def start_seized(self, cpf: str, password: str, start_date: str, end_date: str, owner: str = "") -> dict:
        """Importa drogas e armas do período e, se escolhida, a tela de materiais apreendidos."""
        check_period(start_date, end_date)
        return self._submit(("seized", (start_date, end_date)), cpf, password, owner)

    def seized_grid(self) -> dict:
        try:
            return json.loads(self.seized_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"fetched_at": None, "items": [], "screen": None, "start_date": None, "end_date": None}

    def _submit(self, job: tuple[str, tuple], cpf: str, password: str, owner: str) -> dict:
        with self.lock:
            if self.worker and self.worker.is_alive():
                if self.session_owner != owner:
                    raise ValueError("A sessão CAD pertence a outro perfil local.")
                if not self.session_active or self.phase not in {"ready", "complete", "error", "cancelled"}:
                    raise ValueError("Já existe uma consulta CAD em andamento. Cancele-a antes de começar outra.")
                self.phase, self.message, self.result = "filtering", "Reutilizando a sessão do CAD…", None
                self.progress = 2
                self.cancel_requested.clear()
                self.commands.put(job)
                return {"phase": self.phase, "message": self.message, "progress": self.progress,
                        "result": self.result, "session_active": True}
            reuse = not cpf and not password and bool(self._saved_session())  # token ainda em vigor
            if not reuse and (not re.fullmatch(r"\d{11}", cpf or "") or len(password) > 200
                              or (not password and not self.profile_dir.exists())):
                raise ValueError("Informe os 11 dígitos do CPF e a senha do CAD.")
            self.login_required = False
            self.phase, self.message, self.result = "opening", "Abrindo o CAD…", None
            self.progress = 2
            self.commands = queue.Queue()
            self.stop.clear()
            self.cancel_requested.clear()
            self.session_active = False
            self.session_owner = owner
            self.worker = threading.Thread(target=self._run, args=(cpf, password, job), daemon=True)
            self.worker.start()
        return self.status()

    def token_valid_until(self) -> str | None:
        """Até quando o último token do CAD vale (24 horas depois de confirmado), em horário local."""
        if not self.token_at or time.time() >= self.token_at + TOKEN_VALID_SECONDS:
            return None
        return datetime.fromtimestamp(self.token_at + TOKEN_VALID_SECONDS).isoformat(timespec="minutes")

    def _saved_session(self) -> dict:
        try:
            saved = json.loads(self.session_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        token_at = saved.get("token_at")
        if not isinstance(token_at, (int, float)) or time.time() >= token_at + TOKEN_VALID_SECONDS:
            self.session_file.unlink(missing_ok=True)  # token vencido: a sessão guardada não serve mais
            return {}
        return saved

    def _save_session(self, context) -> None:
        """Guarda os cookies do CAD para reabrir a sessão sem novo token enquanto ele valer."""
        if not self.token_valid_until():
            return
        try:
            cookies = [cookie for cookie in context.cookies() if CAD_HOST in cookie.get("domain", "")]
            if not cookies:
                return
            sealed = protect(json.dumps(cookies).encode("utf-8"))
            self.session_file.write_text(json.dumps({
                "token_at": self.token_at, "cookies": base64.b64encode(sealed).decode("ascii")}), encoding="utf-8")
        except (PlaywrightError, OSError, AttributeError):
            pass  # sem DPAPI ou sem cookies: só volta a pedir o token na próxima entrada

    def _restore_session(self, context) -> bool:
        saved = self._saved_session()
        if not saved:
            self.token_at = None
            return False
        try:
            cookies = json.loads(protect(base64.b64decode(saved["cookies"]), decrypt=True))
            context.add_cookies(cookies)
        except (PlaywrightError, OSError, ValueError, KeyError, TypeError, AttributeError):
            self.forget_session()
            return False
        self.token_at = saved["token_at"]
        return True

    def forget_session(self, owner: str = "") -> dict:
        """Apaga a sessão guardada: a próxima entrada pede senha e token."""
        if self.session_owner and owner and self.session_owner != owner:
            raise ValueError("A sessão CAD pertence a outro perfil local.")
        self.session_file.unlink(missing_ok=True)
        self.token_at = None
        self._access = ("", "")
        return self.status(owner)

    def submit_token(self, token: str) -> dict:
        if not re.fullmatch(r"[\w-]{4,32}", token or ""):
            raise ValueError("Confira o token informado.")
        if self.status()["phase"] != "token":
            raise ValueError("Aguarde o pedido de token do CAD.")
        self.commands.put(("token", token))
        self._set("verifying", "Token enviado. Aguardando confirmação do CAD…", progress=10)
        return self.status()

    def disconnect(self, owner: str = "") -> dict:
        if self.session_owner and self.session_owner != owner:
            raise ValueError("A sessão CAD pertence a outro perfil local.")
        self.stop.set()
        self.cancel_requested.set()
        self.commands.put(("disconnect", ""))
        self._access = ("", "")
        if self.worker and self.worker.is_alive():
            self._set("disconnecting", "Encerrando a sessão do CAD…")
        else:
            self._set("idle", "Sessão do CAD encerrada.", progress=0)
        return self.status()

    def cancel(self, owner: str = "") -> dict:
        if self.session_owner and self.session_owner != owner:
            raise ValueError("A sessão CAD pertence a outro perfil local.")
        current = self.status()
        if current["phase"] == "importing":
            raise ValueError("A gravação do lote já começou. Aguarde sua conclusão para preservar os dados.")
        if current["phase"] not in {"opening", "token", "verifying", "filtering", "downloading", "validating",
                                    "checking"}:
            return current
        self.cancel_requested.set()
        self.commands.put(("cancel", ""))
        self._set("cancelling", "Cancelando a consulta do CAD…")
        return self.status()

    def _check_stop(self) -> None:
        if self.stop.is_set():
            raise ValueError("Sessão do CAD encerrada.")
        if self.cancel_requested.is_set():
            raise CadCancelled()

    def _run_job(self, page, job: tuple[str, tuple]) -> bool:
        command, value = job
        if command == "iml":
            return self._run_iml(page, *value)
        if command == "menu":
            return self._run_menu(page)
        if command == "seized":
            return self._run_seized(page, *value)
        if command == "session":
            self._set("ready", "Sessão do CAD ativa.", progress=100)
            return True
        if command == "auto":
            return self._run_auto(page)
        if command == "live":
            keep = self._run_live(page)
            if keep:
                self._set("ready", "Sessão do CAD ativa. Ocorrências em tempo real ligadas.", progress=100)
            return keep
        return self._run_import(page, *value)

    def _run(self, cpf: str, password: str, job: tuple[str, tuple]) -> None:
        try:
            with sync_playwright() as playwright:
                self.profile_dir.mkdir(parents=True, exist_ok=True)
                try:
                    context = playwright.chromium.launch_persistent_context(
                        str(self.profile_dir), channel="chrome", headless=True, accept_downloads=True)
                except PlaywrightError:
                    context = playwright.chromium.launch_persistent_context(
                        str(self.profile_dir), channel="msedge", headless=True, accept_downloads=True)
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    self.token_sent = False
                    self._restore_session(context)
                    if not self._resume_access(page):
                        if not password:
                            with self.lock:
                                self.login_required = True
                            raise ValueError("O token do CAD expirou. Informe CPF e senha para receber um novo token.")
                        self._login(page, cpf, password)
                        self._await_access(page)
                    if password:
                        self._access = (cpf, password)
                    with self.lock:
                        self.session_active = True
                        self.login_required = False
                    self._save_session(context)
                    keep_session = self._run_job(page, job)
                    while not self.stop.is_set() and not page.is_closed():
                        if not keep_session:
                            # Token vencido no meio do uso: pede um novo sem fechar o tempo real.
                            if not self._relogin(page, context):
                                break
                            keep_session = True
                        try:
                            command, value = self.commands.get(timeout=1)
                        except queue.Empty:
                            if self.live.due(datetime.now()):
                                keep_session = self._run_live(page)
                            continue
                        if command in JOBS:
                            keep_session = self._run_job(page, (command, value))
                        elif command == "disconnect":
                            break
                finally:
                    self._save_session(context)  # cookies renovados durante o uso
                    context.close()
                    self.live.session_closed()
                    with self.lock:
                        self.session_active = False
                        self.session_owner = ""
                    if self.stop.is_set():
                        self._set("idle", "Sessão do CAD encerrada.", progress=0)
                    elif self.status()["phase"] not in {"error", "cancelled"}:
                        self._set("error", "A janela do CAD foi fechada. Entre novamente para consultar.")
        except CadCancelled:
            if not self.stop.is_set():
                self._set("cancelled", "Consulta cancelada. Inicie outra quando desejar.")
        except PlaywrightError:
            if not self.stop.is_set():
                self._set("error", "O navegador não concluiu a etapa: " + self.status()["message"])
        except (ValueError, OSError, TimeoutError) as error:
            if not self.stop.is_set():
                self._set("error", str(error)[:500])
        except Exception:  # noqa: BLE001 — erro inesperado não pode deixar a interface aguardando.
            if not self.stop.is_set():
                self._set("error", "A consulta CAD parou antes de confirmar a importação. "
                          "Confira o acesso ao CAD e tente novamente.")
        finally:
            self.quiet = False
            self.live.session_closed()

    def _relogin(self, page, context) -> bool:
        """Entra de novo com o CPF e a senha da memória e espera o usuário informar o novo token."""
        cpf, password = self._access
        if self.stop.is_set() or not password:
            with self.lock:
                self.login_required = not self.stop.is_set()
            if not self.stop.is_set():
                self._set("error", "O token do CAD expirou. Informe CPF e senha para receber um novo token.")
            return False
        self.quiet = False
        self.cancel_requested.clear()
        self.session_file.unlink(missing_ok=True)  # cookies do token vencido não servem mais
        self.token_at = None
        self.token_sent = False
        with self.lock:
            self.progress = 0
            self.login_required = True  # se o novo token não vier, o dashboard pede a entrada de novo
        self._login(page, cpf, password)
        self._set("token", "O token do CAD expirou. Informe o novo token recebido para continuar.", progress=8)
        self._await_access(page)
        with self.lock:
            self.session_active = True
            self.login_required = False
        self._save_session(context)
        self._set("ready", "Novo token confirmado. Sessão do CAD e tempo real retomados.", progress=100)
        return True

    def _run_auto(self, page) -> bool:
        """Primeira entrada do dia pelo dashboard: liga o tempo real e importa as bases do CAD sem lote de hoje."""
        today = date.today()
        self.auto_day = today.isoformat()
        if not self.live.enabled:
            self.live.configure(True, self.live.interval_minutes, self.live.business_hours_only)
        plan = auto_update_plan(self.last_update_days(AUTO_SOURCES), today)
        # Quando as ocorrências ainda não têm lote de hoje, a importação já traz o dia e alimenta o
        # painel ao vivo na mesma leitura: uma consulta a menos ao CAD, mais rápido e sem carga extra.
        # Só quando não vamos reimportar ocorrências é que a leitura ao vivo do intervalo é feita à parte.
        seed_live = "ocorrencias" in plan["sources"]
        if not seed_live and self.live.due(datetime.now()) and not self._run_live(page):
            return False
        missing = (" Sem importação anterior de " + ", ".join(plan["missing"]) +
                   ": faça a primeira carga em Importações.") if plan["missing"] else ""
        if not plan["sources"]:
            self._set("ready", "Sessão do CAD ativa. Indicadores do CAD já atualizados hoje; "
                      "ocorrências em tempo real ligadas." + missing, progress=100)
            return True
        with self.lock:
            self.progress = 0
        self._set("filtering", "Atualizando automaticamente: " + ", ".join(plan["sources"]) + ".", progress=2)
        keep = self._run_import(page, plan["start_date"], plan["end_date"], plan["sources"], seed_live=seed_live)
        with self.lock:
            if self.phase == "complete":
                self.message = ("Atualização automática concluída (" + plan["start_date"] + " a " +
                                plan["end_date"] + "). " + self.message + missing)
        return keep

    def _run_import(self, page, start_date: str, end_date: str,
                    sources: list[str] | None = None, seed_live: bool = False) -> bool:
        try:
            sources = sources or ["ocorrencias"]
            totals = {"row_count": 0, "inserted": 0, "updated": 0, "quarantined": 0,
                      "repeated": True, "sources": [], "empty": [], "failed": {}}
            for source in sources:
                try:
                    # Ocorrências reaproveita a leitura para o painel ao vivo, sem nova consulta ao CAD.
                    result = self._download_and_import(page, start_date, end_date, source,
                                                       seed_live and source == "ocorrencias")
                except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
                    if self._session_lost(page) or self.stop.is_set():
                        raise
                    # Uma base com problema não impede as seguintes: o motivo vai na mensagem final.
                    totals["failed"][source] = str(error)[:200]
                    continue
                if source == "mvi_cad":
                    # Casos novos de MVI CAD revisados nesta leitura, destacados na mensagem e no dashboard.
                    totals["mvi_new"] = result["inserted"]
                    totals["mvi_updated"] = result["updated"]
                for key in ("row_count", "inserted", "updated", "quarantined"):
                    totals[key] += result[key]
                totals["repeated"] = totals["repeated"] and result["repeated"]
                totals["sources"].append(source)
                if result.get("empty"):
                    totals["empty"].append(source)
            failed = totals["failed"]
            if not totals["sources"]:
                self._set("error", "Importação do CAD não concluída. " + " ".join(
                    SOURCE_NAMES.get(source, source) + ": " + reason for source, reason in failed.items()),
                    totals, progress=100)
                return True
            message = "Importação do CAD concluída: " + ", ".join(
                SOURCE_NAMES.get(source, source) for source in totals["sources"]) + "."
            if totals["empty"]:
                message += " Sem registros no período: " + ", ".join(
                    SOURCE_NAMES.get(source, source) for source in totals["empty"]) + "."
            if failed:
                message += " Não concluída: " + "; ".join(
                    SOURCE_NAMES.get(source, source) + " (" + reason + ")" for source, reason in failed.items()) + "."
            if "mvi_cad" in totals["sources"]:
                new_cases, changed = totals.get("mvi_new", 0), totals.get("mvi_updated", 0)
                message += (" MVI CAD revisado: " + (
                    f"{new_cases} caso(s) novo(s) no dashboard" if new_cases else "sem casos novos") +
                    (f", {changed} atualizado(s)" if changed else "") + ".")
                # Toda vítima nova de MVI ou tentativa é confirmada no IML logo após a importação;
                # tentativas ainda sem óbito são rechecadas enquanto estiverem na janela de evolução.
                window_start = (date.fromisoformat(end_date) - timedelta(days=WINDOW_DAYS["tentativa"])).isoformat()
                try:
                    totals["iml"] = self._check_iml(page, min(start_date, window_start), end_date, True,
                                                    self.session_owner)
                    message += " " + self._iml_message(totals["iml"])
                except CadCancelled:
                    message += " Checagem IML cancelada; os resultados lidos foram mantidos."
                except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
                    message += " Checagem IML não concluída: " + str(error)[:200]
            self._set("complete", message, totals, progress=100)
            return True
        except CadCancelled:
            self._set("cancelled", "Consulta cancelada. A sessão do CAD permanece disponível.")
            return True
        except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
            if page.is_closed() or not page.url.startswith(CAD_ORIGIN + "/") or urlparse(page.url).path == urlparse(LOGIN_URL).path:
                with self.lock:
                    self.session_active = False
                self._set("error", "A sessão do CAD expirou. Entre novamente para consultar.")
                return False
            else:
                self._set("error", str(error)[:500])
                return True
        except Exception:  # noqa: BLE001
            self._set("error", "A consulta CAD falhou. A sessão continua aberta; tente novamente ou encerre-a.")
            return True

    @staticmethod
    def _session_lost(page) -> bool:
        return (page.is_closed() or not page.url.startswith(CAD_ORIGIN + "/")
                or urlparse(page.url).path == urlparse(LOGIN_URL).path)

    def _run_live(self, page) -> bool:
        """Lê as ocorrências de hoje sem gravar lote: o painel ao vivo fica só na memória."""
        now = datetime.now()
        today = now.date().isoformat()
        self.live.begin(now)
        self.quiet = True
        try:
            filename, content = self._download_xls(page, today, today, "ocorrencias", keep=False)
            rows = read_rows(filename, content) if content else []
            self.live.update(rows, today, datetime.now())
            return True
        except CadCancelled:
            self.live.fail("Leitura interrompida.")
            return True
        except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
            if self._session_lost(page):
                with self.lock:
                    self.session_active = False
                self.live.fail("A sessão do CAD expirou. Entre novamente para retomar o tempo real.")
                return False
            self.live.fail(str(error)[:300])
            return True
        except Exception:  # noqa: BLE001 — uma leitura falha não derruba a sessão.
            self.live.fail("A leitura falhou. Uma nova tentativa ocorre no próximo intervalo.")
            return True
        finally:
            self.quiet = False
            self.cancel_requested.clear()

    def _run_menu(self, page) -> bool:
        try:
            self._set("filtering", "Lendo o menu do CAD.", progress=30)
            page.goto(MENU_URL, wait_until="load", timeout=45000)
            page.wait_for_timeout(1500)
            raw: list[dict] = []
            for frame in page.frames:
                self._check_stop()
                if not frame.url.startswith(CAD_ORIGIN + "/"):
                    continue
                try:
                    raw.extend(frame.evaluate(MENU_SCRIPT) or [])
                except PlaywrightError:
                    continue
            screens = menu_entries(raw)
            if not screens:
                raise ValueError("O menu do CAD não mostrou telas reconhecíveis. Abra o menu e tente de novo.")
            previous = self.menu().get("seized_screen")
            chosen = next((item for item in screens if previous and item["path"] == previous["path"]), None)
            data = {"mapped_at": datetime.now().isoformat(timespec="seconds"), "screens": screens,
                    "seized_screen": chosen}
            self.menu_file.parent.mkdir(parents=True, exist_ok=True)
            self.menu_file.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
            seized = sum(1 for item in screens if item["seized"])
            self._set("complete", f"Menu do CAD mapeado: {len(screens)} tela(s), {seized} ligada(s) a apreensões.",
                      {"kind": "menu", "total": len(screens), "seized": seized}, progress=100)
            return True
        except CadCancelled:
            self._set("cancelled", "Mapeamento cancelado. A sessão do CAD permanece disponível.")
            return True
        except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
            if self._session_lost(page):
                with self.lock:
                    self.session_active = False
                self._set("error", "A sessão do CAD expirou. Entre novamente para mapear o menu.")
                return False
            self._set("error", str(error)[:500])
            return True

    def _run_seized(self, page, start_date: str, end_date: str) -> bool:
        """Drogas e armas vão para as bases; a tela de apreendidos escolhida fica num arquivo local."""
        notes: list[str] = []
        totals = {"kind": "seized", "row_count": 0, "inserted": 0, "updated": 0, "quarantined": 0,
                  "repeated": True, "grid_items": None}
        try:
            for source in ("drogas", "armas"):
                result = self._download_and_import(page, start_date, end_date, source)
                for name in ("row_count", "inserted", "updated", "quarantined"):
                    totals[name] += result[name]
                totals["repeated"] = totals["repeated"] and result["repeated"]
            screen = self.menu().get("seized_screen")
            if screen:
                try:
                    filename, content = self._download_xls(page, start_date, end_date, "apreendidos",
                                                           url=CAD_ORIGIN + safe_screen(screen["path"]))
                    items = seized_items(read_rows(filename, content)) if content else []
                    self.seized_file.write_text(json.dumps({
                        "fetched_at": datetime.now().isoformat(timespec="seconds"), "screen": screen,
                        "start_date": start_date, "end_date": end_date, "items": items,
                    }, ensure_ascii=False), encoding="utf-8")
                    totals["grid_items"] = len(items)
                    notes.append(f"{len(items)} bem(ns) lido(s) em “{screen['label']}”.")
                except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
                    if self._session_lost(page):
                        raise
                    notes.append(f"A tela “{screen['label']}” não seguiu o padrão das grades de drogas e armas: "
                                 f"{str(error)[:200]}")
            else:
                notes.append("Nenhuma tela de materiais escolhida no mapa do menu; só drogas e armas foram lidas.")
            self._set("complete", "Materiais apreendidos do CAD atualizados. " + " ".join(notes), totals,
                      progress=100)
            return True
        except CadCancelled:
            self._set("cancelled", "Busca de materiais cancelada. A sessão do CAD permanece disponível.")
            return True
        except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
            if self._session_lost(page):
                with self.lock:
                    self.session_active = False
                self._set("error", "A sessão do CAD expirou. Entre novamente para buscar os materiais.")
                return False
            self._set("error", str(error)[:500])
            return True

    def _check_iml(self, page, start_date: str, end_date: str, only_pending: bool = True,
                   owner: str = "") -> dict:
        """Percorre as vítimas uma a uma na aba IML; grava cada resultado assim que lido."""
        candidates = (self.store.iml_pending(start_date, end_date) if only_pending
                      else self.store.iml_candidates(start_date, end_date))
        totals = {"kind": "iml", "checked": 0, "deaths": 0, "errors": 0, "total": len(candidates)}
        if not candidates:
            return totals
        driver = ImlPageDriver(page, CAD_ORIGIN, self._check_stop)
        self._set("checking", "Abrindo a Pesquisa de Pessoas Integrado.", progress=5)
        driver.open()
        for index, candidate in enumerate(candidates, start=1):
            self._check_stop()
            with self.lock:
                self.phase = "checking"
                self.message = f"Checando no IML {index} de {len(candidates)}: ocorrência {candidate['occurrence']}."
                self.progress = max(self.progress, 5 + 90 * (index - 1) // len(candidates))
            try:
                entries, count, truncated = driver.lookup(candidate)
                result = assess(candidate, entries, count, truncated)
            except (TimeoutError, ValueError) as error:
                # Uma vítima com tela inesperada não interrompe as demais; a sessão perdida sim.
                if self.stop.is_set() or page.is_closed():
                    raise
                totals["errors"] += 1
                result = {"status": "erro", "summary": str(error)[:300], "entries": []}
                driver.open()
            self.store.save_iml_check(candidate, result, owner or "cad")
            totals["checked"] += 1
            totals["deaths"] += result["status"] in {"obito_confirmado", "tentativa_com_obito"}
        return totals

    @staticmethod
    def _iml_message(totals: dict) -> str:
        if not totals["total"]:
            return "Nenhuma vítima pendente de checagem no IML."
        return (f"Checagem IML: {totals['checked']} vítima(s), {totals['deaths']} com óbito no IML, "
                f"{totals['errors']} com erro.")

    def _run_iml(self, page, start_date: str, end_date: str, only_pending: bool = True,
                 owner: str = "") -> bool:
        try:
            totals = self._check_iml(page, start_date, end_date, only_pending, owner)
            self._set("complete", self._iml_message(totals), totals, progress=100)
            if self.on_import and totals["checked"]:
                self.on_import()
            return True
        except CadCancelled:
            self._set("cancelled", "Checagem IML cancelada. Os resultados já lidos foram mantidos.")
            return True
        except (PlaywrightError, ValueError, OSError, TimeoutError) as error:
            if page.is_closed() or not page.url.startswith(CAD_ORIGIN + "/") or urlparse(page.url).path == urlparse(LOGIN_URL).path:
                with self.lock:
                    self.session_active = False
                self._set("error", "A sessão do CAD expirou. Entre novamente para continuar a checagem.")
                return False
            self._set("error", str(error)[:500])
            return True

    def _login(self, page, cpf: str, password: str) -> None:
        page.goto(LOGIN_URL, wait_until="load", timeout=45000)
        page.wait_for_function("""() => {
            const form = document.querySelector('#login-form');
            return document.readyState === 'complete' && !!form && !!document.querySelector('#cpf')
                && !!document.querySelector('#senha')
                && !!window.jQuery?._data?.(form, 'events')?.submit?.length;
        }""", timeout=20000)
        page.locator("#cpf").fill(cpf)
        page.locator("#senha").fill(password)
        page.locator('#login-form input[type="submit"]').click()
        self._set("token", "Aguarde o token do CAD e informe-o aqui.", progress=8)

    def _resume_access(self, page) -> bool:
        page.goto(MENU_URL, wait_until="load", timeout=45000)
        for _ in range(20):
            self._check_stop()
            if page.is_closed():
                raise ValueError("A janela do CAD foi fechada.")
            if urlparse(page.url).path == MENU_PATH:
                text = page.locator("body").inner_text(timeout=3000)
                if "usuário não autorizado" not in text.casefold():
                    self._set("filtering", "Sessão do CAD reutilizada.", progress=15)
                    return True
            fields = page.locator("input:visible").all()
            if any(TOKEN_WORDS.search(" ".join(field.get_attribute(name) or "" for name in
                                           ("id", "name", "placeholder", "autocomplete", "aria-label")))
                   for field in fields):
                self._set("token", "A sessão exige um novo token do CAD.", progress=8)
                self._await_access(page)
                return True
            if page.locator("#login-form").count():
                return False
            page.wait_for_timeout(500)
        return False

    def _await_access(self, page) -> None:
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline:
            self._check_stop()
            if page.is_closed():
                raise ValueError("A janela do CAD foi fechada.")
            if urlparse(page.url).path == MENU_PATH:
                if self.token_sent:  # token novo confirmado: vale 24 horas a partir de agora
                    self.token_at = time.time()
                self._set("filtering", "Acesso confirmado. Preparando a consulta.", progress=15)
                return
            error = page.locator("#errolog")
            if error.count() and error.is_visible() and error.inner_text().strip():
                if urlparse(page.url).path == urlparse(LOGIN_URL).path:
                    raise ValueError("O CAD recusou o login. Confira CPF e senha na página oficial.")
                if self.status()["phase"] != "token":
                    self._set("token", "O CAD recusou o código. Confira o token e tente novamente.")
            try:
                command, value = self.commands.get(timeout=1)
            except queue.Empty:
                continue
            if command == "disconnect":
                raise ValueError("Sessão do CAD encerrada.")
            if command == "token":
                self._fill_token(page, value)
        raise TimeoutError("A autenticação do CAD expirou. Inicie uma nova consulta.")

    def _fill_token(self, page, token: str) -> None:
        if not page.url.startswith(CAD_ORIGIN + "/"):
            raise ValueError("A página de token não pertence ao CAD.")
        fields = page.locator("input:visible").all()
        matches = []
        for field in fields:
            if field.is_disabled():
                continue
            description = " ".join(field.get_attribute(name) or "" for name in
                                   ("id", "name", "placeholder", "autocomplete", "aria-label"))
            if TOKEN_WORDS.search(description):
                matches.append(field)
        if len(matches) != 1:
            raise ValueError("O campo de token não foi identificado no CAD. A consulta foi interrompida.")
        field = matches[0]
        field.fill(token)
        form = field.locator("xpath=ancestor::form[1]")
        if form.count() != 1:
            raise ValueError("O formulário de token do CAD não foi identificado. A consulta foi interrompida.")
        submit = form.locator('button[type="submit"],input[type="submit"]')
        if submit.count() == 1:
            submit.click()
        else:
            field.press("Enter")
        self.token_sent = True
        self._set("verifying", "Aguardando a confirmação do token no CAD…")

    def _wait_control(self, page, label: str | tuple[str, ...], timeout: int = 45000) -> str:
        labels = (label,) if isinstance(label, str) else label
        deadline = time.monotonic() + timeout / 1000
        while time.monotonic() < deadline:
            self._check_stop()
            context = getattr(page, "context", None)
            pages = context.pages if context else [page]
            if not any(not candidate.is_closed() and candidate.url.startswith(CAD_ORIGIN + "/")
                       for candidate in pages):
                raise ValueError("A página do CAD foi fechada ou mudou de origem.")
            for candidate in pages:
                if candidate.is_closed() or not candidate.url.startswith(CAD_ORIGIN + "/"):
                    continue
                frames = getattr(candidate, "frames", None) or [candidate]
                for frame in frames:
                    if frame is not candidate and not frame.url.startswith(CAD_ORIGIN + "/"):
                        continue
                    try:
                        found = frame.wait_for_function(r"""labels => {
            const normalize = value => String(value || '').normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
            const controls = [...document.querySelectorAll(
            'button,input[type="button"],input[type="submit"],a,[role="button"]')]
              .filter(element => element.getClientRects().length && !element.disabled);
            return labels.find(label => controls.some(element =>
              [element.textContent, element.value, element.getAttribute('aria-label'), element.title]
                .some(value => normalize(value) === normalize(label)))) || false;
          }""", arg=list(labels), timeout=250)
                        self._cad_control_page = candidate
                        self._cad_control_frame = frame
                        return found.json_value()
                    except PlaywrightError:
                        pass
        shown = self._visible_controls(page)
        raise TimeoutError(f"O CAD não mostrou {' ou '.join(labels)} após a etapa anterior."
                           + (f" Botões visíveis na tela: {', '.join(shown)}." if shown else ""))

    def _visible_controls(self, page) -> list[str]:
        """Rótulos dos botões visíveis, só para diagnosticar a tela; não lê registros."""
        context = getattr(page, "context", None)
        pages = context.pages if context else [page]
        found: list[str] = []
        for candidate in pages:
            if candidate.is_closed() or not candidate.url.startswith(CAD_ORIGIN + "/"):
                continue
            for frame in getattr(candidate, "frames", None) or [candidate]:
                if frame is not candidate and not frame.url.startswith(CAD_ORIGIN + "/"):
                    continue
                try:
                    labels = frame.evaluate(r"""() => [...document.querySelectorAll(
            'button,input[type="button"],input[type="submit"],a,[role="button"]')]
              .filter(element => element.getClientRects().length && !element.disabled)
              .map(element => String(element.textContent || element.value || element.title ||
                element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
              .filter(label => label && label.length <= 40)""")
                except PlaywrightError:
                    continue
                for label in labels or []:
                    if label not in found:
                        found.append(label)
        return found[:25]

    def _action(self, page, action: str, message: str, options: dict | None = None,
                progress: int | None = None) -> dict:
        self._check_stop()
        active_page = getattr(self, "_cad_control_page", page)
        if active_page.is_closed() or not active_page.url.startswith(CAD_ORIGIN + "/"):
            raise ValueError("A página atual não pertence ao CAD.")
        self._set("filtering", message, progress=progress)
        frame = getattr(self, "_cad_control_frame", active_page)
        if frame is not active_page and not frame.url.startswith(CAD_ORIGIN + "/"):
            raise ValueError("A janela interna do CAD mudou de origem.")
        result = frame.evaluate(f"({ACTIONS})({json.dumps(action)}, {json.dumps(options or {})})")
        if not result or not result.get("ok"):
            raise ValueError(result.get("reason", f"O CAD não concluiu {action}.") if result else
                             f"O CAD não concluiu {action}.")
        return result

    def _select_all_columns(self, page, source: str = "ocorrencias") -> None:
        initial_count = None
        for _ in range(200):
            inventory = self._action(page, "columnInventory", "Selecionando as colunas do relatório.",
                                     {"grade": GRADES.get(source, "occurrences")})
            if not inventory.get("count"):
                self._set("filtering", "Todas as colunas foram selecionadas.", progress=70)
                return
            if initial_count is None:
                initial_count = inventory["count"]
            start, end = inventory["from"], inventory["to"]
            active_page = getattr(self, "_cad_control_page", page)
            frame = getattr(self, "_cad_control_frame", active_page)
            offset = {"x": 0, "y": 0}
            if frame is not active_page and frame.parent_frame:
                box = frame.frame_element().bounding_box()
                if box is None:
                    raise ValueError("A janela interna do CAD não está visível.")
                offset = {"x": box["x"], "y": box["y"]}
            viewport = active_page.evaluate("({width: innerWidth, height: innerHeight})")
            for point in (start, end):
                point["x"] += offset["x"]
                point["y"] += offset["y"]
                if not (0 <= point["x"] < viewport["width"] and 0 <= point["y"] < viewport["height"]):
                    raise ValueError("Uma coluna está fora da janela do CAD.")
            active_page.mouse.move(start["x"], start["y"])
            active_page.mouse.down()
            active_page.wait_for_timeout(150)
            active_page.mouse.move(end["x"], end["y"], steps=24)
            active_page.wait_for_timeout(100)
            active_page.mouse.up()
            active_page.wait_for_timeout(350)
            after = self._action(page, "columnInventory", "Conferindo as colunas selecionadas.",
                                 {"grade": GRADES.get(source, "occurrences")})
            if after.get("count", 0) >= inventory["count"]:
                raise ValueError("O CAD não confirmou a seleção de uma coluna.")
            selected = initial_count - after.get("count", 0)
            self._set("filtering", f"Selecionando as colunas: {selected} de {initial_count}.",
                      progress=40 + (30 * selected // initial_count))
        raise ValueError("A lista de colunas excedeu o limite esperado.")

    def _request_xls_download(self, page):
        """Observa o download antes de selecionar XLS; o CAD pode dispensar Baixar."""
        downloads = []
        watched = []

        def received_download(download):
            downloads.append(download)

        def watch_page(candidate):
            candidate.on("download", received_download)
            watched.append(candidate)

        context = page.context
        for candidate in context.pages:
            watch_page(candidate)
        context.on("page", watch_page)
        try:
            started = time.monotonic()
            self._action(page, "xls", "Gerando a planilha XLS.", progress=78)
            deadline = started + XLS_DOWNLOAD_TIMEOUT_SECONDS
            clicked_download = False
            reported_minute = -1
            download_label = re.compile(r"\bBaixar\b", re.IGNORECASE)
            while not downloads and time.monotonic() < deadline:
                self._check_stop()
                elapsed_minute = int((time.monotonic() - started) // 60)
                if elapsed_minute != reported_minute:
                    reported_minute = elapsed_minute
                    if clicked_download:
                        message = f"Aguardando o navegador receber o XLS ({elapsed_minute} min). Você pode cancelar."
                    else:
                        message = f"Aguardando o CAD gerar o XLS ({elapsed_minute} min). Você pode cancelar."
                    self._set("downloading", message, progress=78)
                if not clicked_download:
                    for candidate in context.pages:
                        if candidate.is_closed() or not candidate.url.startswith(CAD_ORIGIN + "/"):
                            continue
                        for frame in candidate.frames:
                            if not (frame.url.startswith(CAD_ORIGIN + "/") or frame.url == "about:blank"):
                                continue
                            controls = (frame.get_by_role("button", name=download_label),
                                        frame.get_by_role("link", name=download_label),
                                        frame.get_by_text("Baixar", exact=True))
                            for control in controls:
                                try:
                                    if not control.first.is_visible():
                                        continue
                                    self._set("downloading", "Baixando o XLS do CAD…", progress=80)
                                    control.first.click(timeout=10000)
                                    clicked_download = True
                                    break
                                except PlaywrightError:
                                    continue
                            if clicked_download:
                                break
                        if clicked_download:
                            break
                if not downloads:
                    active_page = next((candidate for candidate in context.pages if not candidate.is_closed()), None)
                    if active_page is None:
                        raise ValueError("A janela do CAD foi fechada durante a exportação.")
                    active_page.wait_for_timeout(500)
            self._check_stop()
            if not downloads:
                if clicked_download:
                    raise TimeoutError("O CAD mostrou Baixar, mas o navegador não recebeu o XLS em 15 minutos.")
                raise TimeoutError("O CAD não liberou o download do XLS em 15 minutos. Tente um período menor.")
            self._set("downloading", "Recebendo o XLS do CAD…", progress=80)
            return downloads[0]
        finally:
            context.remove_listener("page", watch_page)
            for candidate in watched:
                candidate.remove_listener("download", received_download)

    def _mvi_unit(self, page) -> None:
        """Restringe ao 10º BPM pelo campo de unidade da tela Pesquisar pessoas."""
        try:
            self._action(page, "mviUnit", "Selecionando a unidade 10º BPM.", progress=25)
        except ValueError as error:
            raise ValueError(f"A grade de envolvidos não mostrou filtro de unidade reconhecível. {error} "
                             "A consulta foi interrompida para não baixar envolvidos de outras unidades.") from None

    def _seed_live_from_rows(self, rows: list[dict]) -> None:
        """Alimenta o painel ao vivo com as ocorrências de hoje já baixadas, sem nova consulta ao CAD."""
        today = date.today().isoformat()
        todays = [row for row in rows if split_date_time(pick(row, "date"))[0] == today]
        self.live.begin(datetime.now())
        self.live.update(todays, today, datetime.now())

    def _download_and_import(self, page, start_date: str, end_date: str,
                             source: str = "ocorrencias", seed_live: bool = False) -> dict:
        if source not in CAD_SOURCES:
            raise ValueError("Base do CAD inválida.")
        filename, content = self._download_xls(page, start_date, end_date, source)
        if not filename and not content:
            return self._empty_result(source)
        if not content:
            raise ValueError("O XLS está vazio ou acima do limite de 64 MB.")
        try:
            rows = read_rows(filename, content)
        except Exception:  # noqa: BLE001 — arquivo ilegível: a importação abaixo explica o motivo.
            rows = None
        if rows is not None and not rows:
            return self._empty_result(source)
        if seed_live and source == "ocorrencias" and rows:
            self._seed_live_from_rows(rows)
        self._set("importing", "Validando e importando " + source + " no sistema 2.0.", progress=88)
        result = self.store.import_file(source, filename, content, "partial", require_accepted=True)
        if self.on_import:
            self.on_import()
        return {
            "row_count": result["row_count"], "inserted": result["inserted"],
            "updated": result["updated"], "quarantined": result["quarantined"],
            "repeated": result["repeated"],
        }

    def _empty_result(self, source: str) -> dict:
        """Período sem registros no CAD: nada a gravar, mas a base conta como conferida hoje."""
        self._mark_checked(source)
        return {"row_count": 0, "inserted": 0, "updated": 0, "quarantined": 0,
                "repeated": False, "empty": True}

    def _checked_days(self) -> dict[str, str]:
        try:
            data = json.loads(self.checked_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return {key: value for key, value in data.items()
                if key in CAD_SOURCES and isinstance(value, str)} if isinstance(data, dict) else {}

    def _mark_checked(self, source: str) -> None:
        days = self._checked_days() | {source: date.today().isoformat()}
        try:
            self.checked_file.parent.mkdir(parents=True, exist_ok=True)
            self.checked_file.write_text(json.dumps(days), encoding="utf-8")
        except OSError:
            pass  # sem gravar a conferência, a próxima atualização só repete a consulta

    def last_update_days(self, sources) -> dict[str, str | None]:
        """Último dia de importação ou de consulta sem registros de cada base do CAD."""
        imported = self.store.last_import_days(sources)
        checked = self._checked_days()
        return {source: max(filter(None, (imported.get(source), checked.get(source))), default=None)
                for source in sources}

    def _wait_results(self, page, timeout: int = 120000) -> bool:
        """True quando a grade mostra Colunas; False quando o CAD avisa que não há registros."""
        deadline = time.monotonic() + timeout / 1000
        while True:
            try:
                self._wait_control(page, "Colunas", 1500)
                return True
            except TimeoutError:
                if self._grid_empty(page):
                    return False
                if time.monotonic() >= deadline:
                    raise

    def _grid_empty(self, page) -> bool:
        """Procura no texto visível do CAD o aviso de consulta sem registros; não lê registros."""
        context = getattr(page, "context", None)
        for candidate in (context.pages if context else [page]):
            if candidate.is_closed() or not candidate.url.startswith(CAD_ORIGIN + "/"):
                continue
            for frame in getattr(candidate, "frames", None) or [candidate]:
                if frame is not candidate and not frame.url.startswith(CAD_ORIGIN + "/"):
                    continue
                try:
                    if frame.evaluate(r"""pattern => new RegExp(pattern).test(
            String(document.body ? document.body.innerText : '').normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toUpperCase())""", EMPTY_GRID_PATTERN):
                        return True
                except PlaywrightError:
                    continue
        return False

    def _download_xls(self, page, start_date: str, end_date: str, source: str = "ocorrencias",
                      url: str | None = None, keep: bool = True) -> tuple[str, bytes]:
        """Filtra a grade do CAD e baixa o XLS; keep=False sobrescreve um único arquivo temporário."""
        url = url or SOURCE_URLS[source]
        if not url.startswith(CAD_ORIGIN + "/app/cad/"):
            raise ValueError("A tela pedida não pertence ao CAD.")
        page.goto(url, wait_until="load", timeout=45000)
        self._cad_control_page = page
        self._cad_control_frame = page
        if not page.url.startswith(url):
            raise ValueError("A consulta de " + source + " não abriu no CAD.")
        search_labels = ("Filtrar", "Pesquisa Avançada", "Pesquisar") if source == "mvi_cad" else (
            ("Pesquisa Avançada", "Pesquisar") if source in GRID_SOURCES else "Pesquisar")
        search_control = self._wait_control(page, search_labels)
        search_action = {"Filtrar": "filter", "Pesquisar": "search"}.get(search_control, "advancedSearch")
        self._action(page, "dateRangeMode", "Selecionando o intervalo de datas.", progress=18)
        page.wait_for_timeout(800)
        self._action(page, "dateRangeValues", "Preenchendo as datas da consulta.",
                     {"startDate": start_date, "endDate": end_date}, progress=22)
        if source == "mvi_cad":
            # Mesmo caminho da exportação manual: Pesquisar pessoas, datas, 10º BPM e todas as
            # colunas. O arquivo traz pessoas de todas as naturezas; as regras do MVI CAD
            # separam as vítimas na importação, como na importação manual.
            self._mvi_unit(page)
            self._action(page, search_action, "Pesquisando pessoas do 10º BPM no CAD.", progress=32)
        elif source in {"drogas", "armas", "apreendidos"}:
            self._action(page, "dispatchUnit", "Selecionando Unidade de Despacho 10º BPM.", progress=25)
            if source == "drogas":
                self._action(page, "titular", "Marcando Titular na ocorrência.", progress=28)
            self._action(page, search_action, "Pesquisando " + source + " no CAD.", progress=32)
        else:
            self._action(page, "agency", "Selecionando Polícia Militar.", progress=25)
            page.wait_for_timeout(800)
            self._action(page, "unit", "Selecionando 10º BPM.", progress=28)
            self._action(page, "search", "Pesquisando ocorrências no CAD.", progress=32)
        if not self._wait_results(page):
            return "", b""  # o CAD informou que não há registros no período
        self._action(page, "columnMenu", "Abrindo a configuração de colunas.", progress=40)
        self._wait_control(page, "Aplicar")
        self._select_all_columns(page, source)
        self._action(page, "columns", "Aplicando todas as colunas.",
                     {"grade": GRADES.get(source, "occurrences")}, progress=72)
        # Algumas grades (como a de envolvidos) mostram XLS direto na barra, sem o menu Exportação.
        export_control = self._wait_control(page, ("Exportação", "XLS"), 120000)
        if export_control == "Exportação":
            self._action(page, "exportMenu", "Abrindo as opções de exportação.", progress=75)
            page.wait_for_timeout(300)
        download = self._request_xls_download(page)
        if download.failure():
            raise ValueError("O CAD não concluiu o download do XLS.")
        filename = Path(download.suggested_filename).name
        if Path(filename).suffix.lower() != ".xls":
            raise ValueError("O CAD enviou um arquivo diferente de XLS.")
        self.download_dir.mkdir(parents=True, exist_ok=True)
        saved = self.download_dir / (f"{datetime.now():%Y%m%d-%H%M%S}-{filename}" if keep else f"{source}-ultima-leitura.xls")
        download.save_as(saved)
        self._check_stop()
        content = saved.read_bytes()
        if not keep:
            saved.unlink(missing_ok=True)
        if len(content) > MAX_UPLOAD_BYTES:
            raise ValueError("O XLS está acima do limite de 64 MB.")
        return filename, content
