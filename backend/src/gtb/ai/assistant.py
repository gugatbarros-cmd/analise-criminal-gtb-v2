"""Stiven com IA local: interpreta perguntas, reescreve respostas e redige rascunhos.

O modelo nunca calcula. Ele transforma a pergunta em parâmetros (indicador,
município, período, comparação e intenção), que o aplicativo valida e usa nas
mesmas contas de sempre. A reescrita e os rascunhos (explicação de alerta e
análise do boletim) são descartados se trouxerem qualquer número que não esteja
nos fatos calculados.
"""

import re
from datetime import date

from gtb.ai.ollama import OllamaClient, OllamaError

WEEKDAYS = ("segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira",
            "sábado", "domingo")
INTENTS = {"total": "total", "onde": "where", "quando": "when", "alertas": "alerts",
           "series": "series", "projecao": "projection"}
COMPARISONS = {"nenhuma": "none", "periodo_anterior": "previous", "ano_anterior": "last_year",
               "personalizada": "custom"}
MAX_QUESTION = 300
MAX_ANSWER = 2000
MAX_FACTS = 4000
MAX_DRAFT = 1500

INTERPRET_PROMPT = """Você converte perguntas de analistas de segurança pública, em português \
do Brasil, em parâmetros de consulta. Responda somente com JSON. Não calcule nada e não \
invente dados: apenas identifique o que foi pedido.

Campos:
- "indicador": um dos códigos da lista, ou "nenhum" se a pergunta não indicar nenhum.
- "municipio": um dos municípios da lista, ou "todos".
- "inicio" e "fim": datas AAAA-MM-DD do período pedido. "Hoje" é a data final da base.
  "Este ano" vai de 1º de janeiro até a data final da base. "Mês passado" é o mês civil \
anterior ao da data final. "Últimos N dias" termina na data final. Um mês citado sem ano usa \
o ano da data final. Sem período na pergunta, use de 1º de janeiro do ano da data final até \
a data final.
- "comparacao": "nenhuma"; "periodo_anterior" (mesmo tamanho, imediatamente antes); \
"ano_anterior" (mesmo período do ano anterior); ou "personalizada", com \
"comparacao_inicio" e "comparacao_fim" (por exemplo "outubro comparado a setembro"). \
Fora de "personalizada", deixe as datas de comparação vazias. Palavras como aumentou, \
diminuiu, comparado, em relação a pedem comparação.
- "intencao": "total" (quantos), "onde" (bairros, locais, municípios com mais casos), \
"quando" (dias e horários), "alertas" (aumento fora do padrão), "series" (casos parecidos, \
mesmo modo de agir) ou "projecao" (tendência, previsão, fechar o ano, meta).

Se houver "Contexto anterior", a pergunta pode ser continuação ("e no mês anterior?", \
"agora só em Igaci"): mantenha do contexto o que a nova pergunta não mudar.

Exemplos (data final da base 2026-11-20):
- "quantos assaltos teve em Igaci no mês passado?" -> indicador cvp, municipio Igaci, inicio 2026-10-01, fim 2026-10-31, comparacao nenhuma, intencao total.
- "os assassinatos estão subindo este ano?" -> indicador mvi-cad, municipio todos, inicio 2026-01-01, fim 2026-11-20, comparacao ano_anterior, intencao total.
- "em que dia da semana mais acontece briga de casal?" -> indicador domestica, municipio todos, inicio 2026-01-01, fim 2026-11-20, comparacao nenhuma, intencao quando."""

REWRITE_PROMPT = """Você reescreve respostas de um sistema de análise criminal para leitura \
de um comandante, em português do Brasil, de forma clara e direta, em até 4 frases. Regras:
1. Use somente os fatos da resposta calculada. Não acrescente números, percentuais, datas, \
nomes, causas ou recomendações.
2. Mantenha todos os números exatamente como estão.
3. Preserve as ressalvas que já existem, como "a base vai até". Não crie frases de conclusão, interpretação ou alerta que não estejam na resposta calculada.
Responda com JSON: {"texto": "..."}"""


def _iso(value: object) -> str:
    text = str(value or "").strip()
    try:
        return date.fromisoformat(text).isoformat() if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text) else ""
    except ValueError:
        return ""


def _choices(values: list[str], limit: int = 40) -> list[str]:
    clean = [" ".join(str(value).split())[:80] for value in values if str(value).strip()]
    if not clean or len(clean) > limit or len(set(clean)) != len(clean):
        raise ValueError("Lista de opções inválida.")
    return clean


def interpret(client: OllamaClient, model: str, question: str, reference: str,
              indicators: dict[str, str], cities: list[str], previous: dict | None = None) -> dict:
    question = " ".join(question.split())
    if not question or len(question) > MAX_QUESTION:
        raise ValueError("Pergunta vazia ou acima de 300 caracteres.")
    reference_day = _iso(reference)
    if not reference_day:
        raise ValueError("Data final da base inválida.")
    codes = _choices(list(indicators))
    cities = _choices(cities)
    labels = "\n".join(f"- {code}: {' '.join(str(indicators[code]).split())[:80]}" for code in codes)
    weekday = WEEKDAYS[date.fromisoformat(reference_day).weekday()]
    context = ""
    if previous:
        context = ("\nContexto anterior: " + ", ".join(
            f"{name}={str(previous.get(name, ''))[:40]}" for name in
            ("indicator", "city", "start", "end", "compare", "intent")))
    user = (f"Data final da base: {reference_day} ({weekday}).\nIndicadores:\n{labels}\n"
            f"Municípios: {', '.join(cities)}.{context}\nPergunta: {question}")
    schema = {
        "type": "object",
        "properties": {
            "indicador": {"type": "string", "enum": [*codes, "nenhum"]},
            "municipio": {"type": "string", "enum": [*cities, "todos"]},
            "inicio": {"type": "string"}, "fim": {"type": "string"},
            "comparacao": {"type": "string", "enum": list(COMPARISONS)},
            "comparacao_inicio": {"type": "string"}, "comparacao_fim": {"type": "string"},
            "intencao": {"type": "string", "enum": list(INTENTS)},
        },
        "required": ["indicador", "municipio", "inicio", "fim", "comparacao", "intencao"],
    }
    reply = client.chat_json(model, INTERPRET_PROMPT, user, schema)
    indicator = reply.get("indicador")
    city = reply.get("municipio")
    start, end = _iso(reply.get("inicio")), _iso(reply.get("fim"))
    compare = COMPARISONS.get(str(reply.get("comparacao")))
    intent = INTENTS.get(str(reply.get("intencao")))
    if (indicator not in [*codes, "nenhum"] or city not in [*cities, "todos"] or not start
            or not end or start > end or compare is None or intent is None):
        raise OllamaError("A interpretação da IA veio incompleta.")
    compare_start = compare_end = ""
    if compare == "custom":
        compare_start, compare_end = _iso(reply.get("comparacao_inicio")), _iso(reply.get("comparacao_fim"))
        if not compare_start or not compare_end or compare_start > compare_end:
            compare = "previous"
            compare_start = compare_end = ""
    return {"indicator": None if indicator == "nenhum" else indicator,
            "city": "" if city == "todos" else city, "start": start, "end": end,
            "compare": compare, "compare_start": compare_start, "compare_end": compare_end,
            "intent": intent}


NUMBER = re.compile(r"\d+(?:[.,]\d+)*")


def _numbers(text: str) -> set[str]:
    """Números normalizados: 1.234 e 1234 contam como o mesmo; 12,5 e 12.5 também."""
    found = set()
    for token in NUMBER.findall(text):
        plain = token.replace(".", "").replace(",", "")
        found.add(plain.lstrip("0") or "0")
    return found


def rewrite(client: OllamaClient, model: str, question: str, answer: str) -> dict:
    question = " ".join(question.split())[:MAX_QUESTION]
    answer = answer.strip()
    if not answer or len(answer) > MAX_ANSWER:
        raise ValueError("Resposta vazia ou longa demais para reescrever.")
    reply = client.chat_json(model, REWRITE_PROMPT,
                             f"Pergunta: {question}\nResposta calculada:\n{answer}",
                             {"type": "object", "properties": {"texto": {"type": "string"}},
                              "required": ["texto"]})
    text = " ".join(str(reply.get("texto") or "").split())
    if not text or len(text) > MAX_ANSWER:
        return {"text": answer, "rewritten": False,
                "note": "A IA não devolveu um texto utilizável; mantida a resposta calculada."}
    invented = _numbers(text) - _numbers(answer)
    if invented:
        return {"text": answer, "rewritten": False,
                "note": "A reescrita trazia números que não estão no cálculo; mantida a resposta calculada."}
    return {"text": text, "rewritten": True, "note": ""}


DRAFT_RULES = """Regras obrigatórias:
1. Use somente os fatos fornecidos. Não acrescente números, percentuais, datas, nomes, \
locais, naturezas, causas, motivações ou suspeitos que não estejam nos fatos.
2. Copie os números exatamente como aparecem. Não some, não subtraia e não calcule \
percentuais novos.
3. Não afirme por que o crime aumentou nem quem cometeu: descreva onde, quando e em que \
naturezas os casos se concentram.
4. Cada lista (bairros, naturezas, dias, faixas do dia, marcadores) é contada em separado: \
não junte itens de listas diferentes como se fossem os mesmos casos (por exemplo, não \
escreva "à noite na sexta-feira").
5. Linguagem sóbria, sem adjetivos alarmistas, em português do Brasil.
Responda com JSON: {"texto": "..."}"""

DRAFT_PROMPTS = {
    "alert": """Você redige, para analistas da Polícia Militar, a explicação de um alerta \
estatístico de aumento de registros. Escreva um parágrafo de até 4 frases: o aumento, onde \
ele se concentra, quando e em que naturezas, e termine indicando o que conferir (por \
exemplo, ler os registros do período ou verificar o policiamento na faixa de horário \
citada).
""" + DRAFT_RULES,
    "bulletin": """Você reescreve, em texto corrido de 3 a 5 frases, o resumo automático de \
um boletim semanal de indicadores criminais, para o comandante do batalhão. Mantenha cada \
número junto do indicador, município ou faixa a que pertence no resumo; não diga que um \
indicador não teve registros se o resumo traz números para ele.
""" + DRAFT_RULES,
}


def draft(client: OllamaClient, model: str, kind: str, facts: str) -> dict:
    """Rascunho em texto corrido a partir de fatos já calculados pelo aplicativo."""
    if kind not in DRAFT_PROMPTS:
        raise ValueError("Tipo de rascunho inválido.")
    facts = facts.strip()
    if not facts or len(facts) > MAX_FACTS:
        raise ValueError("Fatos vazios ou longos demais para o rascunho.")
    reply = client.chat_json(model, DRAFT_PROMPTS[kind], "Fatos calculados:\n" + facts,
                             {"type": "object", "properties": {"texto": {"type": "string"}},
                              "required": ["texto"]})
    text = " ".join(str(reply.get("texto") or "").split())
    if not text or len(text) > MAX_DRAFT:
        return {"text": "", "drafted": False,
                "note": "A IA não devolveu um texto utilizável. Tente de novo ou escreva a análise."}
    invented = sorted(_numbers(text) - _numbers(facts))
    if invented:
        return {"text": "", "drafted": False,
                "note": "O rascunho trazia números que não estão nos fatos calculados "
                        f"({', '.join(invented[:5])}) e foi descartado. Tente de novo."}
    return {"text": text, "drafted": True, "note": ""}
