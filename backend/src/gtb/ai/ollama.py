"""Cliente mínimo do Ollama, restrito ao próprio computador."""

import ipaddress
import json
import os
import re
import urllib.error
import urllib.request
from urllib.parse import urlsplit

DEFAULT_HOST = "http://127.0.0.1:11434"
# Modelos acima deste tamanho costumam esgotar a memória de computadores de 8 GB sem GPU.
COMFORTABLE_MODEL_BYTES = 6 * 1024 ** 3


# Janela menor reserva menos memória; cabe um relato de 6.000 caracteres com as instruções.
CONTEXT_TOKENS = 4096


class OllamaUnavailable(RuntimeError):
    """Ollama fechado, não instalado ou sem resposta."""


class OllamaError(RuntimeError):
    """Ollama respondeu, mas com erro ou conteúdo inválido."""


def local_host(value: str) -> str:
    """Aceita somente http em endereço de loopback: relatos nunca saem da máquina."""
    parts = urlsplit(value.strip().rstrip("/"))
    host = parts.hostname or ""
    try:
        loopback = host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = False
    if parts.scheme != "http" or not loopback or parts.path or parts.query:
        raise ValueError("O Ollama precisa estar neste computador (http://127.0.0.1:11434).")
    return f"http://{parts.netloc}"


def configured_host() -> str:
    return local_host(os.environ.get("GTB_OLLAMA_HOST", DEFAULT_HOST))


class OllamaClient:
    def __init__(self, host: str | None = None, timeout: float = 300):
        self.host = local_host(host) if host else configured_host()
        self.timeout = timeout
        # Sem proxy do sistema: a requisição vai direto para o loopback.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def _request(self, path: str, body: dict | None = None, timeout: float | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"{self.host}{path}", data=data,
                                         headers={"Content-Type": "application/json"},
                                         method="POST" if body is not None else "GET")
        try:
            with self._opener.open(request, timeout=timeout or self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            try:
                detail = json.loads(error.read().decode("utf-8")).get("error", "")
            except (ValueError, OSError):
                detail = ""
            raise OllamaError(detail or f"Ollama respondeu com erro {error.code}.") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            raise OllamaUnavailable("Ollama não está respondendo neste computador.") from error
        except ValueError as error:
            raise OllamaError("Resposta inválida do Ollama.") from error

    def version(self) -> str:
        return str(self._request("/api/version", timeout=3).get("version", ""))

    def models(self) -> list[dict]:
        models = []
        for item in self._request("/api/tags", timeout=5).get("models", []):
            capabilities = item.get("capabilities") or ["completion"]
            if "completion" not in capabilities:
                continue  # modelos só de embeddings não classificam texto
            details = item.get("details") or {}
            models.append({"name": str(item.get("name", "")), "size": int(item.get("size") or 0),
                           "parameters": str(details.get("parameter_size", "")),
                           "thinking": "thinking" in capabilities})
        return sorted(models, key=lambda model: model["name"])

    def embedding_models(self) -> list[dict]:
        """Modelos que geram vetores (embeddings) para busca por semelhança."""
        models = []
        for item in self._request("/api/tags", timeout=5).get("models", []):
            name = str(item.get("name", ""))
            details = item.get("details") or {}
            capabilities = item.get("capabilities")
            family = str(details.get("family", "")).lower()
            if capabilities is not None:
                if "embedding" not in capabilities:
                    continue
            elif "bert" not in family and not re.search(r"embed|bge|minilm", name, re.IGNORECASE):
                continue
            models.append({"name": name, "size": int(item.get("size") or 0),
                           "parameters": str(details.get("parameter_size", ""))})
        return sorted(models, key=lambda model: model["name"])

    def embed(self, model: str, texts: list[str]) -> list[list[float]]:
        """Um vetor por texto; textos longos são cortados pelo próprio Ollama."""
        reply = self._request("/api/embed", {"model": model, "input": texts, "truncate": True,
                                             "keep_alive": "10m"})
        vectors = reply.get("embeddings")
        if (not isinstance(vectors, list) or len(vectors) != len(texts)
                or any(not isinstance(vector, list) or not vector for vector in vectors)):
            raise OllamaError("O Ollama não devolveu um vetor por texto.")
        return [[float(value) for value in vector] for vector in vectors]

    def chat_json(self, model: str, system: str, user: str, schema: dict) -> dict:
        """Resposta em JSON validado pelo esquema, determinística e sem raciocínio exposto."""
        body = {"model": model, "stream": False, "format": schema, "think": False,
                "keep_alive": "10m",
                "options": {"temperature": 0, "seed": 7, "num_ctx": CONTEXT_TOKENS},
                "messages": [{"role": "system", "content": system},
                             {"role": "user", "content": user}]}
        reply = self._request("/api/chat", body)
        content = (reply.get("message") or {}).get("content", "")
        try:
            parsed = json.loads(content)
        except ValueError as error:
            raise OllamaError("O modelo não devolveu JSON válido.") from error
        if not isinstance(parsed, dict):
            raise OllamaError("O modelo não devolveu um objeto JSON.")
        return parsed


def suggested_model(models: list[dict]) -> str | None:
    """Maior modelo que cabe com folga na memória; senão o menor disponível."""
    if not models:
        return None
    comfortable = [model for model in models if 0 < model["size"] <= COMFORTABLE_MODEL_BYTES]
    if comfortable:
        return max(comfortable, key=lambda model: model["size"])["name"]
    return min(models, key=lambda model: model["size"] or float("inf"))["name"]
