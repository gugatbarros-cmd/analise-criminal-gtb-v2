"""Peso de drogas só é calculado quando a unidade é reconhecida."""

from datetime import date

import pytest
from test_imports import csv_bytes

from gtb.db.store import Store
from gtb.indicators.drugs import drug_weight_grams


def drug(**changes):
    return {"ID OCOR DESPC ENVL DROG": "DRG-SYN-001", "Data apreensão": "09/01/2026",
            "Cidade": "Igaci", "Tipo de droga": "Maconha", "Quantidade apreendida": "500",
            "Unidade de medida": "g", "Local da apreensão": "Via pública"} | changes


def test_drug_count_weight_and_coverage(tmp_path):
    store = Store(tmp_path / "data" / "gtb.duckdb")
    result = store.import_file("drogas", "drugs.csv", csv_bytes([
        drug(),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-002", "Tipo de droga": "Cocaína",
                "Quantidade apreendida": "0,5", "Unidade de medida": "kg"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-003", "Tipo de droga": "Crack",
                "Quantidade apreendida": "100", "Unidade de medida": "mg",
                "Cidade": "Palmeira dos Índios", "Data apreensão": "03/03/2026"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-004", "Tipo de droga": "Ecstasy",
                "Quantidade apreendida": "12", "Unidade de medida": "comprimidos"}),
    ]))
    assert result["inserted"] == 4
    analysis = store.drugs_analysis()
    assert analysis["total"] == 4
    assert analysis["weighted_records"] == 3
    assert analysis["total_weight_grams"] == 1000.1
    assert analysis["municipalities"][0] == {"name": "Igaci", "total": 3}
    assert store.drugs_analysis(2026, "Igaci")["total"] == 3
    assert store.drugs_analysis(2025)["total"] == 0
    assert len({record["natural_key"] for record in store.records("drogas")["items"]}) == 4
    assert store.drugs_analysis(month=1)["total"] == 3
    assert store.drugs_analysis(month=3)["total_weight_grams"] == 0.1
    assert store.drugs_analysis(drug_type="Cocaína")["total_weight_grams"] == 500
    assert store.records("drogas", drug_type="Cocaína")["total"] == 1
    assert store.records("drogas", start_date=date(2026, 3, 1))["total"] == 1
    with pytest.raises(ValueError, match="Data inicial"):
        store.drugs_analysis(start_date=date(2026, 4, 1), end_date=date(2026, 1, 1))


def test_unknown_unit_is_not_summed_as_grams():
    assert drug_weight_grams(drug(**{"Unidade de medida": "comprimidos"})) is None
    assert drug_weight_grams(drug(**{"Quantidade apreendida": "-5"})) is None


def test_drug_weight_counts_only_the_titular_team(tmp_path):
    """O CAD repete a droga para cada guarnição; o apoio não pode somar de novo."""
    column = "Titular ou Apoio na ocorrência?"
    store = Store(tmp_path / "data" / "gtb.duckdb")
    store.import_file("drogas", "drugs.csv", csv_bytes([
        drug(**{column: "TI"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-002", column: "AP"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-003", column: "Apoio"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-004", column: "Titular",
                "Tipo de droga": "Cocaína", "Quantidade apreendida": "1", "Unidade de medida": "kg"}),
    ]))
    analysis = store.drugs_analysis()
    assert analysis["total"] == 2
    assert analysis["total_weight_grams"] == 1500
    assert store.summary()["drug_weight_grams"] == 1500
    excluded = [item for item in store.records("drogas")["items"] if not item["eligible"]]
    assert len(excluded) == 2
    assert all("titular" in item["reason"] for item in excluded)
    assert drug_weight_grams(drug(**{column: "AP"})) is None


def test_drug_support_rows_saved_before_the_rule_are_excluded_once(tmp_path):
    column = "Titular ou Apoio na ocorrência?"
    path = tmp_path / "data" / "gtb.duckdb"
    store = Store(path)
    store.import_file("drogas", "drugs.csv", csv_bytes([
        drug(**{column: "TI"}), drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-002", column: "AP"}),
    ]))
    # Simula base antiga: a linha de apoio tinha entrado no indicador.
    with store._connect() as db:
        db.execute("UPDATE record_versions SET eligible = true, reason = '' WHERE source = 'drogas'")
        db.execute("DELETE FROM storage_migrations WHERE name = 'drogas-somente-titular'")
    assert store.drugs_analysis()["total"] == 2
    reopened = Store(path)
    assert reopened.drugs_analysis()["total"] == 1
    assert reopened.drugs_analysis()["total_weight_grams"] == 500


def test_drug_filter_by_occurrence_type_linked_by_bulletin(tmp_path):
    """O tipo (COP, TCO, flagrante) vem da ocorrência cujo Nº começa pelo boletim da droga."""
    store = Store(tmp_path / "data" / "gtb.duckdb")
    occurrence = {"Data da ocorrência": "09/01/2026", "Cidade": "Igaci", "Natureza": "Lei de drogas"}
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        occurrence | {"Nº Ocorrência": "100000101/01/2026 10:00", "Tipo do Despacho no Geral": "TCO"},
        occurrence | {"Nº Ocorrência": "100000201/01/2026 11:00", "Tipo do Despacho no Geral": "FLAGRANTE"},
        occurrence | {"Nº Ocorrência": "100000301/01/2026 12:00", "Tipo do Despacho no Geral": "NORMAL (COP)"},
        occurrence | {"Nº Ocorrência": "100000401/01/2026 13:00", "Tipo do Despacho no Geral": ""},
    ]))
    store.import_file("drogas", "drugs.csv", csv_bytes([
        drug(Boletim="1000001"),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-002", "Boletim": "1000001", "Tipo de droga": "Crack"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-003", "Boletim": "1000002",
                "Quantidade apreendida": "2", "Unidade de medida": "kg"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-004", "Boletim": "1000003"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-005", "Boletim": "1000004"}),
        drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-006", "Boletim": "9999999"}),
    ]))
    analysis = store.drugs_analysis()
    assert analysis["linked_occurrences"] is True
    assert analysis["procedures"] == [
        {"name": "TCO", "total": 2}, {"name": "FLAGRANTE", "total": 1},
        {"name": "NORMAL (COP)", "total": 1}, {"name": "Ocorrência não encontrada", "total": 1},
        {"name": "Sem tipo informado", "total": 1}]
    assert analysis["available_procedures"] == ["FLAGRANTE", "NORMAL (COP)", "Ocorrência não encontrada",
                                                "Sem tipo informado", "TCO"]
    only_flagrant = store.drugs_analysis(procedures=["Flagrante"])
    assert (only_flagrant["total"], only_flagrant["total_weight_grams"]) == (1, 2000)
    chosen = store.drugs_analysis(procedures=["TCO", "NORMAL (COP)"])
    assert chosen["total"] == 3 and chosen["available_procedures"] == analysis["available_procedures"]
    assert store.drugs_analysis(procedures=["TCO"], drug_type="Crack")["total"] == 1
    records = store.records("drogas", procedures=["TCO"])
    assert records["total"] == 2 and {item["drug_procedure"] for item in records["items"]} == {"TCO"}
    with pytest.raises(ValueError):
        store.records("armas", procedures=["TCO"])


def test_drug_type_of_occurrence_without_occurrence_base(tmp_path):
    store = Store(tmp_path / "data" / "gtb.duckdb")
    store.import_file("drogas", "drugs.csv", csv_bytes([drug(Boletim="1000001")]))
    analysis = store.drugs_analysis()
    assert analysis["linked_occurrences"] is False
    assert analysis["procedures"] == [{"name": "Ocorrência não encontrada", "total": 1}]


def test_drug_occurrence_type_filter_through_api(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from gtb.api import main
    store = Store(tmp_path / "data" / "gtb.duckdb")
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        {"Data da ocorrência": "09/01/2026", "Cidade": "Igaci", "Natureza": "Lei de drogas",
         "Nº Ocorrência": "100000101/01/2026 10:00", "Tipo do Despacho no Geral": "TCO"}]))
    store.import_file("drogas", "drugs.csv", csv_bytes([
        drug(Boletim="1000001"), drug(**{"ID OCOR DESPC ENVL DROG": "DRG-SYN-002"})]))
    monkeypatch.setattr(main, "store", store)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}
    analysis = api.get("/indicators/drugs/analysis?procedure=TCO&procedure=FLAGRANTE", headers=headers).json()
    assert analysis["total"] == 1
    records = api.get("/records/drogas?procedure=TCO", headers=headers).json()
    assert [item["drug_procedure"] for item in records["items"]] == ["TCO"]
