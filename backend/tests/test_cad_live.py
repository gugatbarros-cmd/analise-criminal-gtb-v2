"""Tempo real, mapa do menu e materiais apreendidos do CAD, com dados sintéticos."""

import json
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gtb.api import main
from gtb.cad.automation import CadImportManager
from gtb.cad.live import (
    LiveFeed,
    menu_entries,
    occurrence_key,
    safe_screen,
    seized_items,
    split_date_time,
)
from gtb.db.store import Store

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic"
ROWS = [
    {"Número da ocorrência": "O-SYN-101", "Data da ocorrência": "08/12/2026 09:15",
     "Cidade ocorrência": "Igaci", "Natureza": "Roubo consumado", "Bairro": "Centro",
     "Nome do solicitante": "Pessoa Sintética", "Situação": "Em atendimento"},
    {"Número da ocorrência": "O-SYN-102", "Data da ocorrência": "08/12/2026 10:40",
     "Cidade ocorrência": "Igaci", "Natureza": "Perturbação do sossego"},
]


def test_split_date_time_accepts_cad_formats():
    assert split_date_time("08/12/2026 09:05:33") == ("2026-12-08", "09:05")
    assert split_date_time("2026-12-08T21:40:00") == ("2026-12-08", "21:40")
    assert split_date_time("8/1/2026") == ("2026-01-08", "")
    assert split_date_time("31/02/2026 10:00") == ("", "")


def test_live_feed_highlights_only_occurrences_after_the_first_reading():
    feed = LiveFeed()
    feed.configure(True, 10, False)
    first = datetime(2026, 12, 8, 9, 30)
    assert feed.due(first)
    feed.begin(first)
    assert not feed.due(first)
    assert feed.update(ROWS[:1], "2026-12-08", first) == 0
    assert not feed.due(datetime(2026, 12, 8, 9, 35))
    later = datetime(2026, 12, 8, 9, 41)
    assert feed.due(later)
    feed.begin(later)
    assert feed.update(ROWS, "2026-12-08", later) == 1
    snapshot = feed.snapshot(later, True)
    assert [entry["occurrence"] for entry in snapshot["entries"]] == ["O-SYN-102", "O-SYN-101"]
    assert snapshot["new_count"] == 1 and snapshot["entries"][0]["time"] == "10:40"
    assert "Pessoa Sintética" not in json.dumps(snapshot, ensure_ascii=False)
    feed.acknowledge()
    assert feed.snapshot(later, True)["new_count"] == 0
    feed.update(ROWS[:1], "2026-12-09", datetime(2026, 12, 9, 8, 0))
    assert feed.snapshot(datetime(2026, 12, 9, 8, 0), True)["total"] == 1


def test_live_feed_respects_business_hours_interval_limits_and_session_end():
    feed = LiveFeed()
    with pytest.raises(ValueError):
        feed.configure(True, 2, True)
    feed.configure(True, 5, True)
    assert not feed.due(datetime(2026, 12, 8, 22, 0))
    assert feed.due(datetime(2026, 12, 8, 7, 0))
    night = feed.snapshot(datetime(2026, 12, 8, 22, 0), True)
    assert night["next_poll"] == "2026-12-09T07:00:00"
    feed.session_closed()
    assert not feed.enabled and "sessão do CAD foi encerrada" in feed.message


def test_menu_map_keeps_cad_screens_once_and_lists_seizures_first():
    screens = menu_entries([
        {"label": "Consulta de ocorrências", "raw": "/app/cad/cad_grid_tb_ocor_consulta_com_cadastro/"},
        {"label": "", "raw": "https://analisacad.example/app/cad/cad_grid_objeto_apreendido/index.php"},
        {"label": "Objetos apreendidos", "raw": "javascript:nm_link('cad_grid_objeto_apreendido')"},
        {"label": "Sair", "raw": "/app/cad/cad_gestao_login/"},
        {"label": "Externo", "raw": "https://example.org/outro"},
    ])
    assert [item["path"] for item in screens] == ["/app/cad/cad_grid_objeto_apreendido/",
                                                  "/app/cad/cad_grid_tb_ocor_consulta_com_cadastro/"]
    assert screens[0]["seized"] and screens[0]["label"] == "Objetos apreendidos" and screens[0]["kind"] == "grade"
    assert safe_screen("/app/cad/cad_grid_objeto_apreendido/") == "/app/cad/cad_grid_objeto_apreendido/"
    for bad in ("https://example.org/app/cad/x/", "/app/cad/../x/", "/outro/"):
        with pytest.raises(ValueError):
            safe_screen(bad)


def test_seized_grid_reads_only_item_and_occurrence_columns():
    items = seized_items([
        {"Nº Ocorrência": "0001234", "Data": "05/12/2026", "Cidade": "Igaci", "Tipo de material": "Celular",
         "Descrição": "Aparelho sintético", "Quantidade": "2", "Nome do autor": "Autor Sintético",
         "CPF": "00000000000"},
        {"Nº Ocorrência": "", "Descrição": "Sem ocorrência"},
    ])
    assert items == [{"source": "cad", "occurrence": "0001234", "date": "2026-12-05", "municipality": "Igaci",
                      "category": "Celular", "description": "Aparelho sintético", "quantity": "2", "situation": ""}]
    assert occurrence_key("0001234") == occurrence_key("1234") == "1234"
    assert occurrence_key("ARM-SYN-1") == "1"


def test_store_lists_seized_drugs_and_only_seized_arms(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    for source in ("drogas", "armas"):
        path = FIXTURES / f"{source}.csv"
        store.import_file(source, path.name, path.read_bytes())
    records = store.cad_seized_records("2026-01-01", "2026-12-31")
    arms = [item for item in records if item["source"] == "armas"]
    assert arms and all(item["situation"] != "Não apreendida" for item in arms)
    assert any(item["category"] == "Drogas" and item["description"] == "Maconha" for item in records)
    assert store.cad_seized_records("2030-01-01", "2030-01-02") == []


class FakePage:
    url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_blank_menu_respons/cad_blank_menu_respons.php"

    def is_closed(self):
        return False


def test_live_reading_does_not_touch_import_progress(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager._set("complete", "Importação anterior concluída.", progress=100)
    csv = ("Número da ocorrência;Data da ocorrência;Cidade ocorrência;Natureza\n"
           "O-SYN-201;08/12/2026 11:00;Igaci;Furto\n").encode()

    def fake_download(page, start, end, source="ocorrencias", url=None, keep=True):
        assert (source, keep) == ("ocorrencias", False) and start == end
        manager._set("filtering", "Selecionando 10º BPM.", progress=28)
        return "hoje.csv", csv

    monkeypatch.setattr(manager, "_download_xls", fake_download)
    manager.live.configure(True, 10, False)
    assert manager._run_live(FakePage())
    assert manager.status()["phase"] == "complete"
    live = manager.live_status()
    assert live["total"] == 1 and live["entries"][0]["occurrence"] == "O-SYN-201"


def test_live_failure_keeps_session_and_reports_error(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    def broken(*_args, **_kwargs):
        raise TimeoutError("O CAD não respondeu.")

    monkeypatch.setattr(manager, "_download_xls", broken)
    assert manager._run_live(FakePage())
    assert manager.live_status()["error"] == "O CAD não respondeu."


def test_cad_live_and_seized_endpoints(tmp_path, monkeypatch):
    store = Store(tmp_path / "gtb.duckdb")
    path = FIXTURES / "drogas.csv"
    store.import_file("drogas", path.name, path.read_bytes())
    manager = CadImportManager(store, tmp_path)
    monkeypatch.setattr(main, "cad_import", manager)
    monkeypatch.setattr(main, "store", store)
    client = TestClient(main.app)
    assert client.get("/cad/live").json()["enabled"] is False
    assert client.post("/cad/live", json={"enabled": True, "interval_minutes": 1}).status_code == 422
    assert client.post("/cad/live", json={"enabled": True, "interval_minutes": 10, "cpf": "123"}).status_code == 422
    assert manager.live.enabled is False
    assert client.get("/cad/menu").json()["screens"] == []
    assert client.post("/cad/menu/seized-screen", json={"path": "/app/cad/cad_grid_x/"}).status_code == 422
    manager.seized_file.write_text(json.dumps({"items": [
        {"source": "cad", "occurrence": "77", "date": "2026-02-01", "municipality": "Igaci", "category": "Celular",
         "description": "Sintético", "quantity": "1", "situation": ""}], "screen": {"label": "Grade sintética"},
        "fetched_at": "2026-12-08T10:00:00", "start_date": "2026-01-01", "end_date": "2026-12-31"}), encoding="utf-8")
    data = client.get("/cad/seized", params={"start_date": "2026-01-01", "end_date": "2026-12-31"}).json()
    assert {item["source"] for item in data["records"]} == {"drogas", "cad"}
    assert next(item for item in data["records"] if item["source"] == "cad")["occurrence_key"] == "77"
    assert client.get("/cad/seized", params={"start_date": "2026-12-31", "end_date": "2026-01-01"}).status_code == 422


def test_live_entry_reads_operational_details_and_tracks_status_changes():
    row = {"Nº Ocorrência": "O-SYN-201", "Data / Hora da Ocorrência": "09/12/2026 10:15", "Cidade": "Igaci",
           "Natureza no Despacho": "Roubo", "Bairro": "Centro", "Logradouro": "Rua Sintética", "Nº": "10",
           "Ponto de Referência": "Praça Teste", "Unidade": "1ª Cia", "Situação": "Em atendimento",
           "Status do Despacho": "Despachada", "Guarnição": "VTR 01", "Drogras": "1", "Armas": "0",
           "Texto para Divulgação": "Roubo sintético em via pública.", "Latitude (Pelo Quimera)": "-9,5369",
           "Longitude (Pelo Quimera)": "-36,6338", "Nome do Solicitante": "Pessoa Sintética",
           "Telefone do Solicitante": "82999990000", "Envolvidos": "Outra Pessoa"}
    feed = LiveFeed()
    feed.configure(True, 10, False)
    feed.update([row], "2026-12-09", datetime(2026, 12, 9, 10, 20))
    closed = {**row, "Situação": "Encerrada", "Solução": "Conduzido à delegacia",
              "Data/Hora de Fechamento": "09/12/2026 11:05"}
    feed.update([closed], "2026-12-09", datetime(2026, 12, 9, 11, 10))
    entry = feed.snapshot(datetime(2026, 12, 9, 11, 10), True)["entries"][0]
    assert entry["address"] == "Rua Sintética, 10" and entry["reference"] == "Praça Teste"
    assert entry["unit"] == "1ª Cia" and entry["dispatch_status"] == "Despachada"
    assert entry["materials"] == {"Drogas": "1"}
    assert entry["summary"] == "Roubo sintético em via pública."
    assert (entry["latitude"], entry["longitude"]) == (-9.5369, -36.6338)
    assert entry["closed_at"] == "2026-12-09 11:05"
    assert [(item["field"], item["before"], item["after"]) for item in entry["history"]] == [
        ("Situação", "Em atendimento", "Encerrada"), ("Solução", "", "Conduzido à delegacia"),
        ("Fechamento", "", "2026-12-09 11:05")]
    text = json.dumps(entry, ensure_ascii=False)
    assert "Pessoa Sintética" not in text and "82999990000" not in text and "Outra Pessoa" not in text
