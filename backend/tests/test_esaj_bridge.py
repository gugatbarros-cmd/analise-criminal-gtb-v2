"""Leitura do eSAJ pelo Chrome do usuário, com a extensão GTB eSAJ (páginas e números sintéticos)."""

import base64
import json
import os
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest
import uvicorn
from fastapi.testclient import TestClient
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.api import main
from gtb.esaj import automation, bridge
from gtb.esaj.automation import LOGIN_URL, EsajManager
from gtb.esaj.bridge import BridgeUnavailable, EsajBridge
from gtb.esaj.cases import EsajStore


def cnj(sequence: int, year: int = 2024) -> str:
    base = f"{sequence:07d}{year}8020001"
    digit = 98 - int(base + "00") % 97
    return f"{sequence:07d}-{digit:02d}.{year}.8.02.0001"


A = cnj(11)
DOCUMENT = "https://www2.tjal.jus.br/cpopg/abrirDocumentoVinculadoMovimentacao.do?processo=sintetico&id=1"
PDF = b"%PDF-1.4 documento sintetico"
LOGGED = {"password": False, "token": False, "logout": True, "onCas": False, "identify": False,
          "webSigner": False, "logged": True, "error": ""}
PROCESS = {"numero": A, "situacao": "Em andamento", "classe": "Ação Penal", "assunto": "", "foro": "",
           "vara": "1ª Vara", "lista": [], "naoEncontrado": False, "segredo": False, "loginNecessario": False,
           "movimentos": [{"data": "03/03/2024", "descricao": "Decisão: incineração da droga apreendida",
                           "link": DOCUMENT}]}


def wait_for(condition, seconds: float = 30, pause=lambda: time.sleep(0.1)) -> None:
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            raise AssertionError("tempo esgotado")
        pause()


def test_bridge_delivers_command_and_result_in_order(tmp_path):
    channel = EsajBridge(tmp_path)
    replies: list[dict] = []

    def extension():
        command = channel.next_command(wait=5)
        replies.append(command)
        channel.submit_result({"id": command["id"], "ok": True, "url": command["url"]})

    worker = threading.Thread(target=extension)
    worker.start()
    assert channel.call("goto", url="https://www2.tjal.jus.br/x", timeout=5)["url"].endswith("/x")
    worker.join(2)
    assert replies[0]["op"] == "goto" and replies[0]["gtb"] == "0.0.0"  # versão para a extensão se recarregar
    assert channel.next_command(wait=0.05) == {"op": "idle", "gtb": "0.0.0"} and channel.connected()
    assert channel.submit_result({"id": "outro", "ok": True}) is False


def test_bridge_times_out_and_reports_extension_errors(tmp_path):
    channel = EsajBridge(tmp_path)
    with pytest.raises(BridgeUnavailable, match="não respondeu"):
        channel.call("eval", name="state", timeout=0.3)

    def extension():
        command = channel.next_command(wait=5)
        channel.submit_result({"id": command["id"], "ok": False, "error": "Endereço fora do eSAJ recusado."})

    threading.Thread(target=extension).start()
    with pytest.raises(BridgeUnavailable, match="fora do eSAJ"):
        channel.call("goto", url="https://exemplo.invalid/", timeout=5)


def fake_extension(channel: EsajBridge, stop: threading.Event, log: list[dict]) -> None:
    """Extensão simulada: responde como o Chrome do usuário com o eSAJ aberto."""
    url = ""
    while not stop.is_set():
        command = channel.next_command(wait=0.1)
        if command["op"] == "idle":
            continue
        log.append(command)
        if command["op"] == "goto":
            url = command["url"]
            reply = {"url": url}
        elif command["op"] == "eval":
            value = {"state": LOGGED, "extract": PROCESS, "pdf": []}[command["name"]]
            reply = {"url": url, "value": value}
        else:
            reply = {"status": 200, "body": base64.b64encode(PDF).decode()}
        channel.submit_result({"id": command["id"], "ok": True, **reply})


def test_chrome_session_reads_processes_through_extension(tmp_path, monkeypatch):
    monkeypatch.setattr(automation, "PAUSE_BETWEEN_PROCESSES", 0)
    store = EsajStore(tmp_path)
    store.import_list("lista.csv", [A], "operador")
    manager = EsajManager(store, tmp_path)
    stop = threading.Event()
    log: list[dict] = []
    assert manager.start_chrome("operador")["phase"] in {"opening", "certificate"}
    wait_for(lambda: manager.status()["phase"] == "certificate")
    assert "extensão" in manager.status()["message"]
    extension = threading.Thread(target=fake_extension, args=(manager.bridge, stop, log), daemon=True)
    extension.start()
    try:
        wait_for(lambda: manager.status()["phase"] == "ready")
        assert manager.status()["extension"] is True
        assert log[0] == {**log[0], "op": "goto", "url": LOGIN_URL, "active": True}
        manager.consult("operador", True)
        wait_for(lambda: manager.status()["phase"] == "ready" and manager.status()["done"] == 1)
        item = store.detail(A)
        assert item["estado"] == "consultado" and item["pedido_destruicao"] is True
        assert item["documentos"][0]["origem"] == "pdf"
        assert store.document_path(A, "1").read_bytes() == PDF
        assert all(command.get("url", "https://www2.tjal.jus.br/").startswith("https://www2.tjal.jus.br/")
                   for command in log)
    finally:
        manager.disconnect("operador")
        stop.set()
        wait_for(lambda: manager.status()["phase"] == "idle")


def test_chrome_session_waits_for_extension_and_can_be_closed(tmp_path):
    manager = EsajManager(EsajStore(tmp_path), tmp_path)
    manager.start_chrome("operador")
    wait_for(lambda: manager.status()["phase"] == "certificate")
    assert manager.status()["extension"] is False
    with pytest.raises(ValueError, match="outro perfil"):
        manager.start_chrome("outro")
    manager.disconnect("operador")
    wait_for(lambda: manager.status()["phase"] == "idle")


def api(monkeypatch, tmp_path, role="admin", host="127.0.0.1"):
    class Accounts:
        def has_users(self):
            return True

        def user_for_token(self, _token):
            return {"username": "operador", "role": role}

        def log_activity(self, *_args):
            return None

    store = EsajStore(tmp_path)
    monkeypatch.setattr(main, "auth_manager", Accounts())
    monkeypatch.setattr(main, "esaj_store", store)
    monkeypatch.setattr(main, "esaj_stores", {"principal": store, "tco": EsajStore(tmp_path, "tco")})
    monkeypatch.setattr(main, "esaj", EsajManager(store, tmp_path, version="1.2.3"))
    monkeypatch.setattr(bridge, "POLL_SECONDS", 0.05)
    return TestClient(main.app, client=(host, 50000), headers={"Authorization": "Bearer sintetico"})


def test_bridge_endpoints_need_secret_and_this_computer(monkeypatch, tmp_path):
    client = api(monkeypatch, tmp_path)
    secret = main.esaj.bridge.secret
    assert client.get("/esaj/bridge/next").status_code == 403
    assert client.get("/esaj/bridge/next", headers={"X-GTB-Bridge": "errado"}).status_code == 403
    allowed = client.get("/esaj/bridge/next", headers={"X-GTB-Bridge": secret, "Origin": "chrome-extension://sintetica"})
    assert allowed.status_code == 200 and allowed.json() == {"op": "idle", "gtb": "1.2.3"}
    posted = client.post("/esaj/bridge/result", headers={"X-GTB-Bridge": secret}, json={"id": "x", "ok": True})
    assert posted.json() == {"accepted": False}
    assert client.post("/esaj/bridge/result", headers={"X-GTB-Bridge": secret}, content=b"[").status_code == 422
    remote = api(monkeypatch, tmp_path, host="192.168.0.50")
    assert remote.get("/esaj/bridge/next", headers={"X-GTB-Bridge": main.esaj.bridge.secret}).status_code == 403


def test_extension_files_are_written_for_this_computer(monkeypatch, tmp_path):
    client = api(monkeypatch, tmp_path)
    opened: list = []
    monkeypatch.setattr(main, "open_extension_setup", opened.append)
    response = client.post("/esaj/extension")
    assert response.status_code == 200
    folder = main.esaj.bridge.folder
    assert opened == [folder] and response.json()["path"] == str(folder)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["version"] == "1.2.3" and manifest["manifest_version"] == 3
    assert manifest["host_permissions"] == ["https://www2.tjal.jus.br/*", "http://127.0.0.1/*"]
    assert main.esaj.bridge.secret in (folder / "config.js").read_text(encoding="utf-8")
    scripts = (folder / "scripts.js").read_text(encoding="utf-8")
    assert '"extract"' in scripts and '"state"' in scripts and '"pdf"' in scripts and '"document"' in scripts
    background = (folder / "background.js").read_text(encoding="utf-8")
    assert "chrome.runtime.reload()" in background and "command.op === 'idle'" in background
    node = shutil.which("node")
    if node:
        for name in ("background.js", "scripts.js", "config.js"):
            subprocess.run([node, "--check", str(folder / name)], check=True, capture_output=True)
    viewer = api(monkeypatch, tmp_path, role="viewer")
    assert viewer.post("/esaj/extension").status_code == 403
    assert viewer.post("/esaj/session/chrome").status_code == 403


PORTAL = '<header>eSAJ <span>USUÁRIO SINTÉTICO</span> <a href="/esaj/logout">Sair</a></header>'
PROCESS_PAGE = f"""<span id="numeroProcesso">{A}</span><span id="labelSituacaoProcesso">Em andamento</span>
  <span id="classeProcesso">Ação Penal</span><span id="varaProcesso">1ª Vara</span>
  <table id="tabelaTodasMovimentacoes"><tr><td class="dataMovimentacao">03/03/2024</td><td></td>
    <td class="descricaoMovimentacao"><a href="{DOCUMENT}">Decisão: incineração da droga apreendida</a></td></tr></table>"""

VIEWER = ('<div id="visualizador"></div>'
          '<script>var urlDocumento = "/pastadigital/getPDF.do?cdDocumento=1&nuSeqRecurso=2";</script>')


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_real_extension_in_chromium_reads_synthetic_esaj(monkeypatch, tmp_path):
    """Extensão gerada pelo GTB carregada no Chromium de testes, com o eSAJ sintético interceptado."""
    monkeypatch.setattr(automation, "PAUSE_BETWEEN_PROCESSES", 0)
    store = EsajStore(tmp_path)
    store.import_list("lista.csv", [A], "operador")
    manager = EsajManager(store, tmp_path, version="1.2.3")
    monkeypatch.setattr(main, "esaj", manager)
    port = free_port()
    folder = manager.install_extension(url=f"http://127.0.0.1:{port}")
    server = uvicorn.Server(uvicorn.Config(main.app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    wait_for(lambda: server.started, 20)

    def fake_esaj(route):
        url = route.request.url
        if url.startswith(DOCUMENT):  # como no eSAJ: o link abre o visualizador, não o PDF
            route.fulfill(status=200, content_type="text/html; charset=utf-8", body=VIEWER)
        elif "/pastadigital/getPDF.do" in url:
            route.fulfill(status=200, content_type="application/pdf", body=PDF)
        elif "/cpopg/search.do" in url:
            route.fulfill(status=200, content_type="text/html; charset=utf-8", body=PROCESS_PAGE)
        else:
            route.fulfill(status=200, content_type="text/html; charset=utf-8", body=PORTAL)

    try:
        with sync_playwright() as playwright:
            # Sem internet: só o GTB local (127.0.0.1) e as páginas sintéticas interceptadas respondem.
            options = {"headless": True,
                       "args": [f"--disable-extensions-except={folder}", f"--load-extension={folder}",
                                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]}
            try:
                context = playwright.chromium.launch_persistent_context(
                    str(tmp_path / "perfil"), channel="chromium", **options)
            except PlaywrightError:
                # Chromium de testes de outra versão do Playwright já instalado neste computador.
                installed = sorted((Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright").glob(
                    "chromium-*/chrome-win64/chrome.exe"))
                if not installed:
                    pytest.skip("Chromium de testes do Playwright necessário")
                context = playwright.chromium.launch_persistent_context(
                    str(tmp_path / "perfil"), executable_path=str(installed[-1]), **options)
            try:
                context.route("https://www2.tjal.jus.br/**", fake_esaj)
                # O Playwright síncrono só atende às páginas interceptadas enquanto é chamado.
                pause = context.pages[0].wait_for_timeout if context.pages else context.new_page().wait_for_timeout
                manager.start_chrome("operador")
                wait_for(lambda: manager.status()["phase"] == "ready", 60, lambda: pause(200))
                manager.consult("operador", True)
                wait_for(lambda: manager.status()["done"] == 1 and manager.status()["phase"] == "ready", 90,
                         lambda: pause(200))
                item = store.detail(A)
                assert item["situacao"] == "Em andamento" and item["pedido_destruicao"] is True
                assert store.document_path(A, "1").read_bytes() == PDF
            finally:
                manager.disconnect("operador")
                context.close()
    finally:
        server.should_exit = True
        thread.join(10)
