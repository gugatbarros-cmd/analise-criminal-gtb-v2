"""Indexação dos relatos em vetores (embeddings) para achar casos parecidos.

Os vetores ficam só no banco local; não entram na sincronização online. A
semelhança aponta onde olhar e não substitui a leitura dos registros.
"""

import threading
from datetime import UTC, datetime

from gtb.ai.ollama import OllamaClient, OllamaError, OllamaUnavailable

# Mude ao alterar o texto indexado (embedding_text): força nova indexação.
EMBEDDING_VERSION = "relato-v1"
PREFERRED_MODELS = ("bge-m3", "nomic-embed-text", "mxbai-embed-large")
BATCH = 8


def suggested_embedding_model(models: list[dict]) -> str | None:
    names = [model["name"] for model in models]
    for preferred in PREFERRED_MODELS:
        for name in names:
            if name == preferred or name.startswith(preferred + ":"):
                return name
    return names[0] if names else None


class EmbeddingJob:
    """Indexa em lotes pequenos e salva a cada lote, para poder interromper e retomar."""

    def __init__(self, store, client_factory=OllamaClient):
        self.store = store
        self.client_factory = client_factory
        self.lock = threading.Lock()
        self.cancel_event = threading.Event()
        self.worker: threading.Thread | None = None
        self._status = {"state": "idle", "message": "Nenhuma indexação em andamento.", "model": None,
                        "processed": 0, "total": 0, "failures": 0, "started_at": None,
                        "finished_at": None}

    def running(self) -> bool:
        with self.lock:
            return self.worker is not None and self.worker.is_alive()

    def status(self) -> dict:
        with self.lock:
            return dict(self._status)

    def _update(self, **changes) -> None:
        with self.lock:
            self._status.update(changes)

    def start(self, model: str, limit: int | None = None) -> dict:
        with self.lock:
            if self.worker is not None and self.worker.is_alive():
                raise RuntimeError("Já existe uma indexação em andamento.")
            candidates = self.store.ai_embedding_candidates(model, EMBEDDING_VERSION)
            if limit:
                candidates = candidates[:limit]
            self.cancel_event.clear()
            self._status = {"state": "running", "model": model, "processed": 0,
                            "total": len(candidates), "failures": 0,
                            "started_at": datetime.now(UTC).isoformat(), "finished_at": None,
                            "message": (f"Indexando {len(candidates)} relato(s) com {model}."
                                        if candidates else "Todos os relatos já estão indexados.")}
            self.worker = threading.Thread(target=self._run, args=(model, candidates),
                                           name="gtb-ai-embeddings", daemon=True)
            self.worker.start()
            return dict(self._status)

    def cancel(self) -> dict:
        self.cancel_event.set()
        return self.status()

    def _run(self, model: str, candidates: list[dict]) -> None:
        client = self.client_factory()
        processed = failures = 0
        state, message = "done", "Indexação concluída."
        for index in range(0, len(candidates), BATCH):
            if self.cancel_event.is_set():
                state, message = "cancelled", "Indexação interrompida; o que já foi indexado ficou salvo."
                break
            batch = candidates[index:index + BATCH]
            try:
                vectors = client.embed(model, [item["text"] for item in batch])
            except OllamaUnavailable:
                state, message = "error", "O Ollama parou de responder. Abra o Ollama e continue."
                break
            except OllamaError as error:
                if "not found" in str(error).lower():
                    state, message = "error", f"O modelo {model} não está instalado no Ollama."
                    break
                failures += len(batch)
                processed += len(batch)
                self._update(processed=processed, failures=failures)
                continue
            self.store.save_embeddings(batch, vectors, model, EMBEDDING_VERSION)
            processed += len(batch)
            self._update(processed=processed, failures=failures)
        if state == "done" and failures:
            message = f"Indexação concluída; {failures} relato(s) falharam e serão tentados de novo."
        self._update(state=state, message=message, processed=processed, failures=failures,
                     finished_at=datetime.now(UTC).isoformat())
