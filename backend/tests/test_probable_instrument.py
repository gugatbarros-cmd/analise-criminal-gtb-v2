"""Meio provável lido nos relatos das tentativas e do MVI CAD, com dados sintéticos."""

from test_imports import cad, csv_bytes

from gtb.db.store import Store
from gtb.indicators.mvi_narrative import narrative_fields, probable_instrument
from gtb.rural_location import occurrence_number


def attempt(number, day, story, city="Igaci"):
    return {"Número da ocorrência": number, "Data da ocorrência": day, "Cidade": city,
            "Natureza": "Tentativa de homicídio", "Indicador criminal": "Tentativa de homicídio",
            "Relato": story}


def seed(store: Store) -> None:
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        # Na base geral o número vem colado à data, como no CAD.
        attempt("777000105/01/2026 10:00", "05/01/2026",
                "Vítima foi atingida por disparos de arma de fogo ao chegar em casa."),
        attempt("7770002", "06/01/2026", "A vítima foi esfaqueada pelo vizinho após discussão."),
        attempt("7770003", "07/01/2026", "Equipe apreendeu uma faca; vítima socorrida ao hospital."),
    ]))
    store.import_file("mvi_cad", "cad.csv", csv_bytes([
        # Grade de envolvidos sem relato: o meio vem da ocorrência de mesmo número.
        cad(**{"Número da ocorrência": "7770001", "Nº NIC": "NIC-901", "Cidade ocorrência": "Igaci"}),
        cad(**{"Número da ocorrência": "7779999", "Nº NIC": "NIC-902", "Cidade ocorrência": "Igaci"}),
    ]))


def test_probable_instrument_falls_back_to_linked_narrative_only_without_own_evidence():
    linked = narrative_fields({"Texto do Complemento do Quimera": "Vítima alvejada por tiros.",
                               "Cidade": "Igaci"})
    assert linked == {"Texto do Complemento do Quimera": "Vítima alvejada por tiros."}
    assert probable_instrument({"Relato": "Sem informação."}, linked) == "Arma de fogo"
    assert probable_instrument({"Relato": "Vítima esfaqueada no peito."}, linked) == "Arma branca"
    assert probable_instrument({"Relato": "Sem informação."}) == "Não identificado"
    assert occurrence_number("777000105/01/2026 10:00") == "7770001"


def test_attempts_and_cad_mvi_show_probable_instrument_from_narratives(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)

    attempts = store.crime_analysis("Tentativa de homicídio")
    assert attempts["total"] == 3
    assert {item["name"]: item["total"] for item in attempts["instruments"]} == {
        "Arma de fogo": 1, "Arma branca": 1, "Não identificado": 1}  # faca só apreendida não conta
    assert "instruments" not in store.crime_analysis("CVP")
    listed = store.records("ocorrencias", indicator="Tentativa de homicídio")["items"]
    assert sorted(item["instrument"] for item in listed) == ["Arma branca", "Arma de fogo", "Não identificado"]

    mvi = store.mvi_analysis("mvi_cad")
    assert {item["name"]: item["total"] for item in mvi["instruments"]} == {
        "Arma de fogo": 1, "Não identificado": 1}
    by_occurrence = {item["occurrence"]: item["instrument"] for item in store.records("mvi_cad")["items"]}
    assert by_occurrence == {"7770001": "Arma de fogo", "7779999": "Não identificado"}


def test_local_ai_also_reads_attempts_and_cad_mvi_with_linked_narrative(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    candidates = store.ai_narrative_candidates("modelo-teste:4b", "meio-v2")
    by_source = {}
    for item in candidates:
        by_source.setdefault(item["source"], []).append(item)
    assert len(by_source["ocorrencias"]) == 3
    linked = by_source["mvi_cad"]
    assert len(linked) == 1  # o MVI sem ocorrência ligada nem relato próprio fica de fora
    assert "disparos de arma de fogo" in linked[0]["text"] and linked[0]["rule_instrument"] == "Arma de fogo"
