"""Sessão do eSAJ (TJAL) aberta em janela visível; o próprio usuário digita login, senha e token.

O GTB não recebe nem guarda as credenciais do eSAJ: apenas detecta que a sessão foi aberta e,
a pedido, lê a página pública de cada processo da lista importada.
"""

from __future__ import annotations

import queue
import threading
import time
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.esaj.cases import EsajStore, result_from_page

ESAJ_ORIGIN = "https://www2.tjal.jus.br"
LOGIN_URL = ESAJ_ORIGIN + "/esaj?servico=190090"
LOGIN_TIMEOUT_SECONDS = 15 * 60
PAUSE_BETWEEN_PROCESSES = 1.5
BUSY = {"opening", "reading", "cancelling"}

LOGIN_STATE_SCRIPT = """() => {
  const onLogin = /sajcas\\/login/i.test(location.href) || !!document.querySelector('input[type="password"]');
  const logout = !!document.querySelector('a[href*="logout" i], a[href*="sair" i]');
  return { onLogin, logout };
}"""

# Leitura da página do processo (consulta de 1º e 2º grau do eSAJ), com seletores alternativos.
EXTRACT_SCRIPT = """() => {
  const text = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\\s+/g, ' ').trim();
  const pick = (...selectors) => {
    for (const selector of selectors) {
      const value = text(document.querySelector(selector));
      if (value) return value;
    }
    return '';
  };
  const rows = selector => [...document.querySelectorAll(selector + ' tr')].map(row => ({
    data: text(row.querySelector('.dataMovimentacao, .dataMovimentacaoProcesso, td:first-child')),
    descricao: text(row.querySelector('.descricaoMovimentacao, .descricaoMovimentacaoProcesso, td:last-child')),
  })).filter(move => move.descricao);
  const all = rows('#tabelaTodasMovimentacoes');
  const body = text(document.body);
  return {
    numero: pick('#numeroProcesso'),
    situacao: pick('#labelSituacaoProcesso', '#situacaoProcesso'),
    classe: pick('#classeProcesso'),
    assunto: pick('#assuntoProcesso'),
    foro: pick('#foroProcesso', '#orgaoJulgadorProcesso'),
    vara: pick('#varaProcesso', '#secaoProcesso'),
    movimentos: all.length ? all : rows('#tabelaUltimasMovimentacoes'),
    lista: [...document.querySelectorAll('a.linkProcesso, #listagemDeProcessos a[href*="show.do"]')]
      .map(link => ({ numero: text(link), href: link.href })),
    naoEncontrado: /n[aã]o existem informa[cç][oõ]es dispon[ií]veis|n[aã]o foi poss[ií]vel encontrar/i.test(body),
    segredo: /segredo de justi[cç]a|senha do processo/i.test(body),
    loginNecessario: /sajcas\\/login/i.test(location.href),
  };
}"""


def search_urls(number: str) -> list[str]:
    """Endereços de consulta do número unificado na 1ª e na 2ª instância do eSAJ."""
    head, origin = number[:15], number[-4:]
    first = {"conversationId": "", "cbPesquisa": "NUMPROC", "numeroDigitoAnoUnificado": head,
             "foroNumeroUnificado": origin, "dadosConsulta.valorConsultaNuUnificado": number,
             "dadosConsulta.valorConsulta": "", "dadosConsulta.tipoNuProcesso": "UNIFICADO"}
    second = {"conversationId": "", "paginaConsulta": "1", "cbPesquisa": "NUMPROC",
              "numeroDigitoAnoUnificado": head, "foroNumeroUnificado": origin,
              "dePesquisaNuUnificado": number, "dePesquisa": "", "tipoNuProcesso": "UNIFICADO"}
    return [f"{ESAJ_ORIGIN}/cpopg/search.do?{urlencode(first)}",
            f"{ESAJ_ORIGIN}/cposg5/search.do?{urlencode(second)}"]


def choose_link(links: list[dict], number: str) -> str:
    digits = "".join(char for char in number if char.isdigit())
    for link in links:
        if digits in "".join(char for char in link.get("numero", "") if char.isdigit()):
            return link.get("href", "")
    return links[0].get("href", "") if links else ""


def page_has_data(data: dict) -> bool:
    return bool(data.get("movimentos") or data.get("situacao") or data.get("classe"))


class EsajCancelled(Exception):
    """Leitura interrompida pelo usuário."""


class EsajManager:
    def __init__(self, store: EsajStore, data_dir: Path, on_consult=None):
        self.store = store
        self.profile_dir = data_dir / "esaj" / "browser-profile"
        self.on_consult = on_consult
        self.lock = threading.RLock()
        self.commands: queue.Queue = queue.Queue()
        self.stop = threading.Event()
        self.cancel_requested = threading.Event()
        self.worker: threading.Thread | None = None
        self.owner = ""
        self.phase = "idle"
        self.message = "Sessão do eSAJ fechada."
        self.done = 0
        self.total = 0
        self.current = ""

    def status(self) -> dict:
        with self.lock:
            return {"phase": self.phase, "message": self.message, "done": self.done,
                    "total": self.total, "current": self.current, "owner": self.owner,
                    "session_active": bool(self.worker and self.worker.is_alive())}

    def _set(self, phase: str, message: str, **values) -> None:
        with self.lock:
            self.phase, self.message = phase, message
            for key, value in values.items():
                setattr(self, key, value)

    def _check_owner(self, owner: str) -> None:
        if self.worker and self.worker.is_alive() and self.owner and self.owner != owner:
            raise ValueError("A sessão do eSAJ pertence a outro perfil local.")

    def start(self, owner: str) -> dict:
        with self.lock:
            self._check_owner(owner)
            if self.worker and self.worker.is_alive():
                return self.status()
            self.commands = queue.Queue()
            self.stop.clear()
            self.cancel_requested.clear()
            self.owner = owner
            self._set("opening", "Abrindo a janela de login do eSAJ…", done=0, total=0, current="")
            self.worker = threading.Thread(target=self._run, daemon=True)
            self.worker.start()
        return self.status()

    def confirm_login(self, owner: str) -> dict:
        self._check_owner(owner)
        if self.status()["phase"] != "login":
            raise ValueError("Não há login do eSAJ aguardando confirmação.")
        self.commands.put(("confirm", None))
        return self.status()

    def consult(self, owner: str, only_pending: bool) -> dict:
        with self.lock:
            self._check_owner(owner)
            if not (self.worker and self.worker.is_alive()) or self.phase != "ready":
                raise ValueError("Entre no eSAJ e aguarde a sessão ficar pronta antes de consultar.")
            numbers = self.store.numbers(only_pending)
            if not numbers:
                raise ValueError("Não há processos do TJAL para consultar nesta lista."
                                 if not only_pending else "Todos os processos da lista já foram consultados.")
            self.cancel_requested.clear()
            self._set("reading", "Consultando processos no eSAJ…", done=0, total=len(numbers), current="")
            self.commands.put(("consult", numbers))
        if self.on_consult:
            self.on_consult(owner, len(numbers))
        return self.status()

    def cancel(self, owner: str) -> dict:
        self._check_owner(owner)
        if self.status()["phase"] == "reading":
            self.cancel_requested.set()
            self._set("cancelling", "Interrompendo a consulta…")
        return self.status()

    def disconnect(self, owner: str) -> dict:
        self._check_owner(owner)
        self.stop.set()
        self.cancel_requested.set()
        self.commands.put(("disconnect", None))
        if not (self.worker and self.worker.is_alive()):
            self._set("idle", "Sessão do eSAJ fechada.")
        return self.status()

    def _run(self) -> None:
        try:
            with sync_playwright() as playwright:
                self.profile_dir.mkdir(parents=True, exist_ok=True)
                options = {"headless": False, "no_viewport": True}
                try:
                    context = playwright.chromium.launch_persistent_context(
                        str(self.profile_dir), channel="chrome", **options)
                except PlaywrightError:
                    context = playwright.chromium.launch_persistent_context(
                        str(self.profile_dir), channel="msedge", **options)
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60000)
                    self._await_login(page)
                    self._set("ready", "Sessão do eSAJ ativa. Importe a lista e consulte os processos.")
                    while not self.stop.is_set() and not page.is_closed():
                        try:
                            command, value = self.commands.get(timeout=1)
                        except queue.Empty:
                            continue
                        if command == "disconnect":
                            break
                        if command == "consult":
                            self._consult(page, value)
                finally:
                    try:
                        context.close()
                    except PlaywrightError:
                        pass
        except EsajCancelled:
            pass
        except PlaywrightError:
            if not self.stop.is_set():
                self._set("error", "A janela do eSAJ foi fechada ou o navegador falhou. Entre novamente.")
        except (ValueError, OSError, TimeoutError) as error:
            if not self.stop.is_set():
                self._set("error", str(error))
        finally:
            with self.lock:
                self.owner = ""
                if self.stop.is_set() or self.phase not in {"error"}:
                    self.phase, self.message = "idle", "Sessão do eSAJ fechada."

    def _await_login(self, page) -> None:
        self._set("login", "Na janela do eSAJ que abriu, informe login, senha e token. "
                           "O GTB continua sozinho ao detectar a entrada.")
        deadline = time.monotonic() + LOGIN_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            if self.stop.is_set() or page.is_closed():
                raise EsajCancelled()
            try:
                command, _ = self.commands.get(timeout=1)
                if command == "disconnect":
                    raise EsajCancelled()
                if command == "confirm":
                    return
            except queue.Empty:
                pass
            if any(self._logged_in(open_page) for open_page in page.context.pages):
                return
        raise TimeoutError("O login no eSAJ não foi concluído em 15 minutos.")

    @staticmethod
    def _logged_in(page) -> bool:
        try:
            state = page.evaluate(LOGIN_STATE_SCRIPT)
        except PlaywrightError:
            return False  # página trocando de endereço durante o login
        return bool(state.get("logout")) and not state.get("onLogin")

    def _consult(self, page, numbers: list[str]) -> None:
        index = 0
        while index < len(numbers):
            if self.stop.is_set():
                return
            if self.cancel_requested.is_set():
                self._set("ready", f"Consulta interrompida: {index} de {len(numbers)} processos lidos.",
                          current="")
                return
            number = numbers[index]
            self._set("reading", f"Consultando {number} ({index + 1} de {len(numbers)})…",
                      current=number, done=index)
            try:
                data = self._read_process(page, number)
            except PlaywrightError:
                if page.is_closed():
                    raise
                data = None
            if data and data.get("loginNecessario"):
                self._await_login(page)  # sessão expirou: espera novo login e repete o processo
                self._set("reading", "Sessão retomada. Continuando a consulta…")
                continue
            result = (result_from_page(data) if data else
                      {"estado": "erro", "erro": "O eSAJ não respondeu a tempo para este processo."})
            self.store.save_result(number, result)
            index += 1
            time.sleep(PAUSE_BETWEEN_PROCESSES)
        self._set("ready", f"Consulta concluída: {len(numbers)} processos lidos.", done=len(numbers),
                  current="")

    def _read_process(self, page, number: str) -> dict:
        data: dict = {}
        for url in search_urls(number):
            data = self._load(page, url)
            if data.get("lista") and not page_has_data(data):
                href = choose_link(data["lista"], number)
                if href.startswith(ESAJ_ORIGIN + "/"):
                    data = self._load(page, href)
            if page_has_data(data) or data.get("loginNecessario") or data.get("segredo"):
                return data
        return data

    @staticmethod
    def _load(page, url: str) -> dict:
        page.goto(url, wait_until="domcontentloaded", timeout=60000)
        try:
            page.wait_for_load_state("networkidle", timeout=15000)
        except PlaywrightError:
            pass
        return page.evaluate(EXTRACT_SCRIPT)
