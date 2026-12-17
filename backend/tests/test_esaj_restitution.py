"""Termos de restituição, folhas sob demanda e IA local no eSAJ, com dados sintéticos (sem TJAL nem Ollama)."""

import queue
import threading

from fastapi.testclient import TestClient

from gtb.api import main
from gtb.esaj import ask
from gtb.esaj.automation import EsajManager
from gtb.esaj.cases import (
    EsajStore,
    classify_restitution,
    is_restitution,
    keep_extra_documents,
    movement_key,
    result_from_page,
)
from gtb.esaj.tracking import TrackingStore, missing_document
from gtb.security.local_auth import ACTIVITY_ACTIONS


def cnj(sequence: int, year: int = 2024) -> str:
    """Número sintético do TJAL com dígito verificador correto."""
    base = f"{sequence:07d}{year}8020001"
    return f"{sequence:07d}-{98 - int(base + '00') % 97:02d}.{year}.8.02.0001"


A = cnj(1)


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

LINK = "https://www2.tjal.jus.br/cpopg/abrirDocumentoVinculadoMovimentacao.do?x=1"
MOVES = [
    {"data": "05/05/2024", "descricao": "Juntada de Termo de Restituição de objeto apreendido", "link": LINK},
    {"data": "04/04/2024", "descricao": "Devolução de Mandado cumprido", "link": ""},
    {"data": "03/03/2024", "descricao": "Decisão determinando a incineração da droga", "link": LINK + "2"},
    {"data": "02/02/2024", "descricao": "Certidão de juntada de laudo", "link": LINK + "3"},
    {"data": "01/01/2024", "descricao": "Distribuído por sorteio", "link": ""},
]


def page(**extra):
    return {"situacao": "Em andamento", "classe": "Termo Circunstanciado", "movimentos": MOVES, **extra}


def test_identifies_restitution_terms_without_false_hits():
    assert is_restitution("Termo de devolução de objetos")
    assert is_restitution("Expedição de termo de entrega de bens apreendidos")
    assert is_restitution("Deferido o pedido de restituição de coisa apreendida")
    assert is_restitution("Devolução do material apreendido ao proprietário")
    assert not is_restitution("Devolução de Mandado")
    assert not is_restitution("Devolução dos autos ao cartório")
    assert not is_restitution("Restituição de prazo")
    found = classify_restitution(MOVES)
    assert found["restituicao"] is True and [move["data"] for move in found["movimentos_restituicao"]] == ["05/05/2024"]


def test_result_keeps_esaj_links_and_filters_restitution(tmp_path):
    result = result_from_page(page(url="https://www2.tjal.jus.br/cpopg/show.do?processo.codigo=X",
                                   pasta="https://evil.example/pasta"))
    assert result["restituicao"] and result["pedido_destruicao"]
    assert result["url"].startswith("https://www2.tjal.jus.br/") and result["pasta_digital"] == ""
    store = EsajStore(tmp_path)
    store.import_list("l.csv", [A], "operador")
    store.save_result(A, result)
    assert store.query("restituicao")["com_restituicao"] == 1
    assert len(store.query("restituicao")["items"]) == 1


def test_new_reading_keeps_documents_opened_on_demand(tmp_path):
    extra = {"id": movement_key(MOVES[3]), "tipo": "avulso", "data": "02/02/2024", "descricao": "laudo"}
    assert keep_extra_documents([extra, {"id": "1"}], [{"id": "1", "tipo": "destruicao"}])[-1] == extra
    for store in (EsajStore(tmp_path), TrackingStore(tmp_path)):
        if isinstance(store, TrackingStore):
            store.sync({A: [{"fonte": "tco_cad", "ocorrencia": "1", "data": "", "descricao": "", "cidade": "",
                             "materiais": [], "situacao_material": ""}]})
        else:
            store.import_list("l.csv", [A], "operador")
        store.save_result(A, result_from_page(page()))
        store.add_document(A, extra)
        store.save_result(A, {**result_from_page(page()), "documentos": [{"id": "1", "tipo": "destruicao"}]})
        assert [doc["id"] for doc in store.detail(A)["documentos"]] == ["1", extra["id"]]


def test_tracking_retries_missing_restitution_document():
    item = {**result_from_page(page()), "documentos": [{"id": "1", "tipo": "destruicao"}]}
    assert missing_document(item)  # falta a folha do termo de restituição
    item["documentos"].append({"id": "r1", "tipo": "restituicao"})
    assert not missing_document(item)
    item["documentos"] = [{"id": "x", "tipo": "avulso"}, {"id": "1"}, {"id": "r1", "tipo": "restituicao"}]
    assert not missing_document(item)


def test_fetch_movement_downloads_any_sheet_through_the_session(tmp_path):
    store = EsajStore(tmp_path)
    store.import_list("l.csv", [A], "operador")
    store.save_result(A, result_from_page(page()))
    manager = EsajManager(store, tmp_path)
    key = movement_key(MOVES[3])
    try:
        manager.fetch_movement("op", store, A, key)
        raise AssertionError("deveria exigir sessão aberta")
    except ValueError as error:
        assert "Entre no eSAJ" in str(error)

    def fake_fetch(_page, link, target):
        assert link == LINK + "3"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"%PDF-1.4 sintetico")
        return "pdf"

    manager._fetch_document = fake_fetch
    stop = threading.Event()

    def worker():
        while not stop.is_set():
            try:
                command, value = manager.commands.get(timeout=0.1)
            except queue.Empty:
                continue
            if command == "document":
                manager._serve_document(object(), value)

    manager.worker = threading.Thread(target=worker, daemon=True)
    manager.worker.start()
    manager.phase = "ready"
    try:
        document = manager.fetch_movement("op", store, A, key)
        assert document["tipo"] == "avulso" and document["id"] == key
        assert store.document_path(A, key).read_bytes().startswith(b"%PDF")
        assert manager.fetch_movement("op", store, A, key)["id"] == key  # já guardada: não baixa de novo
        try:
            manager.fetch_movement("op", store, A, movement_key(MOVES[4]))
            raise AssertionError("movimentação sem documento")
        except ValueError as error:
            assert "não tem documento" in str(error)
    finally:
        stop.set()


class FakeOllama:
    def __init__(self, reply):
        self.reply = reply
        self.sent = ""

    def chat_json(self, _model, _system, user, _schema):
        self.sent = user
        return self.reply


def test_ai_answer_only_cites_movements_it_received():
    item = {"numero": A, **result_from_page(page())}
    client = FakeOllama({"resposta": "Há termo de restituição juntado em 05/05/2024.", "movimentacoes": [1, 1, 99]})
    answer = ask.ask_process(client, "modelo", item, "já houve devolução do celular?")
    assert [move["numero"] for move in answer["citadas"]] == [1]
    assert answer["citadas"][0]["chave"] == movement_key(MOVES[0])
    assert "[1] 05/05/2024" in client.sent and answer["total"] == len(MOVES)


def test_ai_search_terms_are_searched_by_gtb():
    client = FakeOllama({"termos": ["Restituição", "termo de entrega", "de", "restituicao"]})
    terms = ask.search_terms(client, "modelo", "quais processos devolveram o material?")
    assert terms == ["restituicao", "termo de entrega"]
    found = ask.search_items([{"numero": A, **result_from_page(page())}, {"numero": "x", "movimentos": []}], terms)
    assert len(found) == 1 and found[0]["restituicao"] and found[0]["movimentos"][0]["termos"] == ["restituicao"]


def test_api_detail_has_movement_keys_and_ai_route(monkeypatch, tmp_path):
    client, accounts = esaj_client(monkeypatch, tmp_path, "analyst")
    main.esaj_stores["principal"].import_list("l.csv", [A], "operador")
    main.esaj_stores["principal"].save_result(A, result_from_page(page()))
    detail = client.get(f"/esaj/processes/{A}").json()
    assert detail["movimentos"][0]["chave"] == movement_key(MOVES[0])
    assert client.post(f"/esaj/processes/{A}/movements/document", json={"key": "x"}).status_code == 422
    assert client.post(f"/esaj/processes/{A}/movements/document",
                       json={"key": movement_key(MOVES[0])}).status_code == 409  # sem sessão do eSAJ
    fake = FakeOllama({"resposta": "Termo de restituição encontrado.", "movimentacoes": [1]})
    monkeypatch.setattr(main, "assistant_model", lambda: "modelo")
    monkeypatch.setattr(main, "ollama_client", lambda: fake)
    reply = client.post(f"/esaj/processes/{A}/ask", json={"question": "tem termo de restituição?"})
    assert reply.status_code == 200 and reply.json()["citadas"][0]["numero"] == 1
    fake.reply = {"termos": ["restituicao"]}
    search = client.post("/esaj/ai-search", json={"question": "devolução de material"}).json()
    assert search["items"][0]["numero"] == A
    actions = {entry[1] for entry in accounts.logged}
    assert "esaj_ia" in actions and actions <= set(ACTIVITY_ACTIONS)  # o registro real recusa ações desconhecidas
    assert "esaj_folha" in ACTIVITY_ACTIONS
