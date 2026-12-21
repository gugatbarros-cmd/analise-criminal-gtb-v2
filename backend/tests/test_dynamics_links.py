"""Motivação, marcadores do NEAC, vínculos e risco doméstico com dados sintéticos."""

import time
from datetime import date

from fastapi.testclient import TestClient
from test_imports import csv_bytes, neac

from gtb.ai.motives import MotiveJob, read_motive
from gtb.api import main
from gtb.db.store import Store
from gtb.indicators.dynamics import chosen_motive, neac_markers, rule_motive
from gtb.indicators.links import (
    address_key,
    domestic_risk,
    person_key,
    prior_contacts,
    recurring_places,
    risk_factors,
    severity,
)
from gtb.indicators.rules import mvi_instrument
from gtb.insights import insights_dataset


class FakeClient:
    host = "http://127.0.0.1:11434"

    def __init__(self, answers):
        self.answers = answers

    def models(self):
        return [{"name": "modelo-teste:4b", "size": 3_000_000_000, "parameters": "4B", "thinking": False}]

    def chat_json(self, model, system, user, schema):
        for term, answer in self.answers.items():
            if term in user:
                return answer
        return {"motivacao": "Não identificada", "autores": "Não informado", "motocicleta": False,
                "confianca": 0.3, "evidencia": ""}


def attempt(number, day, story, city="Igaci"):
    return {"Número da ocorrência": number, "Data da ocorrência": day, "Cidade": city,
            "Natureza": "Tentativa de homicídio", "Indicador criminal": "Tentativa de homicídio", "Relato": story}


def test_rules_markers_and_priority():
    assert mvi_instrument("BRANCA") == "Arma branca" and mvi_instrument("Casa branca") == "Não identificado"
    assert rule_motive(["Vítima foi morta após discussão em um bar."]) == "Desentendimento ou rixa"
    assert rule_motive(["O autor, ex-companheiro da vítima, não aceitava a separação."]) == "Passional ou doméstica"
    assert rule_motive(["Disputa por ponto de tráfico no bairro."]) == "Drogas ou facção"
    assert rule_motive(["Não houve discussão; autor desconhecido."]) == "Não identificada"
    assert neac_markers({"Ambiente": "VIAS OU LOCAIS PÚBLICOS", "Vítima Antecedente": "Organização Criminosa"}) == [
        "Via pública", "Antecedente: Organização Criminosa"]
    assert neac_markers({"Ambiente": "SEM INFORMAÇÕES", "Vítima Antecedente": "NI"}) == []
    # Decisão humana > IA comprovada > regra; IA sem trecho comprovado ou com baixa confiança não vale.
    assert chosen_motive("Não identificada", ("Patrimonial", 0.9, True), "Drogas ou facção") == "Drogas ou facção"
    assert chosen_motive("Não identificada", ("Patrimonial", 0.9, True), None) == "Patrimonial"
    assert chosen_motive("Desentendimento ou rixa", ("Patrimonial", 0.9, False), None) == "Desentendimento ou rixa"
    assert chosen_motive("Desentendimento ou rixa", ("Patrimonial", 0.5, True), None) == "Desentendimento ou rixa"


def test_neac_columns_become_tags_without_personal_data(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    store.import_file("mvi_neac", "neac.csv", csv_bytes([neac(**{
        "Instrumento": "BRANCA", "Ambiente": "CASA OU IMEDIAÇÕES", "Vítima Antecedente": "Desentendimento",
        "Nome Vítima": "PESSOA-SINTETICA-NEAC"})]))
    data = insights_dataset(store)
    row = next(item for item in data["rows"] if item["source"] == "mvi_neac")
    assert {"Arma branca", "Residência", "Antecedente: Desentendimento", "Motivação: Não identificada"} <= set(row["tags"])
    assert "PESSOA-SINTETICA-NEAC" not in str(data)


def test_motive_reading_requires_literal_evidence():
    story = "O autor efetuou disparos após uma discussão por dívida de drogas."
    good = read_motive(FakeClient({"dívida": {"motivacao": "Drogas ou facção", "autores": "Um", "motocicleta": False,
                                             "confianca": 0.9, "evidencia": "dívida de drogas"}}), "m", story)
    assert good.evidence_found and good.confidence == 0.9
    invented = read_motive(FakeClient({"dívida": {"motivacao": "Vingança ou execução", "autores": "Dois ou mais",
                                                 "motocicleta": True, "confianca": 0.95, "evidencia": "jurado de morte"}}), "m", story)
    assert not invented.evidence_found and invented.confidence <= 0.3


def test_motive_job_review_and_routes(tmp_path, monkeypatch):
    store = Store(tmp_path / "gtb.duckdb")
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        attempt("T-1", "01/11/2026", "Vítima atingida por disparos; segundo testemunhas devia ao autor pela compra de entorpecentes."),
        attempt("T-2", "03/11/2026", "Após discussão em um bar, o autor golpeou a vítima com faca."),
    ]))
    client = FakeClient({"entorpecentes": {"motivacao": "Drogas ou facção", "autores": "Um", "motocicleta": True,
                                           "confianca": 0.92, "evidencia": "devia ao autor pela compra de entorpecentes"},
                         "bar": {"motivacao": "Desentendimento ou rixa", "autores": "Um", "motocicleta": False,
                                 "confianca": 0.9, "evidencia": "Após discussão em um bar"}})
    job = MotiveJob(store, client_factory=lambda: client)
    monkeypatch.setattr(main, "store", store)
    monkeypatch.setattr(main, "motive_job", job)
    monkeypatch.setattr(main, "ollama_client", lambda: client)
    monkeypatch.setattr(main.cloud_sync, "start", lambda: None)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}
    assert api.get("/ai/motives/status", headers=headers).json()["summary"]["scope"] == 2
    assert api.post("/ai/motives/classify", headers=headers, json={}).status_code == 200
    for _ in range(200):
        if not job.running():
            break
        time.sleep(0.01)
    summary = api.get("/ai/motives/status", headers=headers).json()["summary"]
    assert summary["classified"] == 2 and summary["identified"] == 2
    # A regra não reconhece "entorpecentes" no T-1: só ele diverge e vai para conferência.
    queue = api.get("/ai/motives/reviews", headers=headers).json()
    assert queue["total"] == 1 and queue["items"][0]["ai_motive"] == "Drogas ou facção"
    tags = {tag for row in insights_dataset(store)["rows"] for tag in row["tags"]}
    assert {"Motivação: Drogas ou facção", "Motivação: Desentendimento ou rixa"} <= tags
    item = queue["items"][0]
    assert api.post(f"/ai/motives/reviews/{item['source']}/{item['natural_key']}", headers=headers,
                    json={"row_hash": item["row_hash"], "motive": "Inventada"}).status_code == 409
    assert api.post(f"/ai/motives/reviews/{item['source']}/{item['natural_key']}", headers=headers,
                    json={"row_hash": item["row_hash"], "motive": "Vingança ou execução"}).status_code == 200
    tags = {tag for row in insights_dataset(store)["rows"] for tag in row["tags"]}
    assert "Motivação: Vingança ou execução" in tags and "Motivação: Drogas ou facção" not in tags
    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.get("/links/analysis").status_code == 403 and api.get("/domestic/risk").status_code == 403


def occurrence(number, day, nature, story="", **fields):
    return {"occurrence": number, "date": day, "city": "Igaci", "nature": nature, "indicators": ["Doméstica"],
            "protective": "FISCALIZ" in nature.upper() and "DESCUMPRIMENTO" not in nature.upper(),
            "fields": {"Logradouro": "Rua das Flores Sintética", "Nº": "10", "Bairro": "Centro",
                       "Nome do Solicitante": "Ana Sintética Souza", "Telefone do Solicitante": "(82) 99999-1234",
                       "Relato": story} | fields}


def test_domestic_risk_groups_scores_and_escalation():
    records = [
        occurrence("D-1", date(2026, 8, 1), "AMEAÇA", "Autor ameaçou de matar a vítima, estava embriagado."),
        occurrence("D-2", date(2026, 10, 5), "LESÃO CORPORAL", "Agressão com faca na frente dos filhos menores."),
        occurrence("D-3", date(2026, 11, 1), "APOIO AO JUDICIÁRIO/FISCALIZAÇÃO DE MEDIDA PROTETIVA"),
        occurrence("D-4", date(2026, 12, 1), "TENTATIVA DE FEMINICIDIO", "Ex-companheiro descumpriu a medida e tentou esganar a vítima.",
                    Logradouro="Outra Rua Sintética", Nº="55"),  # mesmo telefone e solicitante
        occurrence("D-5", date(2026, 3, 1), "INJÚRIA", "Discussão verbal.", **{
            "Logradouro": "Rua Distante Sintética", "Nº": "7", "Nome do Solicitante": "Outra Pessoa Sintética",
            "Telefone do Solicitante": "(82) 98888-0000"}),
    ]
    result = domestic_risk(records, date(2026, 12, 10))
    top = result["cases"][0]
    assert top["occurrences"] == 3 and top["escalation"] and top["protective"] and top["recent"] and top["level"] == "alto"
    assert {"Ameaça de morte", "Estrangulamento ou sufocação", "Arma branca", "Crianças presentes"} <= set(top["factors"])
    assert result["total"] == 1  # caso isolado e de baixo risco não entra na lista
    assert severity("TENTATIVA DE FEMINICIDIO") > severity("LESÃO CORPORAL") > severity("AMEAÇA")
    assert risk_factors(["Não há relato de arma."]) == []


def test_institutional_keys_do_not_merge_cases():
    shared = {"Nome do Solicitante": "Delegacia Sintetica Plantao", "Telefone do Solicitante": "190"}
    records = [occurrence(f"I-{index}", date(2026, 1, 1 + index), "AMEAÇA", "Ameaça.",
                          **shared, Logradouro=f"Rua Sintética Número {index}", Nº=str(index + 1))
               for index in range(20)]
    assert domestic_risk(records, date(2026, 2, 1))["total"] == 0


def test_links_find_prior_contacts_and_recurring_places():
    assert person_key("Maria") == "" and person_key("NÃO INFORMADO") == "" and person_key("José da Silva") == "jose da silva"
    assert address_key({"Logradouro": "Zona Rural", "Nº": "1"}, "Igaci") == ""
    victims = [{"source": "mvi_neac", "natural_key": "N1", "victim": "João Sintético Pereira", "date": date(2026, 6, 1),
                "city": "Igaci", "category": "Homicídio doloso"}]
    occurrences = [
        {"occurrence": "O-1", "date": date(2026, 2, 1), "city": "Igaci", "nature": "AMEAÇA",
         "fields": {"Nome do Solicitante": "JOÃO SINTÉTICO PEREIRA"}},
        {"occurrence": "O-2", "date": date(2026, 4, 1), "city": "Igaci", "nature": "LESÃO CORPORAL",
         "fields": {"Relato": "A vítima João Sintético Pereira foi agredida a pauladas."}},
        {"occurrence": "O-3", "date": date(2026, 7, 1), "city": "Igaci", "nature": "AMEAÇA",
         "fields": {"Nome do Solicitante": "João Sintético Pereira"}},  # depois da morte: ignorada
    ]
    found = prior_contacts(victims, occurrences)
    assert len(found) == 1 and [item["occurrence"] for item in found[0]["contacts"]] == ["O-1", "O-2"]
    place = {"Logradouro": "Rua do Comércio Sintética", "Nº": "100", "Bairro": "Centro"}
    repeated = [{"occurrence": f"P-{index}", "date": date(2026, 5, index + 1), "city": "Igaci",
                 "nature": nature, "fields": place} for index, nature in enumerate(["TRÁFICO DE DROGAS", "DISPARO DE ARMA DE FOGO", "ROUBO"])]
    repeated.append({"occurrence": "P-9", "date": date(2026, 5, 9), "city": "Igaci", "nature": "AMEAÇA",
                     "fields": {"Ocorrência Vinculada a": "P-0"}})
    places = recurring_places(repeated, date(2026, 6, 1))
    assert places[0]["occurrences"] == 4 and places[0]["address"].startswith("Rua do Comércio Sintética")
