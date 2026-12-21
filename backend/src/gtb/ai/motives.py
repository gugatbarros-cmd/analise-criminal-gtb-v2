"""Motivação provável e dinâmica nos relatos de MVI e tentativas, com modelo local.

Igual ao meio empregado: a IA sugere, a regra continua valendo, e só a decisão do
analista ou uma leitura comprovada por trecho literal do relato muda o indicador.
"""

import threading
from dataclasses import dataclass
from datetime import UTC, datetime

from gtb.ai.narratives import MAX_EVIDENCE_CHARS, MAX_NARRATIVE_CHARS, evidence_in_text
from gtb.ai.ollama import OllamaClient, OllamaError, OllamaUnavailable
from gtb.indicators.dynamics import MOTIVES

PROMPT_VERSION = "motivo-v1"
AUTHORS = ("Um", "Dois ou mais", "Não informado")

SYSTEM_PROMPT = """Você é analista criminal e lê relatos policiais de homicídios, \
feminicídios, latrocínios e tentativas, em português do Brasil. Responda somente com JSON.

"motivacao" (escolha uma):
- "Drogas ou facção": tráfico, dívida de droga, disputa de ponto, facção ou organização criminosa.
- "Desentendimento ou rixa": discussão, briga, desavença entre conhecidos, confusão em bar ou festa.
- "Passional ou doméstica": companheiro(a), ex, ciúme, fim de relacionamento, violência doméstica.
- "Patrimonial": roubo, assalto, latrocínio.
- "Vingança ou execução": acerto de contas, ameaça anterior de morte, execução planejada.
- "Não identificada": o relato não indica a motivação.

"autores": "Um", "Dois ou mais" ou "Não informado".
"motocicleta": true só se o relato disser que os autores usavam moto.

Regras:
1. Use só o que está escrito. Suposições ("possivelmente", "suspeita de") não bastam.
2. Na dúvida, "Não identificada".
3. "evidencia" é um trecho COPIADO LITERALMENTE do relato (até 200 caracteres) que comprova \
a motivação; vazio para "Não identificada".
4. "confianca" de 0 a 1; 0.9 ou mais só quando o relato é explícito."""

SCHEMA = {
    "type": "object",
    "properties": {
        "motivacao": {"type": "string", "enum": list(MOTIVES)},
        "autores": {"type": "string", "enum": list(AUTHORS)},
        "motocicleta": {"type": "boolean"},
        "confianca": {"type": "number", "minimum": 0, "maximum": 1},
        "evidencia": {"type": "string"},
    },
    "required": ["motivacao", "autores", "motocicleta", "confianca", "evidencia"],
}


@dataclass(frozen=True)
class MotiveReading:
    motive: str
    authors: str
    motorcycle: bool
    confidence: float
    evidence: str
    evidence_found: bool


def read_motive(client: OllamaClient, model: str, text: str) -> MotiveReading:
    narrative = text.strip()[:MAX_NARRATIVE_CHARS]
    reply = client.chat_json(model, SYSTEM_PROMPT, f"Relato:\n<<<\n{narrative}\n>>>", SCHEMA)
    motive = reply.get("motivacao")
    if motive not in MOTIVES:
        raise OllamaError("O modelo devolveu uma motivação fora das categorias.")
    authors = reply.get("autores") if reply.get("autores") in AUTHORS else "Não informado"
    try:
        confidence = min(max(float(reply.get("confianca", 0)), 0.0), 1.0)
    except (TypeError, ValueError):
        confidence = 0.0
    evidence = " ".join(str(reply.get("evidencia") or "").split())[:MAX_EVIDENCE_CHARS]
    found = motive == "Não identificada" or evidence_in_text(evidence, narrative)
    return MotiveReading(motive, authors, bool(reply.get("motocicleta")),
                         confidence if found else min(confidence, 0.3), evidence, found)


class MotiveJob:
    """Lê os relatos em segundo plano, salvando caso a caso para poder retomar."""

    def __init__(self, store, client_factory=OllamaClient):
        self.store = store
        self.client_factory = client_factory
        self.lock = threading.Lock()
        self.cancel_event = threading.Event()
        self.worker: threading.Thread | None = None
        self._status = {"state": "idle", "message": "Nenhuma leitura de motivação em andamento.",
                        "model": None, "processed": 0, "total": 0, "failures": 0,
                        "started_at": None, "finished_at": None}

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
                raise RuntimeError("Já existe uma leitura de motivação em andamento.")
            candidates = self.store.ai_motive_candidates(model, PROMPT_VERSION)
            if limit:
                candidates = candidates[:limit]
            self.cancel_event.clear()
            self._status = {"state": "running", "model": model, "processed": 0,
                            "total": len(candidates), "failures": 0,
                            "started_at": datetime.now(UTC).isoformat(), "finished_at": None,
                            "message": (f"Lendo a motivação de {len(candidates)} relato(s) com {model}."
                                        if candidates else "Nenhum relato novo para ler.")}
            self.worker = threading.Thread(target=self._run, args=(model, candidates),
                                           name="gtb-ai-motives", daemon=True)
            self.worker.start()
            return dict(self._status)

    def cancel(self) -> dict:
        self.cancel_event.set()
        return self.status()

    def _run(self, model: str, candidates: list[dict]) -> None:
        client = self.client_factory()
        processed = failures = 0
        state, message = "done", "Leitura de motivação concluída."
        for candidate in candidates:
            if self.cancel_event.is_set():
                state, message = "cancelled", "Leitura interrompida; o que já foi lido ficou salvo."
                break
            try:
                reading = read_motive(client, model, candidate["text"])
            except OllamaUnavailable:
                state, message = "error", "O Ollama parou de responder. Abra o Ollama e continue."
                break
            except OllamaError as error:
                if "not found" in str(error).lower():
                    state, message = "error", f"O modelo {model} não está instalado no Ollama."
                    break
                failures += 1
                processed += 1
                self._update(processed=processed, failures=failures)
                continue
            self.store.save_ai_motive(candidate, model, PROMPT_VERSION, reading)
            processed += 1
            self._update(processed=processed, failures=failures)
        if state == "done" and failures:
            message = (f"Leitura concluída; {failures} relato(s) sem resposta válida serão "
                       "tentados de novo na próxima execução.")
        self._update(state=state, message=message, finished_at=datetime.now(UTC).isoformat(),
                     processed=processed, failures=failures)
