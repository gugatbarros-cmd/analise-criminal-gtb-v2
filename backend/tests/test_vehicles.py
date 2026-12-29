"""Veículos apreendidos e recuperados pelo relato, com textos sintéticos."""

import json

import pytest

from gtb.db.store import Store
from gtb.indicators.vehicles import EVIDENCE_MARK, vehicle_evidence, vehicle_labels, vehicle_outcome
from gtb.sync.snapshot import build_snapshot


def row(text: str, nature: str = "INFRAÇÕES DE TRÂNSITO", solution: str = "EXECUTADO DILIGÊNCIAS", **extra) -> dict:
    return {"Nº Ocorrência": "1", "DATA": "10/02/2026", "Cidade": "Igaci", "Tipificação Geral": nature,
            "Solução da Ocorrência": solution, "Texto do Despachante": text, **extra}


@pytest.mark.parametrize(("text", "status"), [
    ("Lavrados os autos. A motocicleta foi recolhida ao CISP.", "apreendido"),
    ("Foi confeccionado o auto de retirada de circulação.  A moto estava sem licenciamento.", "apreendido"),
    ("O condutor foi liberado e o veículo recolhido ao pátio.", "apreendido"),
    ("A motocicleta foi recolhida por falta de licenciamento.", "apreendido"),
    ("A moto com escapamento adulterado foi apreendida.", "apreendido"),
    ("Consultado o chassi, a motocicleta possuía queixa de roubo/furto. Foi levada ao CISP.", "recuperado"),
    ("Os autores não foram localizados, mas a motocicleta foi recuperada e conduzida ao CISP.", "recuperado"),
    ("Houve o furto de uma motocicleta. Após buscas, o veículo foi encontrado abandonado.", "recuperado"),
    ("O veículo não foi recolhido por falta de meios.", "liberado"),
    ("Por falta de guincho para a remoção, a motocicleta foi liberada para condutor habilitado.", "liberado"),
    ("O veículo foi recolhido e depois liberado para o condutor habilitado.", "liberado"),
    ("O condutor e a motocicleta foram conduzidos ao CISP para lavratura do TCO.", "conferir"),
])
def test_status(text, status):
    assert vehicle_outcome(row(text))["status"] == status


@pytest.mark.parametrize("text", [
    "O escapamento foi recolhido e a motocicleta seguiu com o proprietário.",
    "O escapamento do veículo foi recolhido.",
    "O aparelho de som foi removido do veículo e permaneceu apreendido no CISP.",
    "Consultada a motocicleta, sem queixa de roubo ou furto.",
    "Vítima relata o roubo de sua motocicleta. Feitas buscas, nada foi localizado.",
    "Na abordagem ao veículo, o condutor possuía registro de roubo em sua ficha.",
    "A droga foi apreendida.",
])
def test_not_a_vehicle_seizure(text):
    outcome = vehicle_outcome(row(text))
    assert outcome is None or outcome["status"] not in {"recuperado", "apreendido"}


def test_already_recovered_tip_and_discarded_do_not_count():
    old = "A moto tinha queixa de furto. Verificado que já havia sido recuperada e o dono não retirou a queixa."
    assert vehicle_outcome(row(old)) is None
    tip = "Recebeu informações de que havia uma motocicleta com queixa de roubo no sítio."
    assert vehicle_outcome(row(tip))["status"] == "conferir"
    assert vehicle_outcome(row("A motocicleta foi apreendida.", solution="DUPLICIDADE DE OCORRÊNCIA")) is None


def test_reasons_quantity_and_copies():
    judicial = vehicle_outcome(row("Apoio ao oficial de justiça em busca e apreensão de um veículo. O bem foi apreendido."))
    assert (judicial["status"], judicial["kind"]) == ("apreendido", "Busca e apreensão judicial")
    text = "Foram abordados os condutores. As duas motocicletas foram apreendidas."
    copies = vehicle_outcome(row(text, **{"Texto para Divulgação": text + " Cop feito."}))
    assert (copies["quantity"], copies["type"]) == (2, "Motocicleta")
    forged = vehicle_outcome(row("A moto estava com chassi adulterado e foi apreendida."))
    assert forged["kind"] == "Adulteração ou receptação"
    # A versão do solicitante não prova o desfecho.
    assert vehicle_outcome({**row(""), "Atendimento Inicial": "Diz que a moto foi apreendida."}) is None


def test_labels_and_evidence():
    data = row("A motocicleta foi recolhida ao CISP.")
    assert vehicle_labels(data) == ["Veiculos", "Veiculo:apreendido"]
    raw = json.dumps(data)
    assert "motocicleta foi recolhida" in vehicle_evidence(raw)
    assert EVIDENCE_MARK not in vehicle_evidence(raw, with_text=False)


def test_store_analysis_and_online_copy_without_narrative(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    texts = ["A motocicleta foi recolhida ao CISP.", "A motocicleta possuía queixa de roubo.",
             "O veículo não foi recolhido por falta de meios.", "Patrulhamento sem alteração."]
    lines = ["Nº Ocorrência;DATA;Cidade;Tipificação Geral;Solução da Ocorrência;Texto do Despachante"]
    lines += [f"{number};10/02/2026;Igaci;ABORDAGEM A VEÍCULO;EXECUTADO;{text}" for number, text in enumerate(texts, 1)]
    store.import_file("ocorrencias", "sintetico.csv", "\n".join(lines).encode("utf-8"))
    summary = store.summary(2026)
    assert (summary["veiculos"], summary["veiculos_recuperados"]) == (2, 1)
    result = store.operational_analysis("Veiculos", 2026, "Igaci")
    assert result["total"] == 2
    assert result["vehicles"] == {"recovered": 1, "seized": 1, "total": 2}
    assert result["vehicle_monthly"] == [{"period": "2026-02", "recovered": 1, "seized": 1}]
    assert {item["status"]: item["total"] for item in result["outcomes"]} == {
        "recuperado": 1, "apreendido": 1, "liberado": 1, "conferir": 0}
    local = store.records("ocorrencias", indicator="Veiculo:apreendido")["items"][0]
    assert "motocicleta foi recolhida" in local["action_evidence"]
    online = build_snapshot(store, "teste")["evidence"]
    assert any(name.startswith("Veiculos|") for name in online)
    assert all("motocicleta foi recolhida" not in text for text in online.values())
