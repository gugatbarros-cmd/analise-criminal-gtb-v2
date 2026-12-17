"""Perguntas à IA local (Ollama) sobre os processos do eSAJ.

Tudo fica neste computador: o texto das movimentações vai só para o Ollama no loopback. O modelo
não decide sozinho o que existe no processo: a resposta precisa citar as movimentações em que se
baseia, e o GTB descarta citações que não existam. Na busca pela lista, o modelo só sugere termos;
quem procura nas movimentações é o GTB.
"""

from __future__ import annotations

import re

from gtb.ai.ollama import OllamaClient, OllamaError
from gtb.esaj.cases import fold, is_restitution, movement_key

MAX_QUESTION = 300
MAX_CONTEXT_CHARS = 8000
MAX_MOVE_CHARS = 600
MAX_TERMS = 8
STOPWORDS = {"a", "o", "os", "as", "de", "do", "da", "dos", "das", "e", "em", "no", "na", "nos", "nas", "um", "uma", "que", "se", "ja", "foi", "tem", "ha", "houve", "para", "por", "com", "processo", "processos", "qual", "quais", "quando", "onde", "como", "existe", "algum", "alguma", "esse", "essa", "este", "esta"}

ASK_PROMPT = """Você ajuda policiais a ler as movimentações de um processo do Tribunal de Justiça de \
Alagoas, em português do Brasil. Responda somente com base nas movimentações numeradas recebidas. \
Se elas não trazem a informação, diga que não foi encontrada nas movimentações lidas. Não invente \
datas, nomes, documentos ou decisões. Seja direto, em até 4 frases.
Responda com JSON: {"resposta": "...", "movimentacoes": [números das movimentações usadas]}"""

TERMS_PROMPT = """Você transforma a pergunta de um policial sobre processos judiciais em termos de busca \
para as movimentações do eSAJ (TJAL), em português do Brasil. Devolva de 1 a 8 termos curtos (1 a 4 \
palavras) que apareceriam no texto das movimentações, incluindo sinônimos jurídicos usuais. Exemplos: \
"já devolveram o celular?" -> ["restituicao", "devolucao do aparelho", "termo de entrega", "celular"]; \
"tem laudo da droga?" -> ["laudo", "exame toxicologico", "laudo definitivo"].
Responda com JSON: {"termos": ["..."]}"""

ASK_SCHEMA = {"type": "object", "properties": {
    "resposta": {"type": "string"}, "movimentacoes": {"type": "array", "items": {"type": "integer"}}},
    "required": ["resposta", "movimentacoes"]}
TERMS_SCHEMA = {"type": "object", "properties": {"termos": {"type": "array", "items": {"type": "string"}}},
                "required": ["termos"]}


def clean_question(question: str) -> str:
    text = " ".join(str(question or "").split())
    if len(text) < 3:
        raise ValueError("Escreva a pergunta.")
    return text[:MAX_QUESTION]


def _words(text: str) -> set[str]:
    return {word for word in re.findall(r"[a-z0-9]{3,}", fold(text)) if word not in STOPWORDS}


def pick_movements(item: dict, question: str) -> list[tuple[int, dict]]:
    """Movimentações que cabem na janela do modelo: primeiro as de restituição e destruição, depois as
    que têm palavras da pergunta e, por fim, as mais recentes. Devolve (número, movimentação)."""
    moves = list(enumerate(item.get("movimentos") or [], start=1))
    words = _words(question)
    destruction = {(move.get("data"), move.get("descricao")) for move in item.get("movimentos_destruicao") or []}

    def rank(entry: tuple[int, dict]) -> tuple[int, int]:
        number, move = entry
        text = move.get("descricao", "")
        score = (3 if is_restitution(text) else 0) + (2 if (move.get("data"), text) in destruction else 0)
        score += len(words & _words(text))
        return (-score, number)  # a lista vem do eSAJ da mais recente para a mais antiga

    chosen, size = [], 0
    for number, move in sorted(moves, key=rank):
        line = len(move.get("descricao", "")[:MAX_MOVE_CHARS]) + 20
        if size + line > MAX_CONTEXT_CHARS:
            continue
        chosen.append((number, move))
        size += line
    return sorted(chosen)


def ask_process(client: OllamaClient, model: str, item: dict, question: str) -> dict:
    question = clean_question(question)
    chosen = pick_movements(item, question)
    if not chosen:
        raise ValueError("Este processo ainda não tem movimentações lidas no eSAJ.")
    header = (f"Processo {item.get('numero')} · classe {item.get('classe') or '—'} · situação "
              f"{item.get('situacao') or '—'} · {len(item.get('movimentos') or [])} movimentações lidas, "
              f"{len(chosen)} enviadas abaixo.")
    lines = "\n".join(f"[{number}] {move.get('data', '')} — {move.get('descricao', '')[:MAX_MOVE_CHARS]}"
                      for number, move in chosen)
    reply = client.chat_json(model, ASK_PROMPT, f"{header}\n\nMovimentações:\n{lines}\n\nPergunta: {question}",
                             ASK_SCHEMA)
    answer = " ".join(str(reply.get("resposta") or "").split())[:1500]
    if not answer:
        raise OllamaError("O modelo não respondeu.")
    allowed = dict(chosen)
    cited = []
    for value in reply.get("movimentacoes") or []:
        if isinstance(value, int) and value in allowed and value not in {entry["numero"] for entry in cited}:
            move = allowed[value]
            cited.append({"numero": value, **move, "chave": movement_key(move)})
    return {"resposta": answer, "citadas": cited[:10], "enviadas": len(chosen),
            "total": len(item.get("movimentos") or []), "modelo": model}


def search_terms(client: OllamaClient, model: str, question: str) -> list[str]:
    question = clean_question(question)
    reply = client.chat_json(model, TERMS_PROMPT, question, TERMS_SCHEMA)
    terms: list[str] = []
    for value in reply.get("termos") or []:
        term = " ".join(fold(str(value)).split())[:60]
        if len(term) >= 3 and term not in terms and term not in STOPWORDS:
            terms.append(term)
    if not terms:  # o modelo não ajudou: usa as palavras da própria pergunta
        terms = sorted(_words(question))
    return terms[:MAX_TERMS]


def search_items(items: list[dict], terms: list[str], limit: int = 200) -> list[dict]:
    """Processos cujas movimentações contêm algum dos termos, com as movimentações encontradas."""
    found = []
    for item in items:
        hits = []
        for move in item.get("movimentos") or []:
            text = fold(move.get("descricao", ""))
            matched = [term for term in terms if term in text]
            if matched:
                hits.append({**move, "termos": matched, "chave": movement_key(move)})
        if hits:
            found.append({"numero": item["numero"], "situacao": item.get("situacao", ""),
                          "classe": item.get("classe", ""), "restituicao": bool(item.get("restituicao")),
                          "pedido_destruicao": bool(item.get("pedido_destruicao")),
                          "total": len(hits), "movimentos": hits[:5]})
    found.sort(key=lambda row: (-len({term for move in row["movimentos"] for term in move["termos"]}), -row["total"]))
    return found[:limit]
