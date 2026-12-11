"""Módulo eSAJ com números de processo e páginas sintéticos (nenhum acesso ao TJAL)."""

import io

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
    assert client.post("/esaj/session").status_code == 403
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
    assert client.post("/esaj/session").status_code == 403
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
