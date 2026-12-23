"""Confirmação das MVI do NEAC no CAD, com dados sintéticos."""

import pytest
from fastapi.testclient import TestClient
from test_imports import csv_bytes

from gtb.api import main
from gtb.db.store import Store
from gtb.indicators.neac_cad import cad_status, nameless_rank

CAD_HEADER = "Número da ocorrência;Data da ocorrência;Cidade ocorrência;Tipificação no despacho;Nome da vítima;Idade;Envolvimento;Óbito?;Texto do Complemento do Quimera"
CAD_ROWS = [
    "1000001;05/01/2026;Palmeira dos Índios;Homicídio doloso;Maria Aparecida Silva;30;Vítima;S;Vítima morreu após disparos.",
    "1000002;06/01/2026;Igaci;Tentativa de homicídio;Joana Ribeiro Lima;25;Vítima;N;Vítima socorrida ao hospital.",
    "1000003;10/01/2026;Igaci;Morte a esclarecer;Rita Sintética Gomes;50;Vítima;N;Corpo encontrado em casa.",
    "1000004;12/01/2026;Quebrangulo;Homicídio doloso;Carlos Fictício Nunes;35;Vítima;S;Vítima morreu no local.",
    "1000005;03/01/2026;Belém;Lesão corporal;Bruno Inexistente Dias;28;Autor;N;Autor de lesão corporal.",
]
NEAC = [
    ("05/01/2026", "Palmeira dos Índios", "Maria Aparecida Silva"),   # confirmado
    ("20/01/2026", "Igaci", "Joana Ribeiro Lima"),                    # tentativa evoluiu
    ("10/01/2026", "Igaci", "Rita Sintética Gomes"),                  # morte a esclarecer: fora do MVI CAD
    ("09/01/2026", "Igaci", "Helena Costa Silva"),                    # sem nome: homicídio do dia nas ocorrências
    ("12/01/2026", "Quebrangulo", "José Grafia Diferente"),           # nome bem diferente do MVI CAD do dia
    ("15/01/2026", "Belém", "Bruno Inexistente Dias"),                # só como autor no CAD: não localizado
    ("20/12/2024", "Igaci", "Antiga Vítima Sintética"),               # antes do CAD importado
]


def build(tmp_path) -> Store:
    store = Store(tmp_path / "gtb.duckdb")
    store.import_file("mvi_cad", "mvi-cad.csv", "\n".join([CAD_HEADER, *CAD_ROWS, ""]).encode("utf-8"))
    store.import_file("mvi_neac", "neac.csv", csv_bytes([
        {"Data": day, "Cidade": city, "Natureza": "Homicídio doloso", "Nome Vítima": name, "Idade": "30",
         "Sexo": "F", "Instrumento": "PAF"}
        for day, city, name in NEAC]))
    # Na base geral o número vem colado à data, como no CAD.
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        {"Nº Ocorrência": "777777709/01/2026 14:00", "Data da ocorrência": "09/01/2026", "Cidade": "Igaci",
         "Natureza": "HOMICÍDIO", "Relato": "Vítima atingida por disparos."},
        {"Nº Ocorrência": "888888809/01/2026 16:00", "Data da ocorrência": "09/01/2026", "Cidade": "Igaci",
         "Natureza": "PERTURBAÇÃO DO SOSSEGO", "Relato": "Som alto."},
    ]))
    return store


def test_rules_of_status():
    assert cad_status("Homicídio", True, True) == "confirmado"
    assert cad_status("Tentativa de homicídio", False, True) == "tentativa_evoluiu"
    assert cad_status("ACHADO DE   CADÁVER", False, False) == "fora_mvi_cad"
    assert cad_status("Lesão corporal", False, True) == "outra_natureza"
    assert cad_status("Lesão corporal", False, False) is None
    assert nameless_rank("HOMICÍDIO") == 0 and nameless_rank("MORTE A ESCLARECER") == 1
    assert nameless_rank("TENTATIVA DE HOMICÍDIO") == 2 and nameless_rank("FURTO") is None


def test_neac_victims_found_in_cad(tmp_path):
    result = build(tmp_path).neac_cad_confirmation()
    assert result["coverage_start"] == "2026-01-03"
    assert result["neac_total"] == 7 and result["checked"] == 6 and result["before_coverage"] == 1
    by_name = {item["neac"]["victim"]: item for item in result["items"]}
    assert by_name["Maria Aparecida Silva"]["status"] == "confirmado"
    assert by_name["Maria Aparecida Silva"]["cad"]["occurrence"] == "1000001"
    joana = by_name["Joana Ribeiro Lima"]
    assert joana["status"] == "tentativa_evoluiu" and joana["cad"]["days_before"] == 14
    assert by_name["Rita Sintética Gomes"]["status"] == "fora_mvi_cad"
    helena = by_name["Helena Costa Silva"]
    assert helena["status"] == "provavel_sem_nome"
    assert [(item["occurrence"], item["victim"]) for item in helena["candidates"]] == [("7777777", "")]
    jose = by_name["José Grafia Diferente"]
    assert jose["status"] == "provavel_sem_nome" and jose["candidates"][0]["victim"] == "Carlos Fictício Nunes"
    assert by_name["Bruno Inexistente Dias"]["status"] == "nao_localizado"
    assert result["counts"]["confirmado"] == 1 and result["counts"]["nao_localizado"] == 1
    # O MVI CAD sem NEAC aponta o par provável do mesmo dia e município.
    assert [(item["victim"], item["possible_neac"]) for item in result["cad_without_neac"]] == [
        ("Carlos Fictício Nunes", "José Grafia Diferente")]
    (tmp_path / "filtro").mkdir()
    filtered = build(tmp_path / "filtro").neac_cad_confirmation(2026, "Igaci")
    assert filtered["checked"] == 3 and filtered["cad_without_neac"] == []


def test_route_is_local_only(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", build(tmp_path))
    monkeypatch.setattr(main.cloud_sync, "start", lambda: None)
    api = TestClient(main.app)
    response = api.get("/indicators/mvi/neac-cad", headers={"Authorization": "Bearer x"}, params={"year": 2026})
    assert response.status_code == 200 and response.json()["checked"] == 6
    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.get("/indicators/mvi/neac-cad").status_code == 403


def test_confirm_mvi_cad_without_neac_persists_and_keeps_count(tmp_path):
    store = build(tmp_path)
    result = store.neac_cad_confirmation()
    assert result["cad_pending"] == 1 and len(result["cad_without_neac"]) == 1
    case = result["cad_without_neac"][0]
    assert case["victim"] == "Carlos Fictício Nunes" and case["decision"] is None
    before = store.mvi_analysis("mvi_cad")["total"]

    store.confirm_mvi_without_neac(case["natural_key"], "confirmado", "Conferido no IML.", "analista")
    after = store.neac_cad_confirmation()
    assert after["cad_without_neac"][0]["decision"] == "confirmado"
    assert after["cad_without_neac"][0]["reviewer"] == "analista"
    assert after["cad_pending"] == 0
    # Corroboração humana: não recontagem — o total de MVI CAD não muda.
    assert store.mvi_analysis("mvi_cad")["total"] == before

    store.confirm_mvi_without_neac(case["natural_key"], None, "", "analista")  # reabrir
    assert store.neac_cad_confirmation()["cad_pending"] == 1

    with pytest.raises(ValueError):
        store.confirm_mvi_without_neac(case["natural_key"], "talvez", "", "analista")
    with pytest.raises(ValueError):
        store.confirm_mvi_without_neac("mvi_cad|inexistente", "confirmado", "", "analista")


def test_confirm_endpoint_is_admin_only_and_blocked_in_demo(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", build(tmp_path))
    monkeypatch.setattr(main.cloud_sync, "start", lambda: None)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}
    key = api.get("/indicators/mvi/neac-cad", headers=headers).json()["cad_without_neac"][0]["natural_key"]
    saved = api.post(f"/indicators/mvi/neac-cad/confirm/{key}", headers=headers,
                     json={"decision": "confirmado", "note": "ok"})
    assert saved.status_code == 200
    assert api.get("/indicators/mvi/neac-cad", headers=headers).json()["cad_pending"] == 0
    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.post(f"/indicators/mvi/neac-cad/confirm/{key}", json={"decision": "descartado"}).status_code == 403
