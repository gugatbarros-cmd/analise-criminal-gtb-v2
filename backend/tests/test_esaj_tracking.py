"""Acompanhamento automático dos processos do eSAJ (números, ocorrências e páginas sintéticos)."""

import threading
from datetime import UTC, date, datetime, timedelta

from fastapi.testclient import TestClient
from test_esaj_bridge import A, fake_extension, wait_for

from gtb.api import main
from gtb.esaj import automation, tracking
from gtb.esaj.automation import EsajManager
from gtb.esaj.cases import EsajStore
from gtb.esaj.tracking import (
    TrackingStore,
    cad_origins,
    collect,
    material_tags,
    milestones,
    real_status,
    sheet_origins,
)


def cnj(sequence: int, year: int = 2025, origin: str = "0026") -> str:
    base = f"{sequence:07d}{year}802{origin}"
    digit = 98 - int(base + "00") % 97
    return f"{sequence:07d}-{digit:02d}.{year}.8.02.{origin}"


T1, T2, T3, M1 = cnj(101), cnj(102), cnj(103), cnj(201)
CAD_ROWS = [
    ("000000001/01/2025 10:00", date(2025, 3, 1), "Cidade Sintética", T1, "USUÁRIO DE ENTORPECENTE",
     "LEI DE TÓXICOS OU DROGAS", "10º BPM"),
    ("000000002/01/2025 11:00", date(2025, 5, 2), "Cidade Sintética", T2, "PORTE DE ARMA BRANCA",
     "CONTRAVENÇÕES PENAIS", "10º BPM"),
    ("000000003/01/2025 12:00", date(2025, 6, 3), "Outra Cidade", T3, "PERTURBAÇÃO DO SOSSEGO",
     "CONTRAVENÇÕES PENAIS", "3º BPM"),  # outra unidade: fica de fora
    ("000000004/01/2025 13:00", date(2025, 7, 4), "Cidade Sintética", "sem número", "AMEAÇA", "", "10º BPM"),
]
SHEET = (
    "ID,N° OCORRÊNCIA,DATA OCORRENCIA,CATEGORIA,DESCRIÇÃO,ESAJ,SITUAÇÃO,AUTOR,CPF\n"
    f"1,900001,10/04/2025,DROGAS,Porção sintética de maconha,{M1},APREENDIDO,Fulano Sintético,000.000.000-00\n"
    f"2,900002,11/04/2025,ARMA BRANCA,Faca sintética,{T2},DEVOLVIDO,Beltrano,111.111.111-11\n"
)


def moves(*pairs):
    return [{"data": day, "descricao": text, "link": ""} for day, text in pairs]


def consulted(situacao="Em andamento", *pairs):
    return {"estado": "consultado", "erro": "", "situacao": situacao, "classe": "Termo Circunstanciado",
            "movimentos": moves(*pairs), "pedido_destruicao": False, "tipos": [], "materiais": [],
            "movimentos_destruicao": [], "documentos": []}


class FakeStore:
    def esaj_occurrence_processes(self):
        return CAD_ROWS


def test_sources_keep_only_10bpm_and_needed_columns():
    cad = cad_origins(CAD_ROWS)
    assert set(cad) == {T1, T2}
    assert cad[T1][0]["materiais"] == ["drogas"] and cad[T1][0]["data"] == "2025-03-01"
    assert cad[T2][0]["materiais"] == ["armas"]
    sheet = sheet_origins(SHEET)
    assert sheet[M1][0]["situacao_material"] == "Apreendido" and sheet[M1][0]["materiais"] == ["drogas"]
    assert "Fulano" not in str(sheet) and "000.000.000" not in str(sheet)
    assert material_tags("DIRIGIR VEÍCULO SEM CNH") == ["veiculos"] and material_tags("dano") == ["outros"]


def test_collect_merges_sources_and_survives_sheet_failure(tmp_path):
    lists = {"principal": EsajStore(tmp_path), "tco": EsajStore(tmp_path, "tco")}
    lists["tco"].import_list("tco.csv", [T1], "operador")
    origins, report = collect(FakeStore(), lists, sheet=lambda: SHEET)
    assert set(origins) == {T1, T2, M1}
    assert {entry["fonte"] for entry in origins[T1]} == {"tco_cad", "lista_tco"}
    assert {entry["fonte"] for entry in origins[T2]} == {"tco_cad", "materiais"}
    store = TrackingStore(tmp_path)
    store.sync(origins, report)

    def offline():
        raise OSError("sem internet")

    origins, report = collect(FakeStore(), lists, sheet=offline)
    assert report["materiais"]["ok"] is False and M1 not in origins
    summary = store.sync(origins, report)
    assert summary["total"] == 3 and store.detail(M1)["fontes"] == ["materiais"]  # mantém o que já tinha


def test_real_status_follows_latest_meaningful_movement():
    def status(situacao, *pairs):
        return real_status(consulted(situacao, *pairs))

    assert status("Em andamento", ("10/05/2025", "Audiência Designada"), ("01/04/2025", "Distribuído"))["codigo"] == "audiencia"
    latest = status("Em andamento", ("02/06/2025", "Juntada de Petição"),
                    ("20/05/2025", "Homologada a Transação Penal"), ("10/05/2025", "Audiência Realizada"))
    assert latest["codigo"] == "sentenciado" and latest["data"] == "2025-05-20"
    assert status("Em andamento", ("01/07/2025", "Desarquivado"), ("01/06/2025", "Concluso para Despacho"))["codigo"] == "concluso"
    assert status("Arquivado", ("01/07/2025", "Juntada de AR"))["codigo"] == "arquivado"
    assert status("Em andamento", ("01/07/2025", "Arquivado Definitivamente"))["rotulo"] == "Arquivado"
    assert status("Em andamento", ("01/07/2025", "Juntada de documento"))["codigo"] == "andamento"
    assert real_status({"estado": "pendente"})["codigo"] == "pendente"
    assert real_status({"estado": "restrito", "erro": "segredo"})["codigo"] == "sem_acesso"


def test_store_records_news_history_and_due_reads(tmp_path):
    store = TrackingStore(tmp_path)
    store.sync(cad_origins(CAD_ROWS), {})
    assert store.numbers(True) == [T2, T1]  # nunca lidos, do fato mais recente para o mais antigo
    store.save_result(T1, consulted("Em andamento", ("01/04/2025", "Distribuído")))
    first = store.detail(T1)
    assert first["historico"][0]["tipo"] == "primeira_leitura" and first["novidades"] == []
    store.save_result(T1, consulted("Arquivado", ("01/08/2025", "Arquivado Definitivamente"), ("01/04/2025", "Distribuído")))
    item = store.detail(T1)
    assert [move["descricao"] for move in item["novidades"]] == ["Arquivado Definitivamente"]
    kinds = [entry["tipo"] for entry in item["historico"]]
    assert kinds == ["primeira_leitura", "situacao", "movimentacao", "status"]
    assert item["status_real"]["codigo"] == "arquivado"
    # Lido agora: só volta à fila quando a leitura vencer (encerrado: 7 dias).
    assert T1 not in store.numbers(True)
    assert T1 not in store.numbers(True, datetime.now(UTC) + timedelta(days=2))
    assert T1 in store.numbers(True, datetime.now(UTC) + timedelta(days=8))
    assert store.mark_seen()["novidades"] == 0


def test_tracking_orders_by_latest_movement_and_filters(tmp_path):
    store = TrackingStore(tmp_path)
    store.sync(tracking.merge(cad_origins(CAD_ROWS), sheet_origins(SHEET)), {})
    store.save_result(T1, consulted("Em andamento", ("05/09/2025", "Audiência Designada")))
    store.save_result(M1, consulted("Em andamento", ("01/01/2025", "Distribuído")))
    result = store.tracking(today=date(2025, 10, 1))
    assert [row["numero"] for row in result["items"]][:2] == [T1, M1]
    assert result["items"][0]["dias_sem_movimentacao"] == 26
    assert [row["numero"] for row in store.tracking(material="drogas")["items"]] == [T1, M1]
    assert [row["numero"] for row in store.tracking(source="materiais")["items"]] == [M1, T2]
    assert [row["numero"] for row in store.tracking("parados", today=date(2025, 10, 1))["items"]] == [M1]
    assert [row["numero"] for row in store.tracking(status="audiencia")["items"]] == [T1]
    assert store.tracking(order="fato")["items"][0]["numero"] == T2
    assert store.tracking(term="maconha")["items"][0]["numero"] == M1
    assert result["por_fonte"]["tco_cad"] == 2 and result["por_material"]["drogas"] == 2


def test_session_ready_starts_tracking_reading_automatically(tmp_path, monkeypatch):
    monkeypatch.setattr(automation, "PAUSE_BETWEEN_PROCESSES", 0)
    store = TrackingStore(tmp_path)
    store.sync({A: [{"fonte": "tco_cad", "ocorrencia": "1", "data": "2024-01-01", "cidade": "",
                     "descricao": "USUÁRIO DE ENTORPECENTE", "materiais": ["drogas"], "situacao_material": ""}]}, {})
    manager = EsajManager(EsajStore(tmp_path), tmp_path)
    manager.on_ready = lambda _owner: (store, store.numbers(True), tracking.TRACKING_LIST)
    stop = threading.Event()
    manager.start_chrome("operador")
    extension = threading.Thread(target=fake_extension, args=(manager.bridge, stop, []), daemon=True)
    extension.start()
    try:
        wait_for(lambda: store.detail(A)["estado"] == "consultado")
        wait_for(lambda: manager.status()["phase"] == "ready")
        item = store.detail(A)
        assert item["status_real"]["codigo"] == "andamento" and item["pedido_destruicao"] is True
        assert manager.status()["list"] == tracking.TRACKING_LIST
    finally:
        manager.disconnect("operador")
        stop.set()
        wait_for(lambda: manager.status()["phase"] == "idle")


def test_tracking_api_lists_syncs_and_refuses_import(monkeypatch, tmp_path):
    store = TrackingStore(tmp_path)
    monkeypatch.setattr(main, "tracking_store", store)
    monkeypatch.setattr(main, "esaj_stores", {"principal": EsajStore(tmp_path), "tco": EsajStore(tmp_path, "tco"),
                                              "acompanhamento": store})
    monkeypatch.setattr(main, "store", FakeStore())
    monkeypatch.setattr(tracking, "fetch_sheet", lambda: SHEET)
    monkeypatch.setattr(main.auth_manager, "log_activity", lambda *_args: None, raising=False)
    client = TestClient(main.app, headers={"Authorization": "Bearer sintetico"})
    assert client.post("/esaj/tracking/sync").json()["total"] == 3
    listed = client.get("/esaj/tracking", params={"material": "armas"}).json()
    assert [row["numero"] for row in listed["items"]] == [T2]
    assert client.get("/esaj/tracking", params={"filter": "x"}).status_code == 422
    assert client.get(f"/esaj/processes/{T2}", params={"list": "acompanhamento"}).json()["fontes"] == ["materiais", "tco_cad"]
    refused = client.post("/esaj/list?list=acompanhamento", content=b"x", headers={"x-filename": "a.csv"})
    assert refused.status_code == 422


def test_request_without_saved_document_is_read_again_after_six_hours(tmp_path):
    store = TrackingStore(tmp_path)
    store.sync(cad_origins(CAD_ROWS), {})
    link = "https://www2.tjal.jus.br/cpopg/abrirDocumentoVinculadoMovimentacao.do?processo.codigo=sintetico"
    result = consulted("Em andamento", ("05/09/2025", "Determinada a incineração da droga"))
    result.update(pedido_destruicao=True, tipos=["incineracao"],
                  movimentos_destruicao=[{"data": "05/09/2025", "descricao": "Determinada a incineração", "link": link}])
    store.save_result(T1, result)
    assert T1 not in store.numbers(True)
    assert T1 in store.numbers(True, datetime.now(UTC) + timedelta(hours=7))
    store.save_result(T1, {**result, "documentos": [{"id": "1", "origem": "pdf"}]})
    assert T1 not in store.numbers(True, datetime.now(UTC) + timedelta(hours=7))
    # Sem link da folha não há o que baixar: segue o prazo normal de releitura.
    store.save_result(T1, {**result, "movimentos_destruicao": [{**result["movimentos_destruicao"][0], "link": ""}]})
    assert T1 not in store.numbers(True, datetime.now(UTC) + timedelta(hours=7))


def test_milestones_build_the_process_timeline():
    item = {"data_referencia": "2025-01-10", "estado": "consultado", **consulted(
        "Baixado",
        ("20/06/2025", "Arquivado Definitivamente"),
        ("02/05/2025", "Transitado em Julgado Certidão"),
        ("10/04/2025", "Determinada a incineração da droga apreendida"),
        ("15/03/2025", "Homologação de Transação Penal ABERTA A AUDIÊNCIA"),
        ("15/03/2025", "Audiência Realizada ABERTA A AUDIÊNCIA"),
        ("01/02/2025", "Audiência Designada Preliminar Data: 15/03/2025 Hora 09:00"),
        ("23/01/2025", "Distribuído por Sorteio"))}
    item["movimentos_destruicao"] = [{"data": "10/04/2025", "descricao": "Determinada a incineração", "tipos": ["incineracao"]}]
    result = milestones(item, date(2025, 12, 31))
    marks, spans = result["marcos"], result["prazos"]
    assert (marks["fato"], marks["entrada"], marks["audiencia"], marks["julgamento"]) == (
        "2025-01-10", "2025-01-23", "2025-03-15", "2025-03-15")
    assert marks["audiencia_designada_para"] == "2025-03-15" and marks["julgamento_tipo"].startswith("Homologação")
    assert (marks["destinacao"], marks["destinacao_tipo"], marks["transito"], marks["arquivamento"]) == (
        "2025-04-10", "Incineração", "2025-05-02", "2025-06-20")
    assert spans["fato_entrada"] == 13 and spans["entrada_audiencia"] == 51 and spans["audiencia_julgamento"] == 0
    assert spans["entrada_destinacao"] == 77 and spans["entrada_arquivamento"] == 148
    assert spans["total"] == 148 and spans["em_aberto"] is None


def test_open_process_counts_days_until_today_and_ignores_out_of_order_dates():
    item = {"data_referencia": "2025-03-01", "estado": "consultado", **consulted(
        "Em andamento",
        ("10/05/2025", "Audiência Realizada Assentada"),
        ("01/04/2025", "Extinto o processo por ausência de representação"),
        ("05/03/2025", "Concluso para Despacho"))}
    result = milestones(item, date(2025, 6, 4))
    assert result["marcos"]["entrada"] == "2025-03-05"  # sem distribuição: a primeira movimentação
    assert result["prazos"]["audiencia_julgamento"] is None  # decisão antes da audiência
    assert result["prazos"]["em_aberto"] == 91 and result["prazos"]["total"] == 91
    pending = milestones({"data_referencia": "2025-03-01", "estado": "pendente", "movimentos": []})
    assert pending["marcos"]["fato"] == "2025-03-01" and pending["prazos"]["total"] is None
