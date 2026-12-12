"""Módulo eSAJ com números de processo e páginas sintéticos (nenhum acesso ao TJAL)."""

import io
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.api import main
from gtb.esaj.automation import EXTRACT_SCRIPT, EsajManager, choose_link, search_urls
from gtb.esaj.cases import (
    EsajStore,
    classify,
    cnj_valid,
    extract_numbers,
    read_list,
    read_table,
    result_from_page,
)


def cnj(sequence: int, year: int = 2024, court: str = "8.02", origin: str = "0001") -> str:
    """Número sintético com dígito verificador correto."""
    justice, tribunal = court.split(".")
    base = f"{sequence:07d}{year}{justice}{tribunal}{origin}"
    digit = 98 - int(base + "00") % 97
    return f"{sequence:07d}-{digit:02d}.{year}.{justice}.{tribunal}.{origin}"


A, B, C = cnj(1), cnj(2, origin="0058"), cnj(3, court="8.26")


def test_extracts_valid_numbers_with_and_without_punctuation():
    raw = B.replace("-", "").replace(".", "")
    text = f"Processo {A}; repetido {A}; sem pontos {raw}; inválido 0000001-00.2024.8.02.0001"
    assert extract_numbers(text) == [A, B]
    assert cnj_valid(A) and not cnj_valid("0000001-00.2024.8.02.0001")


def test_reads_numbers_from_any_cell_of_xlsx_and_csv():
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Item", "Observação", "Processo"])
    sheet.append([1, "apreensão de droga", A])
    sheet.append([2, f"ver {B}", None])
    buffer = io.BytesIO()
    workbook.save(buffer)
    assert read_list("lista.xlsx", buffer.getvalue()) == [A, B]
    assert read_list("lista.csv", f"numero;obs\n{C};x\n{A};y\n".encode("cp1252")) == [C, A]
    with pytest.raises(ValueError):
        read_list("lista.csv", b"numero\nsem processo\n")
    with pytest.raises(ValueError):
        read_list("lista.pdf", b"%PDF")


def test_classifies_incineration_and_destruction_without_accents_or_false_hits():
    result = classify([
        {"data": "10/05/2024", "descricao": "Despacho - Autorizo a INCINERAÇÃO da droga apreendida"},
        {"data": "11/05/2024", "descricao": "Ofício para destruição da arma de fogo e munições"},
        {"data": "12/05/2024", "descricao": "Juntada de laudo de construção civil"},
    ])
    assert result["pedido_destruicao"] is True
    assert result["tipos"] == ["destruicao", "incineracao"]
    assert result["materiais"] == ["armas", "drogas"]
    assert [hit["data"] for hit in result["movimentos_destruicao"]] == ["10/05/2024", "11/05/2024"]
    assert classify([{"data": "1", "descricao": "Audiência designada"}])["pedido_destruicao"] is False


def test_store_keeps_previous_results_and_filters(tmp_path):
    store = EsajStore(tmp_path)
    summary = store.import_list("lista.xlsx", [A, B, C], "operador")
    assert summary["total"] == 3 and summary["pendentes"] == 2  # C é de outro tribunal
    assert store.numbers(only_pending=True) == [A, B]
    store.save_result(A, result_from_page({"situacao": "Em andamento", "classe": "Ação Penal",
                                           "movimentos": [{"data": "01/02/2024",
                                                           "descricao": "Pedido de incineração da droga"}]}))
    store.save_result(B, result_from_page({"situacao": "Arquivado", "movimentos": [
        {"data": "02/02/2024", "descricao": "Arquivamento definitivo"}]}))
    assert [item["numero"] for item in store.query("com_pedido")["items"]] == [A]
    assert [item["numero"] for item in store.query("incineracao")["items"]] == [A]
    assert [item["numero"] for item in store.query("sem_pedido")["items"]] == [B]
    assert [item["numero"] for item in store.query("pendentes")["items"]] == [C]
    assert [item["numero"] for item in store.query(situacao="Arquivado")["items"]] == [B]
    found = store.query(term="arquivamento")
    assert [item["numero"] for item in found["items"]] == [B]
    assert found["items"][0]["movimentos_termo"][0]["data"] == "02/02/2024"
    assert "movimentos" not in found["items"][0]
    assert store.query()["situacoes"] == ["Arquivado", "Em andamento"]
    again = store.import_list("nova.csv", [B, cnj(9)], "operador")
    assert again["consultados"] == 1 and store.detail(B)["situacao"] == "Arquivado"
    with pytest.raises(ValueError):
        store.query("inexistente")


def test_page_results_cover_missing_restricted_and_expired_session():
    assert result_from_page({"naoEncontrado": True})["estado"] == "nao_encontrado"
    assert result_from_page({"segredo": True})["estado"] == "restrito"
    assert result_from_page({"loginNecessario": True})["estado"] == "erro"
    assert result_from_page({})["estado"] == "erro"
    result = result_from_page({"classe": "Inquérito", "movimentos": []})
    assert result["estado"] == "consultado" and result["situacao"] == "Sem situação informada"


def test_search_urls_and_link_choice():
    first, second = search_urls(A)
    assert first.startswith("https://www2.tjal.jus.br/cpopg/search.do?")
    assert "foroNumeroUnificado=0001" in first and "numeroDigitoAnoUnificado=" + A[:15] in first
    assert second.startswith("https://www2.tjal.jus.br/cposg5/search.do?")
    links = [{"numero": B, "href": "https://www2.tjal.jus.br/b"},
             {"numero": A, "href": "https://www2.tjal.jus.br/a"}]
    assert choose_link(links, A) == "https://www2.tjal.jus.br/a"


def test_extract_script_reads_synthetic_process_page():
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar a leitura da página")
        try:
            page = browser.new_page()
            page.set_content(f"""
              <span id="numeroProcesso">{A}</span><span id="labelSituacaoProcesso">Em andamento</span>
              <span id="classeProcesso">Ação Penal</span><span id="varaProcesso">1ª Vara</span>
              <table id="tabelaUltimasMovimentacoes"><tr><td class="dataMovimentacao">03/03/2024</td>
                <td></td><td class="descricaoMovimentacao">Última</td></tr></table>
              <table id="tabelaTodasMovimentacoes" style="display:none">
                <tr><td class="dataMovimentacao">03/03/2024</td><td></td>
                  <td class="descricaoMovimentacao">Decisão <span>incineração da droga</span></td></tr>
                <tr><td class="dataMovimentacao">01/03/2024</td><td></td>
                  <td class="descricaoMovimentacao">Distribuído</td></tr></table>""")
            data = page.evaluate(EXTRACT_SCRIPT)
        finally:
            browser.close()
    assert data["numero"] == A and data["situacao"] == "Em andamento" and data["vara"] == "1ª Vara"
    assert [move["data"] for move in data["movimentos"]] == ["03/03/2024", "01/03/2024"]
    assert result_from_page(data)["pedido_destruicao"] is True


class Accounts:
    def __init__(self, role: str):
        self.role = role
        self.logged: list[tuple] = []

    def has_users(self) -> bool:
        return True

    def user_for_token(self, _token: str) -> dict:
        return {"username": "externo", "role": self.role}

    def log_activity(self, *args) -> None:
        self.logged.append(args)


def esaj_client(monkeypatch, tmp_path, role: str) -> tuple[TestClient, Accounts]:
    accounts = Accounts(role)
    monkeypatch.setattr(main, "auth_manager", accounts)
    store = EsajStore(tmp_path)
    monkeypatch.setattr(main, "esaj_store", store)
    monkeypatch.setattr(main, "esaj_stores", {"principal": store, "tco": EsajStore(tmp_path, "tco")})
    monkeypatch.setattr(main, "esaj", EsajManager(store, tmp_path))
    return TestClient(main.app, headers={"Authorization": "Bearer sintetico"}), accounts


def test_esaj_only_account_sees_only_its_module(monkeypatch, tmp_path):
    client, accounts = esaj_client(monkeypatch, tmp_path, "esaj")
    assert client.get("/summary").status_code == 403
    assert client.get("/cad/status").status_code == 403
    assert client.get("/auth/users").status_code == 403
    assert client.get("/auth/me").json()["role"] == "esaj"
    response = client.post("/esaj/list", content=f"processo\n{A}\n{B}\n".encode(),
                           headers={"X-Filename": "lista.csv"})
    assert response.status_code == 200 and response.json()["total"] == 2
    assert accounts.logged[0][1] == "esaj_lista"
    assert client.get("/esaj/processes").json()["pendentes"] == 2
    assert client.get(f"/esaj/processes/{A}").json()["estado"] == "pendente"
    assert client.get("/esaj/processes/0000000-00.0000.0.00.0000").status_code == 404
    consult = client.post("/esaj/consult", json={"only_pending": True})
    assert consult.status_code == 409 and "Entre no eSAJ" in consult.json()["detail"]
    bad = client.post("/esaj/list", content=b"nada", headers={"X-Filename": "lista.csv"})
    assert bad.status_code == 422


def test_viewer_reads_but_cannot_operate_esaj(monkeypatch, tmp_path):
    client, _ = esaj_client(monkeypatch, tmp_path, "viewer")
    assert client.get("/esaj/processes").status_code == 200
    assert client.post("/esaj/session", json={"cpf": "00000000000", "password": "x"}).status_code == 403
    assert client.post("/esaj/session/certificate").status_code == 403
    assert client.post("/esaj/list", content=A.encode(), headers={"X-Filename": "l.csv"}).status_code == 403


def remote_client(monkeypatch, tmp_path, role: str) -> TestClient:
    esaj_client(monkeypatch, tmp_path, role)
    return TestClient(main.app, client=("192.168.0.50", 50000),
                      headers={"Authorization": "Bearer sintetico"})


def test_remote_esaj_account_only_reads_the_module(monkeypatch, tmp_path):
    client = remote_client(monkeypatch, tmp_path, "esaj")
    main.esaj_store.import_list("lista.csv", [A], "operador")
    assert client.get("/esaj/processes").status_code == 200
    assert client.get(f"/esaj/processes/{A}").status_code == 200
    assert client.get("/esaj/status").status_code == 200
    assert client.get("/auth/me").status_code == 200
    assert client.post("/esaj/session", json={"cpf": "00000000000", "password": "x"}).status_code == 403
    assert client.post("/esaj/session/certificate").status_code == 403
    assert client.post("/esaj/consult", json={"only_pending": True}).status_code == 403
    assert client.post("/esaj/list", content=A.encode(), headers={"X-Filename": "l.csv"}).status_code == 403
    assert client.post("/auth/setup", json={"username": "x", "password": "y"}).status_code == 403
    assert client.get("/health").status_code == 200


def test_remote_access_refuses_other_profiles(monkeypatch, tmp_path):
    client = remote_client(monkeypatch, tmp_path, "admin")
    assert client.get("/esaj/processes").status_code == 403
    assert client.get("/summary").status_code == 403

    class Login:
        def __init__(self):
            self.revoked: list[str] = []

        def authenticate(self, _username, _password):
            return {"token": "t", "username": "chefe", "role": "admin"}

        def revoke(self, token):
            self.revoked.append(token)

    login = Login()
    monkeypatch.setattr(main, "auth_manager", login)
    response = client.post("/auth/login", json={"username": "chefe", "password": "Senha!123"})
    assert response.status_code == 403 and login.revoked == ["t"]


def test_lan_settings_and_remote_detection(tmp_path):
    from gtb.ops.lan import is_remote, lan_enabled, remote_path_allowed, save_lan_enabled

    assert lan_enabled(tmp_path) is False
    save_lan_enabled(tmp_path, True)
    assert lan_enabled(tmp_path) is True
    assert not is_remote("127.0.0.1") and not is_remote("::1") and not is_remote("testclient")
    assert is_remote("192.168.0.50")
    assert remote_path_allowed("GET", "/esaj/processes") and not remote_path_allowed("POST", "/esaj/list")
    assert not remote_path_allowed("GET", "/summary")


def test_admin_switches_lan_access(monkeypatch, tmp_path):
    client, accounts = esaj_client(monkeypatch, tmp_path, "admin")
    monkeypatch.setattr(main, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "LAN_ACTIVE", False)
    status = client.post("/system/lan", json={"enabled": True}).json()
    assert status["enabled"] is True and status["restart_needed"] is True
    assert accounts.logged[-1][1] == "lan_access"
    assert client.get("/system/lan").json()["enabled"] is True


def test_table_keeps_original_structure_for_export(tmp_path):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Ordem", "Processo", "Material"])
    sheet.append([1, A, "Maconha"])
    sheet.append([2, "sem número", "Arma"])
    sheet.append([3, B, None])
    buffer = io.BytesIO()
    workbook.save(buffer)
    table = read_table("lista.xlsx", buffer.getvalue())
    assert table["numbers"] == [A, B]
    assert table["columns"] == ["Ordem", "Processo", "Material"]
    assert table["rows"][0] == {"valores": {"Ordem": "1", "Processo": A, "Material": "Maconha"}, "numero": A}
    assert table["rows"][1]["numero"] == ""
    store = EsajStore(tmp_path, "tco")
    store.import_list("lista.xlsx", table["numbers"], "operador", table)
    exported = store.export()
    assert exported["colunas"] == ["Ordem", "Processo", "Material"] and len(exported["linhas"]) == 3
    assert exported["processos"][A]["estado"] == "pendente" and "movimentos" not in exported["processos"][A]
    assert (tmp_path / "esaj" / "tco.json").exists() and not (tmp_path / "esaj" / "processos.json").exists()
    headerless = read_table("l.csv", f"{A};x\n{B};y\n".encode())
    assert headerless["columns"] == ["Coluna 1", "Coluna 2"] and len(headerless["rows"]) == 2


def test_document_path_only_serves_registered_files(tmp_path):
    store = EsajStore(tmp_path)
    store.import_list("l.csv", [A], "operador")
    folder = tmp_path / "esaj" / "documentos" / "".join(c for c in A if c.isdigit())
    folder.mkdir(parents=True)
    (folder / "1.pdf").write_bytes(b"%PDF-1.4 sintetico")
    assert store.document_path(A, "1") is None  # ainda não registrado no processo
    store.save_result(A, {**result_from_page({"situacao": "Em andamento", "movimentos": [
        {"data": "1", "descricao": "Incineração", "link": "https://www2.tjal.jus.br/doc"}]}),
        "documentos": [{"id": "1", "data": "1", "descricao": "Incineração", "origem": "pdf", "tamanho": 18}]})
    assert store.document_path(A, "1") == folder / "1.pdf"
    assert store.document_path(A, "../1") is None
    assert store.detail(A)["movimentos_destruicao"][0]["link"] == "https://www2.tjal.jus.br/doc"


def test_api_lists_documents_and_login_validation(monkeypatch, tmp_path):
    client, _ = esaj_client(monkeypatch, tmp_path, "analyst")
    response = client.post("/esaj/list?list=tco", content=f"Processo\n{A}\n".encode(),
                           headers={"X-Filename": "tco.csv"})
    assert response.status_code == 200
    assert client.get("/esaj/processes?list=tco").json()["total"] == 1
    assert client.get("/esaj/processes").json()["total"] == 0
    assert client.get("/esaj/export?list=tco").json()["colunas"] == ["Processo"]
    assert client.get("/esaj/processes?list=outra").status_code == 422
    store = main.esaj_stores["tco"]
    folder = tmp_path / "esaj" / "documentos" / "".join(c for c in A if c.isdigit())
    folder.mkdir(parents=True)
    (folder / "1.pdf").write_bytes(b"%PDF-1.4 sintetico")
    store.save_result(A, {"documentos": [{"id": "1"}]})
    pdf = client.get(f"/esaj/processes/{A}/documents/1?list=tco")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert client.get(f"/esaj/processes/{A}/documents/2?list=tco").status_code == 404
    bad = client.post("/esaj/session", json={"cpf": "123", "password": "x"})
    assert bad.status_code == 409 and "CPF" in bad.json()["detail"]
    assert client.post("/esaj/session/token", json={"token": "123456"}).status_code == 409


def test_login_with_cpf_password_and_token_on_synthetic_esaj(tmp_path):
    """Tela sintética interceptada no navegador: nenhum acesso real ao TJAL."""
    login_form = """<form action="https://www2.tjal.jus.br/sajcas/login" method="post">
      <input id="usernameForm" name="username"><input id="passwordForm" type="password" name="password">
      <input id="pbEntrar" type="submit" value="Entrar"></form>"""
    token_form = """<p>Informe o código de verificação enviado</p>
      <form action="https://www2.tjal.jus.br/token" method="post"><input id="tokenInformado" name="token">
      <button type="submit">Enviar</button></form>"""
    posted: list[str] = []

    def fake_esaj(route):
        request = route.request
        if request.method == "POST":
            posted.append(request.post_data or "")
        if request.url.endswith("/sajcas/login"):
            body = token_form
        elif request.url.endswith("/token"):
            body = '<a href="https://www2.tjal.jus.br/esaj/logout">Sair</a>'
        else:
            body = login_form
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)

    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar o login")
        try:
            page = browser.new_page()
            page.route("https://www2.tjal.jus.br/**", fake_esaj)
            manager = EsajManager(EsajStore(tmp_path), tmp_path)
            manager.commands.put(("token", "654321"))
            manager._login(page, "00000000191", "Senha!sintetica")
        finally:
            browser.close()
    assert "username=000.000.001-91" in posted[0] and "password=Senha%21sintetica" in posted[0]
    assert posted[1] == "token=654321"


def test_token_accepted_when_portal_has_no_logout_link_and_saves_diagnostic(tmp_path):
    """Depois do token, portal sem link "Sair" e com busca por código: deve contar como entrada feita."""
    login_form = """<form action="https://www2.tjal.jus.br/sajcas/login" method="post">
      <input id="usernameForm" name="username"><input id="passwordForm" type="password" name="password">
      <input id="pbEntrar" type="submit" value="Entrar"></form>"""
    token_form = """<p>Validação em duas etapas: informe o código</p>
      <form action="https://www2.tjal.jus.br/sajcas/token" method="post"><input name="codigoValidacao">
      <input type="submit" value="Validar"></form>"""
    portal = """<h1>Portal de Serviços e-SAJ</h1><label>Código do serviço <input name="pesquisa"></label>"""

    def fake_esaj(route):
        url = route.request.url
        if url.endswith("/sajcas/token"):  # o eSAJ redireciona ao portal depois do token
            route.fulfill(status=302, headers={"Location": "https://www2.tjal.jus.br/esaj/portal.do"})
            return
        body = (token_form if url.endswith("/sajcas/login") else portal if url.endswith("/portal.do")
                else login_form)
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)

    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar o login")
        try:
            page = browser.new_page()
            page.route("https://www2.tjal.jus.br/**", fake_esaj)
            manager = EsajManager(EsajStore(tmp_path), tmp_path)
            manager.commands.put(("token", "12 34 56"))
            manager._login(page, "00000000191", "Senha!sintetica")
        finally:
            browser.close()
    shot = tmp_path / "esaj" / "diagnostico" / "pedido-de-token.json"
    assert shot.exists() and (tmp_path / "esaj" / "diagnostico" / "pedido-de-token.png").exists()
    content = shot.read_text(encoding="utf-8")
    assert "codigoValidacao" in content and "00000000191" not in content and "Senha" not in content
    assert manager.status()["diagnostic"] == "pedido-de-token"


def launch_browser(playwright):
    try:
        return playwright.chromium.launch(channel="chrome", headless=True)
    except PlaywrightError:
        try:
            return playwright.chromium.launch(channel="msedge", headless=True)
        except PlaywrightError:
            pytest.skip("Chrome ou Edge necessário para testar o login")


# Página de login sintética com a mesma estrutura da tela do eSAJ: o token abre numa janela
# sobre o formulário, com a senha ainda visível, e há um aviso de token inválido escondido.
CAS_PAGE = """<form action="https://www2.tjal.jus.br/sajcas/login" method="post">
  <input id="usernameForm" name="username"><input id="passwordForm" type="password" name="password">
  <input id="pbEntrar" type="submit" value="Entrar"><a href="#">Esqueci minha senha</a></form>
  <div id="modalTokenDuploFator" style="display:{modal}">
    <p>Validação de identificação. Insira o código de validação enviado para seu e-mail.</p>
    <form action="https://www2.tjal.jus.br/sajcas/token" method="post">
      <label for="tokenInformado">Código*</label><input id="tokenInformado" name="tokenInformado" maxlength="6">
      <div id="avisoTokenInvalido" class="aviso" style="display:{aviso}">Código inválido.</div>
      <button id="btnEnviarToken" type="submit">Enviar</button>
      <button id="btnReceberToken" type="button">Receber novo código</button></form></div>"""
PORTAL = """<header><span>eSAJ</span><a href="https://www2.tjal.jus.br/sajcas/login?service=x">Identificar-se</a></header>
  <h1>Consultas Processuais</h1>"""
PORTAL_LOGGED = """<header><span>eSAJ</span><span>USUÁRIO SINTÉTICO</span></header><h1>Consultas Processuais</h1>"""


def run_login(tmp_path, fake_esaj, token: str) -> EsajManager:
    with sync_playwright() as playwright:
        browser = launch_browser(playwright)
        try:
            page = browser.new_page()
            page.route("https://www2.tjal.jus.br/**", fake_esaj)
            manager = EsajManager(EsajStore(tmp_path), tmp_path)
            manager.commands.put(("token", token))
            manager._login(page, "00000000191", "Senha!sintetica")
        finally:
            browser.close()
    return manager


def test_login_opens_cas_page_and_detects_token_window_over_password(tmp_path):
    posted: list[str] = []
    attempts = {"token": 0}

    def fake_esaj(route):
        request = route.request
        url = request.url
        if request.method == "POST":
            posted.append(request.post_data or "")
        if url.endswith("/sajcas/token"):
            attempts["token"] += 1
            if attempts["token"] == 1:  # primeiro código recusado: aviso aparece na janela
                body = CAS_PAGE.format(modal="block", aviso="block")
            else:
                route.fulfill(status=302, headers={"Location": "https://www2.tjal.jus.br/esaj/portal.do"})
                return
        elif request.method == "POST":
            body = CAS_PAGE.format(modal="block", aviso="none")
        elif "/sajcas/login" in url:
            assert "j_spring_cas_security_check" in url
            body = CAS_PAGE.format(modal="none", aviso="none")
        else:
            body = PORTAL_LOGGED
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)

    with sync_playwright() as playwright:
        browser = launch_browser(playwright)
        try:
            page = browser.new_page()
            page.route("https://www2.tjal.jus.br/**", fake_esaj)
            manager = EsajManager(EsajStore(tmp_path), tmp_path)
            manager.commands.put(("token", "111111"))
            manager.commands.put(("token", "222222"))
            manager._login(page, "00000000191", "Senha!sintetica")
            assert "/sajcas/" not in page.url
        finally:
            browser.close()
    assert "username=000.000.001-91" in posted[0]
    assert posted[1:] == ["tokenInformado=111111", "tokenInformado=222222"]
    assert "Código inválido" in manager.status()["message"]


def test_portal_without_login_form_uses_identify_button(tmp_path, monkeypatch):
    from gtb.esaj import automation

    monkeypatch.setattr(automation, "LOGIN_URL", "https://www2.tjal.jus.br/esaj")
    posted: list[str] = []

    def fake_esaj(route):
        request = route.request
        if request.method == "POST":
            posted.append(request.post_data or "")
        if request.url.endswith("/sajcas/token"):
            route.fulfill(status=302, headers={"Location": "https://www2.tjal.jus.br/esaj/portal.do"})
            return
        if request.url.endswith("/portal.do"):
            body = PORTAL_LOGGED
        elif request.method == "POST":
            body = CAS_PAGE.format(modal="block", aviso="none")
        elif "/sajcas/login" in request.url:
            body = CAS_PAGE.format(modal="none", aviso="none")
        else:
            body = PORTAL
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)

    manager = run_login(tmp_path, fake_esaj, "333333")
    assert "username=000.000.001-91" in posted[0] and posted[1] == "tokenInformado=333333"
    assert manager.status()["diagnostic"] == "pedido-de-token"


def test_login_refusal_from_esaj_is_shown_without_waiting(tmp_path):
    """Aviso do eSAJ abaixo da senha (como o de bloqueio por tentativas) encerra a tentativa na hora."""
    refused = CAS_PAGE.format(modal="none", aviso="none").replace(
        '<input id="pbEntrar"', '<p id="password-error" class="campoInvalido">Usuário bloqueado por 1 horas.</p>'
        '<input id="pbEntrar"')

    def fake_esaj(route):
        body = refused if route.request.method == "POST" else CAS_PAGE.format(modal="none", aviso="none")
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body)

    started = time.monotonic()
    with pytest.raises(ValueError, match="bloqueado por 1 horas"):
        run_login(tmp_path, fake_esaj, "")
    assert time.monotonic() - started < 30
    assert (tmp_path / "esaj" / "diagnostico" / "login-recusado.png").exists()


# Aba "Certificado digital" sintética: campos de CPF e senha escondidos, como na tela do eSAJ.
CERTIFICATE_PAGE = """<div id="aba-cpf" style="display:none"><input id="usernameForm"><input id="passwordForm" type="password"></div>
  <div id="aba-certificado"><select id="certificados"><option>CERTIFICADO SINTÉTICO</option></select>
  <input type="button" id="submitCertificado" value="Entrar"></div>
  <div id="webSignerNaoInstalado" style="display:{signer}"><p>Instale o Web Signer.</p></div>
  <script>setTimeout(() => {{ {after} }}, 2500)</script>"""


def certificate_wait(tmp_path, body: str, close: bool = False):
    """Roda a espera da entrada com certificado numa página sintética (navegador invisível)."""
    messages: list[str] = []

    def fake_esaj(route):
        url = route.request.url
        page_body = PORTAL_LOGGED if url.endswith("/portal.do") else body
        route.fulfill(status=200, content_type="text/html; charset=utf-8", body=page_body)

    with sync_playwright() as playwright:
        browser = launch_browser(playwright)
        try:
            context = browser.new_context()
            page = context.new_page()
            page.route("https://www2.tjal.jus.br/**", fake_esaj)
            page.goto("https://www2.tjal.jus.br/sajcas/login?service=x")
            manager = EsajManager(EsajStore(tmp_path), tmp_path)
            original = manager._set

            def record(phase, message, **values):
                messages.append(message)
                original(phase, message, **values)

            manager._set = record
            if close:
                page.close()
            result = manager._await_certificate(context)
            return result.url, messages, manager.status()
        finally:
            browser.close()


def test_certificate_login_waits_for_user_in_visible_window(tmp_path):
    url, messages, status = certificate_wait(tmp_path, CERTIFICATE_PAGE.format(
        signer="none", after="location.href = 'https://www2.tjal.jus.br/esaj/portal.do'"))
    assert url.endswith("/esaj/portal.do")
    assert "certificado" in messages[0] and status["phase"] == "certificate"


def test_certificate_login_explains_missing_web_signer(tmp_path):
    _url, messages, _status = certificate_wait(tmp_path, CERTIFICATE_PAGE.format(
        signer="block", after="location.href = 'https://www2.tjal.jus.br/esaj/portal.do'"))
    assert any("Web Signer" in message for message in messages)


def test_certificate_login_stops_when_window_is_closed(tmp_path):
    with pytest.raises(ValueError, match="fechada"):
        certificate_wait(tmp_path, CERTIFICATE_PAGE.format(signer="none", after=""), close=True)


def test_certificate_login_requires_chrome_or_edge(tmp_path, monkeypatch):
    from gtb.esaj import automation

    monkeypatch.setattr(automation, "find_browser", lambda: None)
    with pytest.raises(ValueError, match="Chrome ou o Microsoft Edge"):
        EsajManager(EsajStore(tmp_path), tmp_path).start_certificate("operador")


def test_visible_browser_uses_own_profile_and_local_port(tmp_path, monkeypatch):
    from gtb.esaj import automation

    launched: list[list[str]] = []

    class FakeProcess:
        def __init__(self, args, **_options):
            launched.append(args)
            profile = Path(next(arg for arg in args if arg.startswith("--user-data-dir="))[16:])
            (profile / "DevToolsActivePort").write_text("51234\n/devtools/browser/x", encoding="utf-8")

        def poll(self):
            return None

    monkeypatch.setattr(automation, "find_browser", lambda: "chrome.exe")
    monkeypatch.setattr(automation.subprocess, "Popen", FakeProcess)
    manager = EsajManager(EsajStore(tmp_path), tmp_path)
    manager.certificate_profile_dir.mkdir(parents=True)
    (manager.certificate_profile_dir / "DevToolsActivePort").write_text("9\nantigo", encoding="utf-8")
    _process, port = manager._launch_visible_browser()
    assert port == 51234
    args = launched[0]
    assert f"--user-data-dir={manager.certificate_profile_dir}" in args
    assert "--remote-debugging-port=0" in args and args[-1].endswith("#aba-certificado")


def test_portal_with_identify_button_is_not_a_session(tmp_path):
    with sync_playwright() as playwright:
        browser = launch_browser(playwright)
        try:
            page = browser.new_page()
            page.set_content(PORTAL)
            assert EsajManager._state(page)["logged"] is False
            page.set_content(PORTAL_LOGGED)
            assert EsajManager._state(page)["logged"] is True
            page.set_content(CAS_PAGE.format(modal="none", aviso="none"))
            state = EsajManager._state(page)
            assert state["password"] and not state["token"] and not state["error"]
        finally:
            browser.close()


def test_token_format_accepts_spaces_and_symbols(tmp_path):
    manager = EsajManager(EsajStore(tmp_path), tmp_path)
    manager.phase = "token"
    assert manager.submit_token("", " 12 34.56 ")["phase"] == "verifying"
    assert manager.commands.get_nowait() == ("token", "1234.56")
    manager.phase = "token"
    with pytest.raises(ValueError):
        manager.submit_token("", "12")
