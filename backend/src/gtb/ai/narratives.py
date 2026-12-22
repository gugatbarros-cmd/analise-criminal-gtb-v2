"""Classificação do meio empregado nos relatos de MVI com um modelo local.

A IA roda ao lado das regras atuais (regex). Quando as duas concordam, nada
muda. Quando discordam, o caso vai para conferência humana e só a decisão do
analista altera os indicadores.
"""

import re
import threading
from dataclasses import dataclass
from datetime import UTC, datetime

from gtb.ai.ollama import OllamaClient, OllamaError, OllamaUnavailable
from gtb.indicators.rules import plain

# Mude ao alterar o texto das instruções: força nova classificação dos relatos.
PROMPT_VERSION = "meio-v2"
INSTRUMENTS = ("Arma de fogo", "Arma branca", "Outros meios", "Não identificado")
MAX_NARRATIVE_CHARS = 6000
MAX_EVIDENCE_CHARS = 300

SYSTEM_PROMPT = """Você é analista criminal e classifica o MEIO EMPREGADO contra a vítima \
em relatos policiais de mortes violentas e de tentativas de homicídio, em português do Brasil. Responda somente com JSON.

Categorias de "meio":
- "Arma de fogo": disparos, tiros, PAF, baleado, alvejado, pistola, revólver, espingarda, fuzil.
- "Arma branca": faca, facão, peixeira, canivete, golpes de faca, esfaqueado, perfurocortante, foice.
- "Outros meios": pauladas, pedradas, espancamento, socos e chutes, asfixia, estrangulamento, \
enforcamento, objeto contundente, atropelamento intencional, fogo, veneno, explosivo.
- "Não identificado": o relato não diz qual meio feriu, tentou matar ou matou a vítima.

Regras:
1. Considere apenas o meio usado contra a vítima. Ignore armas só portadas, apreendidas, \
encontradas depois ou usadas pela polícia.
2. Ignore menções negadas ou hipotéticas ("não houve disparos", "possível", "suspeita de", \
"a confirmar").
3. Se houver mais de um meio, escolha o que causou a lesão principal ou a morte.
4. Na dúvida, use "Não identificado". Não invente fatos ausentes do relato.
5. "evidencia" é um trecho COPIADO LITERALMENTE do relato, com até 200 caracteres, que \
comprova o meio. Para "Não identificado", deixe "evidencia" vazia.
6. "confianca" vai de 0 a 1: 0.9 ou mais só quando o relato é explícito."""

SCHEMA = {
    "type": "object",
    "properties": {
        "meio": {"type": "string", "enum": list(INSTRUMENTS)},
        "confianca": {"type": "number", "minimum": 0, "maximum": 1},
        "evidencia": {"type": "string"},
    },
    "required": ["meio", "confianca", "evidencia"],
}


@dataclass(frozen=True)
class Classification:
    instrument: str
    confidence: float
    evidence: str
    evidence_found: bool


def _compact(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", plain(value)).strip()


def evidence_in_text(evidence: str, text: str) -> bool:
    """Confere se o trecho citado existe no relato; protege contra citação inventada."""
    quote = _compact(evidence)
    return len(quote) >= 4 and quote in _compact(text)


def classify_narrative(client: OllamaClient, model: str, text: str) -> Classification:
    narrative = text.strip()[:MAX_NARRATIVE_CHARS]
    reply = client.chat_json(model, SYSTEM_PROMPT, f"Relato:\n<<<\n{narrative}\n>>>", SCHEMA)
    instrument = reply.get("meio")
    if instrument not in INSTRUMENTS:
        raise OllamaError("O modelo devolveu um meio fora das categorias.")
    try:
        confidence = min(max(float(reply.get("confianca", 0)), 0.0), 1.0)
    except (TypeError, ValueError):
        confidence = 0.0
    evidence = " ".join(str(reply.get("evidencia") or "").split())[:MAX_EVIDENCE_CHARS]
    if instrument == "Não identificado":
        return Classification(instrument, confidence, evidence, True)
    found = evidence_in_text(evidence, narrative)
    # Trecho que não existe no relato reduz a confiança: o analista precisa ver isso.
    return Classification(instrument, confidence if found else min(confidence, 0.3), evidence, found)


class NarrativeJob:
    """Classifica em segundo plano, salvando caso a caso para poder retomar."""

    def __init__(self, store, client_factory=OllamaClient):
        self.store = store
        self.client_factory = client_factory
        self.lock = threading.Lock()
        self.cancel_event = threading.Event()
        self.worker: threading.Thread | None = None
        self._status = {"state": "idle", "message": "Nenhuma classificação em andamento.",
                        "model": None, "processed": 0, "total": 0, "agreements": 0,
                        "disagreements": 0, "failures": 0, "started_at": None,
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
                raise RuntimeError("Já existe uma classificação em andamento.")
            candidates = self.store.ai_narrative_candidates(model, PROMPT_VERSION)
            if limit:
                candidates = candidates[:limit]
            self.cancel_event.clear()
            self._status = {"state": "running", "model": model, "processed": 0,
                            "total": len(candidates), "agreements": 0, "disagreements": 0,
                            "failures": 0, "started_at": datetime.now(UTC).isoformat(),
                            "finished_at": None,
                            "message": (f"Classificando {len(candidates)} relato(s) com {model}."
                                        if candidates else "Nenhum relato novo para classificar.")}
            self.worker = threading.Thread(target=self._run, args=(model, candidates),
                                           name="gtb-ai-narratives", daemon=True)
            self.worker.start()
            return dict(self._status)

    def cancel(self) -> dict:
        self.cancel_event.set()
        return self.status()

    def _run(self, model: str, candidates: list[dict]) -> None:
        client = self.client_factory()
        counts = {"processed": 0, "agreements": 0, "disagreements": 0, "failures": 0}
        state, message = "done", "Classificação concluída."
        for candidate in candidates:
            if self.cancel_event.is_set():
                state, message = "cancelled", "Classificação interrompida; o que já foi lido ficou salvo."
                break
            try:
                result = classify_narrative(client, model, candidate["text"])
            except OllamaUnavailable:
                state, message = "error", "O Ollama parou de responder. Abra o Ollama e continue."
                break
            except OllamaError as error:
                if "not found" in str(error).lower():
                    state, message = "error", f"O modelo {model} não está instalado no Ollama."
                    break
                counts["failures"] += 1
                counts["processed"] += 1
                self._update(**counts)
                continue
            agrees = self.store.save_ai_classification(candidate, model, PROMPT_VERSION, result)
            counts["agreements" if agrees else "disagreements"] += 1
            counts["processed"] += 1
            self._update(**counts)
        if state == "done" and counts["failures"]:
            message = (f"Classificação concluída; {counts['failures']} relato(s) sem resposta válida "
                       "serão tentados de novo na próxima execução.")
        self._update(state=state, message=message, finished_at=datetime.now(UTC).isoformat(),
                     **counts)
