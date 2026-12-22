"""Motor de IA local com Ollama simulado e relatos sintéticos."""

import time

import pytest
from fastapi.testclient import TestClient
from test_imports import cad, csv_bytes

from gtb.ai.narratives import PROMPT_VERSION, NarrativeJob, classify_narrative, evidence_in_text
from gtb.ai.ollama import OllamaClient, OllamaError, OllamaUnavailable, local_host, suggested_model
from gtb.api import main
from gtb.db.store import Store


class FakeClient:
    """Responde por palavra-chave, como um modelo que entende negação melhor que a regex."""

    host = "http://127.0.0.1:11434"

    def __init__(self, answers=None, fail=None):
        self.answers = answers or {}
        self.fail = fail
        self.calls = 0

    def version(self):
        return "0.0-teste"

    def models(self):
        return [{"name": "modelo-teste:4b", "size": 3_000_000_000, "parameters": "4B",
                 "thinking": False}]

    def chat_json(self, model, system, user, schema):
        self.calls += 1
        if self.fail:
            raise self.fail
        for term, answer in self.answers.items():
            if term in user:
                return answer
        return {"meio": "Não identificado", "confianca": 0.4, "evidencia": ""}


AGREE_AND_DISAGREE = {
    "disparos": {"meio": "Arma de fogo", "confianca": 0.97, "evidencia": "disparos de arma de fogo"},
    "pauladas": {"meio": "Outros meios", "confianca": 0.9, "evidencia": "agredida a pauladas"},
}


def wait(job: NarrativeJob) -> dict:
    for _ in range(200):
        if not job.running():
            return job.status()
        time.sleep(0.01)
    raise AssertionError("Classificação não terminou")


def seed(store: Store) -> None:
    store.import_file("mvi_cad", "cad.csv", csv_bytes([
        # Regra e IA concordam.
        cad(**{"Instrumento empregado": "",
               "Relato": "A vítima foi alvejada por disparos de arma de fogo em via pública."}),
        # Caso em que o teste força a IA a discordar da regra.
        cad(**{"Número da ocorrência": "CAD-002", "Nº NIC": "NIC-222", "Instrumento empregado": "",
               "Relato": "Vítima agredida a pauladas pelo vizinho após discussão."}),
        # Meio em coluna própria: a IA não precisa ler.
        cad(**{"Número da ocorrência": "CAD-003", "Nº NIC": "NIC-333",
               "Instrumento empregado": "Faca", "Relato": "Discussão em bar terminou em morte."}),
        # Relato curto demais.
        cad(**{"Número da ocorrência": "CAD-004", "Nº NIC": "NIC-444", "Instrumento empregado": "",
               "Relato": "Sem dados."}),
    ]))


def test_only_loopback_hosts_are_accepted():
    assert local_host("http://127.0.0.1:11434/") == "http://127.0.0.1:11434"
    assert local_host("http://localhost:11434") == "http://localhost:11434"
    for host in ("http://192.168.0.10:11434", "https://127.0.0.1:11434",
                 "http://ollama.example.com", "http://127.0.0.1:11434/api"):
        with pytest.raises(ValueError):
            local_host(host)


def test_unreachable_ollama_is_reported_as_unavailable():
    with pytest.raises(OllamaUnavailable):
        OllamaClient("http://127.0.0.1:9", timeout=1).models()


def test_suggested_model_prefers_largest_comfortable_model():
    models = [{"name": "grande", "size": 8 * 1024 ** 3}, {"name": "medio", "size": 3 * 1024 ** 3},
              {"name": "pequeno", "size": 1 * 1024 ** 3}]
    assert suggested_model(models) == "medio"
    assert suggested_model([{"name": "grande", "size": 8 * 1024 ** 3}]) == "grande"
    assert suggested_model([]) is None


def test_invented_evidence_lowers_confidence():
    text = "A vítima foi atingida por golpes de faca na residência."
    assert evidence_in_text("golpes de FACA", text)
    assert not evidence_in_text("disparos de pistola", text)
    client = FakeClient({"Relato": {"meio": "Arma de fogo", "confianca": 0.95,
                                    "evidencia": "disparos de pistola"}})
    result = classify_narrative(client, "m", text)
    assert result.instrument == "Arma de fogo"
    assert not result.evidence_found
    assert result.confidence == 0.3
    with pytest.raises(OllamaError):
        classify_narrative(FakeClient({"Relato": {"meio": "Veneno", "confianca": 1,
                                                  "evidencia": ""}}), "m", text)


def test_job_keeps_rules_and_queues_only_disagreements(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    candidates = store.ai_narrative_candidates("modelo-teste:4b", PROMPT_VERSION)
    assert [item["natural_key"].split("|")[1] for item in candidates] == ["cad001", "cad002"]
    client = FakeClient(AGREE_AND_DISAGREE)
    # A regra não reconhece "pauladas" no plural; a IA aponta "Outros meios".
    assert candidates[1]["rule_instrument"] == "Não identificado"
    job = NarrativeJob(store, client_factory=lambda: client)
    job.start("modelo-teste:4b")
    status = wait(job)
    assert status["state"] == "done"
    assert (status["processed"], status["agreements"], status["disagreements"]) == (2, 1, 1)
    # Já lidos não voltam para a fila do mesmo modelo.
    assert store.ai_narrative_candidates("modelo-teste:4b", PROMPT_VERSION) == []
    assert store.ai_narrative_summary() == {"classified": 2, "agreements": 1, "pending": 1,
                                            "reviewed": 0}
    # A sugestão da IA sozinha não altera o indicador.
    before = store.mvi_analysis("mvi_cad")["instruments"]
    assert {"name": "Não identificado", "total": 2} in before  # CAD-002 e CAD-004

    queue = store.ai_narrative_reviews()
    assert queue["total"] == 1
    case = queue["items"][0]
    assert (case["rule_instrument"], case["ai_instrument"]) == ("Não identificado", "Outros meios")
    assert case["evidence_found"] and case["narratives"]

    store.review_narrative_instrument(case["source"], case["natural_key"], case["row_hash"],
                                      "Outros meios", "analista")
    after = store.mvi_analysis("mvi_cad")["instruments"]
    assert {"name": "Outros meios", "total": 1} in after
    assert {"name": "Não identificado", "total": 1} in after
    records = store.records("mvi_cad", 1, 20)["items"]
    assert {item["occurrence"]: item["instrument"] for item in records}["CAD-002"] == "Outros meios"
    assert store.ai_narrative_reviews(status="reviewed")["items"][0]["decision"] == "Outros meios"

    # Reabrir devolve o valor da regra.
    store.review_narrative_instrument(case["source"], case["natural_key"], case["row_hash"],
                                      None, "analista")
    assert store.mvi_analysis("mvi_cad")["instruments"] == before
    with pytest.raises(ValueError):
        store.review_narrative_instrument(case["source"], case["natural_key"], "outro-hash",
                                          "Outros meios", "analista")
    with pytest.raises(ValueError):
        store.review_narrative_instrument(case["source"], case["natural_key"], case["row_hash"],
                                          "Veneno", "analista")


def test_job_stops_when_ollama_goes_away(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    client = FakeClient(fail=OllamaUnavailable("fora"))
    job = NarrativeJob(store, client_factory=lambda: client)
    job.start("modelo-teste:4b")
    status = wait(job)
    assert status["state"] == "error"
    assert client.calls == 1
    assert store.ai_narrative_summary()["classified"] == 0


def test_ai_routes_are_admin_only_and_blocked_in_demo(tmp_path, monkeypatch):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    client = FakeClient(AGREE_AND_DISAGREE)
    monkeypatch.setattr(main, "store", store)
    monkeypatch.setattr(main, "ollama_client", lambda: client)
    job = NarrativeJob(store, client_factory=lambda: client)
    monkeypatch.setattr(main, "narrative_job", job)
    monkeypatch.setattr(main.cloud_sync, "start", lambda: None)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}

    status = api.get("/ai/status", headers=headers).json()
    assert status["available"] and status["model"] == "modelo-teste:4b"
    assert api.post("/ai/settings", headers=headers, json={"model": "inexistente"}).status_code == 422
    assert api.post("/ai/settings", headers=headers, json={"model": "modelo-teste:4b"}).status_code == 200
    assert api.post("/ai/narratives/classify", headers=headers, json={"limit": 0}).status_code == 422
    assert api.post("/ai/narratives/classify", headers=headers, json={}).status_code == 200
    wait(job)
    queue = api.get("/ai/narratives/reviews", headers=headers).json()
    assert queue["total"] == 1
    item = queue["items"][0]
    saved = api.post(f"/ai/narratives/reviews/{item['source']}/{item['natural_key']}",
                     headers=headers, json={"row_hash": item["row_hash"], "instrument": "Outros meios"})
    assert saved.status_code == 200

    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.get("/ai/status").status_code == 403
