"""Sessão do eSAJ (TJAL) operada a partir da tela do GTB.

Duas formas de entrar: pelo Chrome do próprio usuário, onde ele entra no eSAJ como sempre (certificado
digital, Web Signer e senha do token) e a extensão "GTB eSAJ" lê os processos pedidos pelo GTB; ou
com CPF e senha informados no GTB, num navegador em segundo plano. Nenhuma credencial é gravada. A
leitura de cada processo guarda a situação, as movimentações e a folha (documento) vinculada à
movimentação de incineração ou destruição e ao termo de restituição ou devolução de material; a folha de
qualquer outra movimentação é baixada quando o usuário pede.
"""

from __future__ import annotations

import base64
import json
import os
import queue
import re
import subprocess
import threading
import time
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.esaj.bridge import BridgeUnavailable, EsajBridge
from gtb.esaj.cases import EsajStore, movement_key, result_from_page

ESAJ_ORIGIN = "https://www2.tjal.jus.br"
# Página de login (CAS) do eSAJ; o portal /esaj não mostra CPF e senha antes de "Identificar-se".
LOGIN_URL = ESAJ_ORIGIN + "/sajcas/login?" + urlencode(
    {"service": ESAJ_ORIGIN + "/esaj/j_spring_cas_security_check"})
LOGIN_TIMEOUT_SECONDS = 60
TOKEN_TIMEOUT_SECONDS = 10 * 60
CHROME_LOGIN_TIMEOUT_SECONDS = 20 * 60
EXTENSION_MESSAGE = (
    "Aguardando a extensão GTB eSAJ no seu Chrome. Deixe o Google Chrome aberto; se a extensão ainda não "
    "estiver instalada, use “Instalar a extensão no Chrome” (só na primeira vez).")
CHROME_LOGIN_MESSAGE = (
    "Abriu no seu Chrome a aba do eSAJ. Entre como sempre faz (Identificar-se, Certificado digital e senha "
    "do token). O GTB continua sozinho quando a entrada terminar; se entrou em outra aba, clique em "
    "“Já entrei no eSAJ”.")
READY_CHROME_MESSAGE = (
    "Sessão do eSAJ ativa no seu Chrome. Importe a lista e consulte os processos; a leitura usa uma aba "
    "do eSAJ, que pode ficar em segundo plano.")

def find_browser() -> str | None:
    """Chrome (ou Edge) instalado no Windows, usado para abrir a página de extensões."""
    places = [
        (os.environ.get("PROGRAMFILES", r"C:\Program Files"), r"Google\Chrome\Application\chrome.exe"),
        (os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), r"Google\Chrome\Application\chrome.exe"),
        (os.environ.get("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
        (os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), r"Microsoft\Edge\Application\msedge.exe"),
        (os.environ.get("PROGRAMFILES", r"C:\Program Files"), r"Microsoft\Edge\Application\msedge.exe"),
    ]
    for base, relative in places:
        if base and (Path(base) / relative).is_file():
            return str(Path(base) / relative)
    return None
PAUSE_BETWEEN_PROCESSES = 1.5
MAX_DOCUMENTS_PER_PROCESS = 5
DOCUMENT_TIMEOUT_SECONDS = 180
MAX_DOCUMENT_BYTES = 30 * 1024 * 1024

# Situação da tela de entrada: formulário de senha, pedido de token, sessão aberta ou erro.
LOGIN_STATE_SCRIPT = """() => {
  const shown = el => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const text = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\\s+/g, ' ').trim();
  // Janela "Validação de identificação" do eSAJ: abre sobre a página de login, com a senha ainda na tela.
  const tokenBox = shown(document.querySelector('#tokenInformado'))
    || [...document.querySelectorAll('#modalTokenDuploFator input')].some(shown);
  const password = !tokenBox && [...document.querySelectorAll('input[type="password"]')].some(shown);
  const fields = [...document.querySelectorAll('input')].filter(input => shown(input)
    && ['text', 'number', 'tel', ''].includes((input.getAttribute('type') || '').toLowerCase()));
  const body = text(document.body);
  const errorBox = [...document.querySelectorAll('.mensagemErro, #mensagemRetorno, .alert-danger, .erro, #spwTabelaMensagem, .aviso, #avisoTokenInvalido, #password-error, #username-error, .campoInvalido, .errorMsg, #msgErro')]
    .filter(shown).map(text).find(Boolean) || '';
  const onCas = /sajcas|login|token|autentica/i.test(location.pathname);
  const tokenField = fields.some(input => /token|codigo|c[oó]digo|otp|2fa|verifica/i.test(
    [input.name, input.id, input.placeholder, input.getAttribute('aria-label')].join(' ')));
  const token = tokenBox || (!password && (tokenField || (onCas && fields.length > 0
    && /token|c[oó]digo|verifica[cç][aã]o|autentica[cç][aã]o|duas etapas/i.test(body))));
  const logout = !!document.querySelector('a[href*="logout" i], a[href*="sair" i], [onclick*="logout" i]')
    || [...document.querySelectorAll('a, button')].some(el => /^\\s*sair\\s*$/i.test(text(el)));
  // Portal com o botão "Identificar-se" visível: ainda sem login.
  const identify = [...document.querySelectorAll('a, button')].some(el => shown(el)
    && /^\\s*identificar-se\\s*$/i.test(text(el)));
  // Login por certificado sem a extensão Web Signer no navegador.
  const webSigner = shown(document.querySelector('#webSignerNaoInstalado'))
    || shown(document.querySelector('#webSignerNaoSuportado'));
  return {
    password, token, logout, onCas, identify, webSigner,
    logged: !password && !token && !identify && (logout || !onCas),
    error: errorBox.slice(0, 200),
  };
}"""

# Retrato da tela para diagnóstico: só estrutura e texto, nunca valores digitados.
PAGE_SHAPE_SCRIPT = r"""() => {
  const text = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\s+/g, ' ').trim();
  const shown = el => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  for (const input of document.querySelectorAll('input')) {
    if (!['hidden', 'submit', 'button', 'checkbox', 'radio'].includes((input.type || '').toLowerCase())) input.value = '';
  }
  return {
    path: location.origin + location.pathname,
    title: document.title,
    text: text(document.body).slice(0, 3000),
    inputs: [...document.querySelectorAll('input, select, textarea')].filter(shown).map(el => ({
      tag: el.tagName.toLowerCase(), type: el.type || '', name: el.name || '', id: el.id || '',
      placeholder: el.placeholder || '', label: el.getAttribute('aria-label') || '' })),
    buttons: [...document.querySelectorAll('button, input[type=submit], input[type=button], a.btn, a[role=button]')]
      .filter(shown).map(el => ({ id: el.id || '', text: (text(el) || el.value || '').slice(0, 80) })),
  };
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
  const documentLink = row => {
    const link = row.querySelector('a[href*="abrirDocumentoVinculadoMovimentacao"], a.linkMovVincProc, a[href*="getPDF"], a[href*="pastadigital"]');
    return link ? link.href : '';
  };
  const rows = selector => [...document.querySelectorAll(selector + ' tr')].map(row => ({
    data: text(row.querySelector('.dataMovimentacao, .dataMovimentacaoProcesso, td:first-child')),
    descricao: text(row.querySelector('.descricaoMovimentacao, .descricaoMovimentacaoProcesso, td:last-child')),
    link: documentLink(row),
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
    url: /show\\.do/i.test(location.pathname) ? location.href : '',
    pasta: (() => {
      const link = document.querySelector('#linkPasta, a[href*="abrirPastaDigital"], a[href*="abrirPastaProcessoDigital"]');
      return link ? link.href : '';
    })(),
    lista: [...document.querySelectorAll('a.linkProcesso, #listagemDeProcessos a[href*="show.do"]')]
      .map(link => ({ numero: text(link), href: link.href })),
    naoEncontrado: /n[aã]o existem informa[cç][oõ]es dispon[ií]veis|n[aã]o foi poss[ií]vel encontrar/i.test(body),
    segredo: /segredo de justi[cç]a|senha do processo/i.test(body),
    loginNecessario: /sajcas\\/login/i.test(location.href),
  };
}"""

# Endereço do PDF dentro do visualizador de documentos do eSAJ, quando houver.
# O link da movimentação abre o visualizador da pasta digital: o PDF (getPDF.do) pode estar no
# iframe, no parâmetro "file" do visualizador PDF.js, num campo escondido ou no texto dos scripts,
# e às vezes dentro de um iframe da mesma origem. Os endereços com getPDF vêm primeiro.
PDF_SOURCE_SCRIPT = r"""() => {
  const found = [];
  const add = raw => {
    if (!raw || typeof raw !== 'string') return;
    let url;
    try { url = new URL(raw.replace(/&amp;/g, '&'), location.href); } catch (error) { return; }
    const file = url.searchParams.get('file');
    if (file) add(file);
    found.push(url.href);
  };
  const scan = doc => {
    doc.querySelectorAll('iframe[src], frame[src], embed[src], object[data], a[href]')
      .forEach(el => add(el.getAttribute('src') || el.getAttribute('data') || el.getAttribute('href')));
    doc.querySelectorAll('input[value*="getPDF" i]').forEach(el => add(el.value));
    for (const script of doc.querySelectorAll('script')) {
      for (const match of (script.textContent || '').matchAll(/["']([^"'\s]*getPDF\.do[^"'\s]*)["']/gi)) add(match[1]);
    }
    doc.querySelectorAll('iframe, frame').forEach(frame => {
      try { if (frame.contentDocument) scan(frame.contentDocument); } catch (error) { /* outra origem */ }
    });
  };
  scan(document);
  add(location.href);
  const unique = [...new Set(found)].filter(url => /getPDF|\.pdf(\?|$)|abrirDocumento|pastadigital/i.test(url));
  return unique.sort((a, b) => Number(/getPDF/i.test(b)) - Number(/getPDF/i.test(a)));
}"""

# Retrato do visualizador de documento quando a folha não é encontrada: endereços sem os valores
# dos parâmetros e sem texto do processo, só para ajustar a busca do PDF.
DOCUMENT_SHAPE_SCRIPT = r"""() => {
  const strip = raw => {
    try {
      const url = new URL(raw, location.href);
      return url.origin + url.pathname + (url.search ? '?' + [...url.searchParams.keys()].join('&') : '');
    } catch (error) { return ''; }
  };
  const frames = [...document.querySelectorAll('iframe, frame, embed, object')].map(el => ({
    tag: el.tagName.toLowerCase(), id: el.id || '',
    src: strip(el.getAttribute('src') || el.getAttribute('data') || '') }));
  const scripts = [...document.querySelectorAll('script')];
  return {
    path: strip(location.href), title: document.title.slice(0, 120), frames,
    scriptsWithGetPdf: scripts.filter(script => /getPDF/i.test(script.textContent || '')).length,
    scriptSources: scripts.map(script => strip(script.getAttribute('src') || '')).filter(Boolean).slice(0, 20),
    messages: [...document.querySelectorAll('.mensagemErro, #mensagemRetorno, .alert, .erro, #spwTabelaMensagem, h1, h2')]
      .map(el => (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160)).filter(Boolean).slice(0, 5),
  };
}"""

USERNAME_SELECTORS = ("#usernameForm", "input[name='username']", "input[name='login']",
                      "input[name*='cpf' i]", "input[type='text']")
PASSWORD_SELECTORS = ("#passwordForm", "input[name='password']", "input[type='password']")
IDENTIFY_BUTTONS = ("a:has-text('Identificar-se')", "button:has-text('Identificar-se')",
                    "a[href*='sajcas/login']")
LOGIN_BUTTONS = ("#pbEntrar", "button[type='submit']", "input[type='submit']")
TOKEN_SELECTORS = ("#tokenInformado", "input[name*='token' i]", "input[id*='token' i]",
                   "input[name*='codigo' i]", "input[id*='codigo' i]", "input[type='number']",
                   "input[type='text']")
TOKEN_BUTTONS = ("#btnEnviarToken", "#pbEnviar", "button[type='submit']", "input[type='submit']",
                 "button:has-text('Enviar')", "button:has-text('Validar')",
                 "button:has-text('Confirmar')", "button:has-text('Entrar')")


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


def esaj_url(url: str) -> bool:
    return isinstance(url, str) and url.startswith(ESAJ_ORIGIN + "/")



def open_extension_setup(folder: Path) -> None:
    """Abre a pasta da extensão e a página de extensões do navegador para a instalação manual."""
    if os.name != "nt":
        return
    try:
        os.startfile(str(folder))
    except OSError:
        pass
    browser = find_browser()
    if browser:
        page = "edge://extensions/" if browser.lower().endswith("msedge.exe") else "chrome://extensions/"
        try:
            subprocess.Popen([browser, page], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            pass


def masked_cpf(cpf: str) -> str:
    """CPF como a tela do eSAJ o formata ao digitar (000.000.000-00); sem a máscara o login falha."""
    return f"{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}"


def check_login(cpf: str, password: str) -> None:
    if not re.fullmatch(r"\d{11}", cpf or "") or not password or len(password) > 200:
        raise ValueError("Informe os 11 dígitos do CPF e a senha do eSAJ.")


class EsajCancelled(Exception):
    """Sessão encerrada pelo usuário."""


class EsajManager:
    def __init__(self, store: EsajStore, data_dir: Path, on_consult=None, version: str = "0.0.0"):
        self.store = store
        self.profile_dir = data_dir / "esaj" / "browser-profile"
        self.bridge = EsajBridge(data_dir / "esaj" / "extensao-chrome", version)
        self.documents_dir = data_dir / "esaj" / "documentos"
        self.diagnostics_dir = data_dir / "esaj" / "diagnostico"
        self.diagnostic = ""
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
        self.list_name = ""
        # Chamado quando a sessão fica pronta; devolve (lista, números, nome) para ler em seguida.
        self.on_ready = None

    def status(self) -> dict:
        with self.lock:
            return {"phase": self.phase, "message": self.message, "done": self.done,
                    "total": self.total, "current": self.current, "owner": self.owner,
                    "list": self.list_name, "diagnostic": self.diagnostic,
                    "extension": self.bridge.connected(),
                    "session_active": bool(self.worker and self.worker.is_alive())}

    def _set(self, phase: str, message: str, **values) -> None:
        with self.lock:
            self.phase, self.message = phase, message
            for key, value in values.items():
                setattr(self, key, value)

    def _check_owner(self, owner: str) -> None:
        if self.worker and self.worker.is_alive() and self.owner and self.owner != owner:
            raise ValueError("A sessão do eSAJ pertence a outro perfil local.")

    def start(self, owner: str, cpf: str, password: str) -> dict:
        with self.lock:
            self._check_owner(owner)
            if self.worker and self.worker.is_alive():
                return self.status()
            check_login(cpf, password)
            self._begin(owner, "Entrando no eSAJ…", self._run, (cpf, password))
        return self.status()

    def start_chrome(self, owner: str) -> dict:
        """Entrada pelo Chrome do usuário: ele entra no eSAJ e a extensão GTB eSAJ faz as leituras."""
        with self.lock:
            self._check_owner(owner)
            if self.worker and self.worker.is_alive():
                return self.status()
            self._begin(owner, EXTENSION_MESSAGE, self._run_bridge, ())
        return self.status()

    def recheck(self, owner: str) -> dict:
        """O usuário avisou que já entrou no eSAJ: o GTB confere de novo na aba da extensão."""
        self._check_owner(owner)
        if self.status()["phase"] == "certificate":
            self.commands.put(("recheck", None))
        return self.status()

    def install_extension(self, **options) -> Path:
        """Grava a extensão do Chrome na pasta local do GTB (sempre com as leituras desta versão)."""
        return self.bridge.write_extension(
            {name: source for source, name in BRIDGE_SCRIPTS.items()}, **options)

    def _begin(self, owner: str, message: str, target, args: tuple) -> None:
        self.commands = queue.Queue()
        self.stop.clear()
        self.cancel_requested.clear()
        self.owner = owner
        self._set("opening", message, done=0, total=0, current="", list_name="")
        self.worker = threading.Thread(target=target, args=args, daemon=True)
        self.worker.start()

    def submit_token(self, owner: str, token: str) -> dict:
        self._check_owner(owner)
        token = re.sub(r"\s+", "", token or "")
        if not re.fullmatch(r"[^\s<>]{4,64}", token):
            raise ValueError("Confira o token informado.")
        if self.status()["phase"] != "token":
            raise ValueError("O eSAJ ainda não pediu o token.")
        self.commands.put(("token", token))
        self._set("verifying", "Token enviado. Aguardando confirmação do eSAJ…")
        return self.status()

    def consult(self, owner: str, only_pending: bool, store: EsajStore | None = None,
                list_name: str = "principal") -> dict:
        store = store or self.store
        with self.lock:
            self._check_owner(owner)
            if not (self.worker and self.worker.is_alive()) or self.phase != "ready":
                raise ValueError("Entre no eSAJ e aguarde a sessão ficar pronta antes de consultar.")
            numbers = store.numbers(only_pending)
            if not numbers:
                raise ValueError("Não há processos do TJAL para consultar nesta lista."
                                 if not only_pending else "Todos os processos da lista já foram consultados.")
            self.cancel_requested.clear()
            self._set("reading", "Consultando processos no eSAJ…", done=0, total=len(numbers),
                      current="", list_name=list_name)
            self.commands.put(("consult", (store, numbers)))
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

    def _run(self, cpf: str, password: str) -> None:
        def body(playwright) -> None:
            self.profile_dir.mkdir(parents=True, exist_ok=True)
            options = {"headless": True, "accept_downloads": True}
            try:
                context = playwright.chromium.launch_persistent_context(
                    str(self.profile_dir), channel="chrome", **options)
            except PlaywrightError:
                context = playwright.chromium.launch_persistent_context(
                    str(self.profile_dir), channel="msedge", **options)
            try:
                page = context.pages[0] if context.pages else context.new_page()
                self._login(page, cpf, password)
                self._serve(page, "Sessão do eSAJ ativa. Importe a lista e consulte os processos.")
            finally:
                try:
                    context.close()
                except PlaywrightError:
                    pass

        self._session(body)

    def _run_bridge(self) -> None:
        def body() -> None:
            page = BridgePage(self.bridge, self.stop)
            self._await_chrome_login(page)
            self._serve(page, READY_CHROME_MESSAGE)

        self._session(body, browser=False)

    def _serve(self, page, message: str) -> None:
        """Sessão pronta: atende às consultas até o usuário encerrar ou fechar a janela."""
        self._set("ready", message)
        self._auto_consult(page)
        while not self.stop.is_set() and not page.is_closed():
            try:
                command, value = self.commands.get(timeout=1)
            except queue.Empty:
                continue
            if command == "disconnect":
                break
            if command == "consult":
                self._consult(page, *value)
            elif command == "document":
                self._serve_document(page, value)

    def _auto_consult(self, page) -> None:
        """Logo após a entrada: atualiza o acompanhamento dos processos sem o usuário pedir."""
        if not self.on_ready or self.stop.is_set():
            return
        self._set("ready", "Sessão pronta. Montando o acompanhamento dos processos…")
        try:
            job = self.on_ready(self.owner)
        except (OSError, ValueError) as error:
            self._set("ready", f"Sessão pronta, mas o acompanhamento não foi montado: {error}")
            return
        if not job or not job[1]:
            self._set("ready", "Sessão pronta. Acompanhamento em dia: nenhum processo com leitura vencida.")
            return
        store, numbers, name = job
        self.cancel_requested.clear()
        self._set("reading", f"Acompanhamento: lendo {len(numbers)} processos no eSAJ…", done=0,
                  total=len(numbers), current="", list_name=name)
        if self.on_consult:
            self.on_consult(self.owner, len(numbers))
        self._consult(page, store, numbers)

    def _take_recheck(self) -> bool:
        asked = False
        while True:
            try:
                command, _value = self.commands.get_nowait()
            except queue.Empty:
                return asked
            if command == "disconnect":
                raise EsajCancelled()
            asked = asked or command == "recheck"

    def _await_chrome_login(self, page) -> None:
        """Espera a extensão aparecer e o usuário entrar no eSAJ no próprio Chrome."""
        deadline = time.monotonic() + CHROME_LOGIN_TIMEOUT_SECONDS
        self._set("certificate", EXTENSION_MESSAGE)
        opened = False
        confirmations = 0
        while True:
            if self.stop.is_set():
                raise EsajCancelled()
            if time.monotonic() > deadline:
                raise TimeoutError("A entrada no eSAJ não terminou em 20 minutos. Entre novamente.")
            recheck = self._take_recheck()
            if not self.bridge.connected():
                if opened:
                    self._set("certificate", EXTENSION_MESSAGE)
                opened = False
                time.sleep(1)
                continue
            try:
                if not opened or recheck:
                    page.goto(LOGIN_URL, active=not opened)  # com sessão aberta, o eSAJ volta ao portal
                    opened = True
                    self._set("certificate", CHROME_LOGIN_MESSAGE)
            except PlaywrightError:
                opened = False
                continue
            state = self._state(page)
            if state.get("logged"):
                confirmations += 1
                if confirmations >= 2:
                    return
            else:
                confirmations = 0
                if state.get("error"):
                    self._set("certificate", f"O eSAJ informou: {state['error']} {CHROME_LOGIN_MESSAGE}")
            time.sleep(2)

    def _session(self, body, browser: bool = True) -> None:
        try:
            if browser:
                with sync_playwright() as playwright:
                    body(playwright)
            else:
                body()
        except EsajCancelled:
            pass
        except PlaywrightError:
            if not self.stop.is_set():
                self._set("error", "O navegador não concluiu a etapa: " + self.status()["message"])
        except (ValueError, OSError, TimeoutError) as error:
            if not self.stop.is_set():
                self._set("error", str(error))
        finally:
            with self.lock:
                self.owner = ""
                if self.stop.is_set() or self.phase != "error":
                    self.phase, self.message = "idle", "Sessão do eSAJ fechada."

    @staticmethod
    def _state(page) -> dict:
        try:
            return page.evaluate(LOGIN_STATE_SCRIPT) or {}
        except PlaywrightError:
            return {}  # página trocando de endereço

    @staticmethod
    def _first_visible(page, selectors: tuple[str, ...]):
        for selector in selectors:
            locator = page.locator(selector)
            for index in range(min(locator.count(), 5)):
                candidate = locator.nth(index)
                if candidate.is_visible():
                    return candidate
        return None

    def _submit(self, page, buttons: tuple[str, ...], field) -> None:
        button = self._first_visible(page, buttons)
        if button:
            button.click()
        else:
            field.press("Enter")

    def _login(self, page, cpf: str, password: str) -> None:
        page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60000)
        self._settle(page)
        state = self._state(page)
        if state.get("password") is False and not state.get("token") and (
                state.get("logout") or (state.get("logged") and not state.get("onCas"))):
            return  # sessão ainda válida no perfil local do navegador
        username = self._first_visible(page, USERNAME_SELECTORS)
        secret = self._first_visible(page, PASSWORD_SELECTORS)
        if (not username or not secret) and self._open_identification(page):
            username = self._first_visible(page, USERNAME_SELECTORS)
            secret = self._first_visible(page, PASSWORD_SELECTORS)
        if not username or not secret:
            self._diagnose(page, "login-nao-reconhecido")
            raise ValueError("A tela de login do eSAJ não foi reconhecida. Tente novamente em instantes.")
        cpf_tab = self._first_visible(page, ("#linkAbaCpf",))
        if cpf_tab and cpf_tab.get_attribute("aria-selected") != "true":
            cpf_tab.click()  # aba do certificado digital desativa os campos de CPF e senha
        username.fill(masked_cpf(cpf))
        secret.fill(password)
        self._set("verifying", "Conferindo CPF e senha no eSAJ…")
        self._submit(page, LOGIN_BUTTONS, secret)
        self._await_access(page)

    def _open_identification(self, page) -> bool:
        """No portal do eSAJ, abre a tela de CPF e senha pelo botão "Identificar-se"."""
        button = self._first_visible(page, IDENTIFY_BUTTONS)
        if not button:
            return False
        button.click()
        try:
            page.wait_for_selector(", ".join(PASSWORD_SELECTORS), state="visible", timeout=30000)
        except PlaywrightError:
            return False
        self._settle(page)
        return True

    def _await_access(self, page) -> None:
        deadline = time.monotonic() + LOGIN_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            if self.stop.is_set():
                raise EsajCancelled()
            time.sleep(1)
            state = self._state(page)
            if state.get("logged"):
                return
            if state.get("token"):
                self._diagnose(page, "pedido-de-token")
                self._token_step(page)
                return
            if state.get("password") and state.get("error"):
                self._diagnose(page, "login-recusado")
                raise ValueError(f"O eSAJ recusou o login: {state['error']}")
        self._diagnose(page, "login-sem-confirmacao")
        raise TimeoutError("O eSAJ não confirmou o login. Confira CPF e senha e tente de novo.")

    def _token_step(self, page) -> None:
        message = ("O eSAJ pediu o código de validação (token) enviado ao seu e-mail cadastrado no portal. "
                   "Informe-o no campo abaixo.")
        while True:
            self._set("token", message)
            deadline = time.monotonic() + TOKEN_TIMEOUT_SECONDS
            token = ""
            while not token:
                if self.stop.is_set() or time.monotonic() > deadline:
                    raise EsajCancelled() if self.stop.is_set() else TimeoutError(
                        "O token não foi informado em 10 minutos. Entre novamente.")
                try:
                    command, value = self.commands.get(timeout=1)
                except queue.Empty:
                    continue
                if command == "disconnect":
                    raise EsajCancelled()
                if command == "token":
                    token = value
            field = self._first_visible(page, TOKEN_SELECTORS)
            if not field:
                self._diagnose(page, "campo-do-token")
                raise ValueError("O campo do token não foi encontrado na tela do eSAJ.")
            field.fill(token)
            token = ""
            self._submit(page, TOKEN_BUTTONS, field)
            error = ""
            for _ in range(LOGIN_TIMEOUT_SECONDS):
                time.sleep(1)
                state = self._state(page)
                if state.get("logged"):
                    return
                if state.get("password"):
                    self._diagnose(page, "token-voltou-ao-login")
                    raise ValueError("Depois do token, o eSAJ voltou para a tela de login. Entre novamente.")
                if state.get("token") and state.get("error"):
                    error = state["error"]
                    break
            self._diagnose(page, "token-nao-aceito")
            message = (f"O eSAJ não aceitou o token: {error}" if error else
                       "O eSAJ não confirmou o token. Confira o código e envie de novo.")

    def _diagnose(self, page, stage: str) -> None:
        """Guarda neste computador a tela do eSAJ (campos apagados) para ajustar a automação."""
        try:
            folder = self.diagnostics_dir
            folder.mkdir(parents=True, exist_ok=True)
            shape = page.evaluate(PAGE_SHAPE_SCRIPT)
            page.screenshot(path=str(folder / f"{stage}.png"), full_page=True)
            (folder / f"{stage}.json").write_text(json.dumps(
                {"etapa": stage, "em": time.strftime("%Y-%m-%d %H:%M:%S"), **shape},
                ensure_ascii=False, indent=2), encoding="utf-8")
            with self.lock:
                self.diagnostic = stage
        except (PlaywrightError, OSError, ValueError):
            pass

    def _diagnose_document(self, page) -> None:
        """Folha não encontrada: guarda neste computador a estrutura do visualizador (sem dados)."""
        try:
            shape = page.evaluate(DOCUMENT_SHAPE_SCRIPT) or {}
            self.diagnostics_dir.mkdir(parents=True, exist_ok=True)
            (self.diagnostics_dir / "documento-nao-encontrado.json").write_text(json.dumps(
                {"etapa": "documento-nao-encontrado", "em": time.strftime("%Y-%m-%d %H:%M:%S"), **shape},
                ensure_ascii=False, indent=2), encoding="utf-8")
        except (PlaywrightError, OSError, ValueError):
            pass

    def _consult(self, page, store: EsajStore, numbers: list[str]) -> None:
        for index, number in enumerate(numbers):
            if self.stop.is_set():
                return
            if self.cancel_requested.is_set():
                self._set("ready", f"Consulta interrompida: {index} de {len(numbers)} processos lidos.",
                          current="")
                return
            self._set("reading", f"Consultando {number} ({index + 1} de {len(numbers)})…",
                      current=number, done=index)
            try:
                data = self._read_process(page, number)
            except PlaywrightError:
                if page.is_closed():
                    raise
                data = None
            if data and data.get("loginNecessario"):
                raise ValueError("A sessão do eSAJ expirou. Entre novamente e use “Consultar pendentes” "
                                 "para continuar de onde parou.")
            result = (result_from_page(data) if data else
                      {"estado": "erro", "erro": "O eSAJ não respondeu a tempo para este processo."})
            if result.get("pedido_destruicao") or result.get("restituicao"):
                result["documentos"] = (
                    self._save_documents(page, number, result.get("movimentos_destruicao") or [])
                    + self._save_documents(page, number, result.get("movimentos_restituicao") or [],
                                           prefix="r", kind="restituicao"))
            store.save_result(number, result)
            time.sleep(PAUSE_BETWEEN_PROCESSES)
        self._set("ready", f"Consulta concluída: {len(numbers)} processos lidos.", done=len(numbers),
                  current="")

    def _read_process(self, page, number: str) -> dict:
        data: dict = {}
        for url in search_urls(number):
            data = self._load(page, url)
            if data.get("lista") and not page_has_data(data):
                href = choose_link(data["lista"], number)
                if esaj_url(href):
                    data = self._load(page, href)
            if page_has_data(data) or data.get("loginNecessario") or data.get("segredo"):
                return data
        return data

    def _settle(self, page) -> None:
        try:
            page.wait_for_load_state("networkidle", timeout=15000)
        except PlaywrightError:
            pass

    def _load(self, page, url: str) -> dict:
        page.goto(url, wait_until="domcontentloaded", timeout=60000)
        self._settle(page)
        return page.evaluate(EXTRACT_SCRIPT)

    def _save_documents(self, page, number: str, hits: list[dict], prefix: str = "",
                        kind: str = "destruicao") -> list[dict]:
        """Baixa a folha vinculada a cada movimentação de incineração ou destruição (ou, com
        ``kind="restituicao"``, de termo de restituição ou devolução de material)."""
        saved = []
        for index, hit in enumerate(hits[:MAX_DOCUMENTS_PER_PROCESS], start=1):
            document = self._save_one(page, number, hit, f"{prefix}{index}", kind)
            if document:
                saved.append(document)
        return saved

    def _save_one(self, page, number: str, move: dict, document_id: str, kind: str) -> dict | None:
        link = move.get("link", "")
        if not esaj_url(link):
            return None
        target = self.documents_dir / "".join(char for char in number if char.isdigit()) / f"{document_id}.pdf"
        try:
            origin = self._fetch_document(page, link, target)
        except (PlaywrightError, OSError):
            origin = ""
        if not origin:
            return None
        return {"id": document_id, "tipo": kind, "data": move.get("data", ""),
                "descricao": move.get("descricao", "")[:300], "origem": origin,
                "tamanho": target.stat().st_size}

    def fetch_movement(self, owner: str, store: EsajStore, number: str, key: str) -> dict:
        """Baixa, a pedido do usuário, a folha de qualquer movimentação do processo e a guarda."""
        self._check_owner(owner)
        item = store.detail(number)
        if not item:
            raise LookupError("Processo fora da lista.")
        move = next((move for move in item.get("movimentos") or [] if movement_key(move) == key), None)
        if not move:
            raise LookupError("Movimentação não encontrada. Atualize a leitura do processo.")
        known = next((doc for doc in item.get("documentos") or []
                      if doc.get("id") == key or (doc.get("data") == move.get("data")
                                                  and doc.get("descricao") == move.get("descricao", "")[:300])), None)
        if known and store.document_path(number, known["id"]):
            return known
        if not esaj_url(move.get("link", "")):
            raise ValueError("Esta movimentação não tem documento vinculado no eSAJ.")
        with self.lock:
            if not (self.worker and self.worker.is_alive()) or self.phase != "ready":
                raise ValueError("Entre no eSAJ (e aguarde terminar a leitura em andamento) para baixar a folha.")
        done = threading.Event()
        answer: dict = {}
        self.commands.put(("document", (number, move, key, done, answer)))
        if not done.wait(DOCUMENT_TIMEOUT_SECONDS):
            raise TimeoutError("O eSAJ não entregou a folha a tempo. Tente de novo.")
        if answer.get("error"):
            raise ValueError(answer["error"])
        document = answer.get("document")
        if not document:
            raise ValueError("O eSAJ não entregou o documento desta movimentação (pode ser sigiloso).")
        store.add_document(number, document)
        return document

    def _serve_document(self, page, value: tuple) -> None:
        number, move, key, done, answer = value
        try:
            answer["document"] = self._save_one(page, number, move, key, "avulso")
        except PlaywrightError as error:
            answer["error"] = f"Falha ao abrir a folha no eSAJ: {error}"[:300]
        finally:
            done.set()

    def _fetch_document(self, page, link: str, target: Path) -> str:
        target.parent.mkdir(parents=True, exist_ok=True)
        if self._save_pdf(page, link, target):
            return "pdf"
        if isinstance(page, BridgePage):  # Chrome do usuário: abre o visualizador na aba do eSAJ
            page.goto(link)
            tried: set[str] = set()
            for attempt in range(2):  # o visualizador pode montar o iframe do PDF depois de carregar
                if attempt:
                    time.sleep(2)
                for source in (page.evaluate(PDF_SOURCE_SCRIPT) or [])[:6]:
                    if source in tried or not esaj_url(source):
                        continue
                    tried.add(source)
                    if self._save_pdf(page, source, target):
                        return "pdf"
            self._diagnose_document(page)
            return ""
        viewer = page.context.new_page()
        try:
            viewer.goto(link, wait_until="domcontentloaded", timeout=60000)
            self._settle(viewer)
            for source in viewer.evaluate(PDF_SOURCE_SCRIPT)[:5]:
                if esaj_url(source) and self._save_pdf(page, source, target):
                    return "pdf"
            # Sem PDF direto: guarda a página do documento como PDF (captura).
            viewer.pdf(path=str(target), format="A4", print_background=True)
            return "captura"
        finally:
            viewer.close()

    @staticmethod
    def _save_pdf(page, url: str, target: Path) -> bool:
        if isinstance(page, BridgePage):
            body = page.download(url)
        else:
            response = page.context.request.get(url, timeout=60000)
            if not response.ok:
                return False
            body = response.body()
        if not body.startswith(b"%PDF") or len(body) > MAX_DOCUMENT_BYTES:
            return False
        target.write_bytes(body)
        return True


# Leituras que a extensão conhece pelo nome (o Chrome não executa código enviado como texto).
BRIDGE_SCRIPTS = {EXTRACT_SCRIPT: "extract", LOGIN_STATE_SCRIPT: "state", PDF_SOURCE_SCRIPT: "pdf",
                  DOCUMENT_SHAPE_SCRIPT: "document"}


class BridgePage:
    """Página do eSAJ aberta pela extensão GTB eSAJ no Chrome do usuário, com a mesma interface usada
    na leitura dos processos (goto, evaluate, url, is_closed)."""

    def __init__(self, bridge: EsajBridge, stop: threading.Event):
        self.bridge = bridge
        self.stop = stop
        self.url = ""

    def _call(self, op: str, timeout: float = 90, **args) -> dict:
        try:
            return self.bridge.call(op, timeout=timeout, stop=self.stop, **args)
        except BridgeUnavailable as error:
            raise PlaywrightError(str(error)) from error

    def goto(self, url: str, active: bool = False, **_options) -> None:
        self.url = self._call("goto", url=url, active=active).get("url", "")

    def wait_for_load_state(self, *_args, **_options) -> None:
        return None  # a extensão só responde depois de a aba terminar de carregar

    def evaluate(self, script: str):
        result = self._call("eval", name=BRIDGE_SCRIPTS[script])
        self.url = result.get("url", self.url)
        return result.get("value")

    def is_closed(self) -> bool:
        return not self.bridge.connected()

    def download(self, url: str) -> bytes:
        result = self._call("fetch", timeout=150, url=url)
        if result.get("tooBig") or not 200 <= int(result.get("status") or 0) < 300:
            return b""
        return base64.b64decode(result.get("body") or "")
