"""Casos parecidos por embeddings, com Ollama simulado e relatos sintéticos."""

import time

import pytest
from fastapi.testclient import TestClient
from test_imports import csv_bytes

from gtb.ai.ollama import OllamaUnavailable
from gtb.ai.similar import EmbeddingJob, suggested_embedding_model
from gtb.api import main
from gtb.db.store import Store

# Eixos sintéticos: moto/celular, arrombamento de casa, som alto.
AXES = (("moto", "celular", "dupla"), ("arromb", "residencia", "porta"), ("som", "festa", "volume"))


def vector(text: str) -> list[float]:
    text = text.lower()
    return [float(sum(word in text for word in axis)) + 0.01 for axis in AXES]


class FakeClient:
    host = "http://127.0.0.1:11434"

    def __init__(self, fail=None):
        self.fail = fail
        self.batches = []

    def embedding_models(self):
        return [{"name": "bge-m3:latest", "size": 1_200_000_000, "parameters": "567M"}]

    def embed(self, model, texts):
        if self.fail:
            raise self.fail
        self.batches.append(len(texts))
        return [vector(text) for text in texts]


def occurrence(number, day, city, nature, story, indicator="CVP"):
    return {"Número da ocorrência": number, "Data da ocorrência": day, "Cidade": city,
            "Natureza": nature, "Indicador criminal": indicator, "Relato": story}


def seed(store: Store) -> None:
    store.import_file("ocorrencias", "ocorrencias.csv", csv_bytes([
        occurrence("S-1", "01/11/2026", "Igaci", "Roubo a transeunte",
                   "Dupla em moto levou o celular da vítima na praça."),
        occurrence("S-2", "08/11/2026", "Igaci", "Roubo a transeunte",
                   "Dois homens numa moto tomaram o celular de um estudante; dupla fugiu."),
        occurrence("S-3", "15/11/2026", "Igaci", "Roubo a transeunte",
                   "Vítima teve o celular levado por dupla de moto em frente à escola."),
        occurrence("S-4", "10/11/2026", "Belém", "Roubo a transeunte",
                   "Dupla de moto levou celular de comerciante."),
        occurrence("S-5", "12/11/2026", "Igaci", "Furto a residência",
                   "Arrombaram a porta da residência e levaram a televisão."),
        occurrence("S-6", "13/11/2026", "Igaci", "Perturbação do sossego",
                   "Festa com som em volume alto durante a madrugada.", indicator=""),
        occurrence("S-7", "14/11/2026", "Igaci", "Roubo a transeunte", "Sem relato.", indicator="CVP"),
    ]))


def wait(job: EmbeddingJob) -> dict:
    for _ in range(3000):  # até 30 s: a máquina pode estar ocupada com o build
        if not job.running():
            return job.status()
        time.sleep(0.01)
    raise AssertionError("Indexação não terminou")


def indexed(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    client = FakeClient()
    job = EmbeddingJob(store, client_factory=lambda: client)
    job.start("bge-m3:latest")
    return store, client, job, wait(job)


def test_suggested_embedding_model_prefers_multilingual_bge():
    assert suggested_embedding_model([{"name": "nomic-embed-text:latest"},
                                      {"name": "bge-m3:latest"}]) == "bge-m3:latest"
    assert suggested_embedding_model([{"name": "outro:latest"}]) == "outro:latest"
    assert suggested_embedding_model([]) is None


def test_index_skips_short_narratives_saves_in_batches_and_resumes(tmp_path):
    store, client, _job, status = indexed(tmp_path)
    assert status["state"] == "done" and status["processed"] == 6  # S-7 sem relato útil
    assert client.batches == [6]
    assert store.ai_embedding_summary("bge-m3:latest") == {"indexed": 6}
    assert store.ai_embedding_candidates("bge-m3:latest", "relato-v1") == []
    # Outro modelo começa do zero; a mesma versão do registro não é refeita.
    assert len(store.ai_embedding_candidates("nomic-embed-text", "relato-v1")) == 6


def test_similar_cases_rank_by_modus_operandi_and_filter(tmp_path):
    store, _client, _job, _status = indexed(tmp_path)
    found = store.similar_cases(vector("dupla de moto levou celular"), "bge-m3:latest", limit=4)
    assert {item["occurrence"] for item in found} == {"S-1", "S-2", "S-3", "S-4"}
    assert found[0]["similarity"] > 0.9 and found[0]["narratives"]
    only_igaci = store.similar_cases(vector("moto celular"), "bge-m3:latest", city="Igaci", limit=3)
    assert {item["occurrence"] for item in only_igaci} == {"S-1", "S-2", "S-3"}
    key = next(item["natural_key"] for item in found if item["occurrence"] == "S-1")
    neighbours = store.similar_cases(store.record_embedding("ocorrencias", key, "bge-m3:latest"),
                                     "bge-m3:latest", exclude=("ocorrencias", key), limit=3)
    assert "S-1" not in {item["occurrence"] for item in neighbours}
    with pytest.raises(ValueError):
        store.similar_cases([1.0, 0, 0], "bge-m3:latest", source="armas")


def test_series_groups_similar_cvp_in_same_city_and_window(tmp_path):
    store, _client, _job, _status = indexed(tmp_path)
    series = store.similar_series("bge-m3:latest", reference_end="2026-11-30")
    assert len(series) == 1
    group = series[0]
    assert group["municipality"] == "Igaci"
    assert [case["occurrence"] for case in group["cases"]] == ["S-1", "S-2", "S-3"]
    assert (group["start"], group["end"]) == ("2026-11-01", "2026-11-15")
    # Belém fica de fora (outro município); furto e sossego não se parecem.
    assert store.similar_series("bge-m3:latest", reference_end="2026-11-30", minimum=4) == []


def test_reimported_record_drops_its_old_vector(tmp_path):
    store, _client, _job, _status = indexed(tmp_path)
    store.import_file("ocorrencias", "revisao.csv", csv_bytes([
        occurrence("S-1", "01/11/2026", "Igaci", "Roubo a transeunte",
                   "Relato corrigido: dupla de moto levou o celular e a bolsa."),
    ]))
    pending = store.ai_embedding_candidates("bge-m3:latest", "relato-v1")
    assert [item["natural_key"].split("|")[1] for item in pending] == ["s1"]
    assert store.ai_embedding_summary("bge-m3:latest") == {"indexed": 5}


def test_job_stops_when_ollama_goes_away(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    job = EmbeddingJob(store, client_factory=lambda: FakeClient(fail=OllamaUnavailable("fora")))
    job.start("bge-m3:latest")
    assert wait(job)["state"] == "error"
    assert store.ai_embedding_summary("bge-m3:latest") == {"indexed": 0}


def test_similar_routes_are_admin_only_and_blocked_in_demo(tmp_path, monkeypatch):
    store = Store(tmp_path / "gtb.duckdb")
    seed(store)
    client = FakeClient()
    job = EmbeddingJob(store, client_factory=lambda: client)
    monkeypatch.setattr(main, "store", store)
    monkeypatch.setattr(main, "ollama_client", lambda: client)
    monkeypatch.setattr(main, "embedding_job", job)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}
    assert api.get("/ai/similar/status", headers=headers).json()["model"] == "bge-m3:latest"
    assert api.post("/ai/similar/index", headers=headers, json={}).status_code == 200
    wait(job)
    found = api.post("/ai/similar/search", headers=headers,
                     json={"text": "dupla de moto levou celular", "city": "Igaci", "limit": 2}).json()
    assert len(found["items"]) == 2
    assert api.post("/ai/similar/search", headers=headers, json={"text": "oi"}).status_code == 422
    key = found["items"][0]["natural_key"]
    assert api.get(f"/ai/similar/records/ocorrencias/{key}", headers=headers).status_code == 200
    assert api.get("/ai/similar/records/ocorrencias/inexistente", headers=headers).status_code == 404
    assert api.get("/ai/similar/series", headers=headers).status_code == 200
    assert api.get("/ai/similar/series?threshold=2", headers=headers).status_code == 422
    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.get("/ai/similar/status").status_code == 403
