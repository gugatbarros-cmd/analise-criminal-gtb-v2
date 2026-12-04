"""Stiven com IA local: interpretação validada e reescrita sem números novos."""

import pytest
from fastapi.testclient import TestClient

from gtb.ai.assistant import draft, interpret, rewrite
from gtb.ai.ollama import OllamaError, OllamaUnavailable
from gtb.api import main

INDICATORS = {"cvp": "CVP", "mvi-cad": "MVI CAD", "tentativas": "Tentativas de homicídio"}
CITIES = ["Palmeira dos Índios", "Igaci"]


class FakeClient:
    host = "http://127.0.0.1:11434"

    def __init__(self, reply=None, fail=None):
        self.reply = reply or {}
        self.fail = fail
        self.prompts = []

    def models(self):
        return [{"name": "modelo-teste:4b", "size": 3_000_000_000, "parameters": "4B",
                 "thinking": False}]

    def chat_json(self, model, system, user, schema):
        self.prompts.append(user)
        if self.fail:
            raise self.fail
        return self.reply


def reply(**changes):
    return {"indicador": "cvp", "municipio": "Igaci", "inicio": "2026-10-01", "fim": "2026-10-31",
            "comparacao": "personalizada", "comparacao_inicio": "2026-09-01",
            "comparacao_fim": "2026-09-30", "intencao": "total"} | changes


def test_interpret_returns_validated_parameters_and_sends_context():
    client = FakeClient(reply())
    result = interpret(client, "m", "roubos em Igaci em outubro comparado a setembro", "2026-11-20",
                       INDICATORS, CITIES, {"indicator": "cvp", "city": "Igaci"})
    assert result == {"indicator": "cvp", "city": "Igaci", "start": "2026-10-01",
                      "end": "2026-10-31", "compare": "custom", "compare_start": "2026-09-01",
                      "compare_end": "2026-09-30", "intent": "total"}
    assert "2026-11-20 (sexta-feira)" in client.prompts[0]
    assert "Contexto anterior" in client.prompts[0]


def test_interpret_normalizes_any_and_none_choices():
    result = interpret(FakeClient(reply(indicador="nenhum", municipio="todos", comparacao="nenhuma",
                                        intencao="alertas")), "m", "algum alerta?", "2026-11-20",
                       INDICATORS, CITIES)
    assert (result["indicator"], result["city"], result["compare"], result["intent"]) == (
        None, "", "none", "alerts")
    # Comparação personalizada sem datas válidas vira período anterior.
    fallback = interpret(FakeClient(reply(comparacao_inicio="ontem")), "m", "aumentou?",
                         "2026-11-20", INDICATORS, CITIES)
    assert (fallback["compare"], fallback["compare_start"]) == ("previous", "")


@pytest.mark.parametrize("bad", [
    {"indicador": "furto-inventado"}, {"municipio": "Maceió"}, {"inicio": "31/10/2026"},
    {"inicio": "2026-11-30", "fim": "2026-11-01"}, {"intencao": "opiniao"}, {"fim": "2026-02-30"},
])
def test_interpret_rejects_answers_outside_the_allowed_values(bad):
    with pytest.raises(OllamaError):
        interpret(FakeClient(reply(**bad)), "m", "roubos em Igaci", "2026-11-20", INDICATORS, CITIES)


def test_interpret_rejects_bad_input_before_calling_the_model():
    client = FakeClient(reply())
    with pytest.raises(ValueError):
        interpret(client, "m", "x" * 301, "2026-11-20", INDICATORS, CITIES)
    with pytest.raises(ValueError):
        interpret(client, "m", "roubos", "20/11/2026", INDICATORS, CITIES)
    with pytest.raises(ValueError):
        interpret(client, "m", "roubos", "2026-11-20", INDICATORS, ["Igaci", "Igaci"])
    assert client.prompts == []


def test_rewrite_keeps_calculated_answer_when_numbers_are_invented():
    answer = "CVP em Igaci em outubro de 2026: 1.234 registros. Variação: +12,5% (+3)."
    good = rewrite(FakeClient({"texto": "Em outubro de 2026, Igaci teve 1234 registros de CVP, "
                                        "alta de 12,5% (+3)."}), "m", "roubos", answer)
    assert good["rewritten"] and "1234" in good["text"]
    bad = rewrite(FakeClient({"texto": "Igaci teve 1.300 registros, alta de 20%."}), "m",
                  "roubos", answer)
    assert bad == {"text": answer, "rewritten": False,
                   "note": "A reescrita trazia números que não estão no cálculo; mantida a resposta calculada."}
    assert not rewrite(FakeClient({"texto": ""}), "m", "roubos", answer)["rewritten"]


FACTS = """Alerta: CVP em Igaci: 7 nos últimos 14 dias, 3,5× a média (2).
Bairros com aumento: Centro (5 agora; média anterior 1,2).
Faixa do dia: noite (4 agora; média anterior 0,8)."""


def test_draft_keeps_only_facts_numbers_and_sends_the_right_prompt():
    client = FakeClient({"texto": "O CVP em Igaci chegou a 7 registros em 14 dias, 3,5 vezes "
                                  "a média, concentrados no Centro (5) e à noite."})
    good = draft(client, "m", "alert", FACTS)
    assert good["drafted"] and good["text"].startswith("O CVP")
    assert "Fatos calculados" in client.prompts[0]
    bad = draft(FakeClient({"texto": "Foram 9 roubos, alta de 250%."}), "m", "alert", FACTS)
    assert not bad["drafted"] and bad["text"] == "" and "250" in bad["note"]
    assert not draft(FakeClient({"texto": "  "}), "m", "bulletin", FACTS)["drafted"]
    with pytest.raises(ValueError):
        draft(FakeClient(), "m", "relatorio", FACTS)
    with pytest.raises(ValueError):
        draft(FakeClient(), "m", "alert", "x" * 4001)


def test_assistant_routes_are_open_to_logged_users_and_fall_back(monkeypatch):
    client = FakeClient(reply())
    monkeypatch.setattr(main, "ollama_client", lambda: client)
    api = TestClient(main.app)
    headers = {"Authorization": "Bearer x"}
    assert api.get("/assistant/status", headers=headers).json() == {
        "available": True, "model": "modelo-teste:4b"}
    body = {"question": "roubos em Igaci em outubro", "reference": "2026-11-20",
            "indicators": INDICATORS, "cities": CITIES}
    assert api.post("/assistant/interpret", headers=headers, json=body).json()["city"] == "Igaci"
    assert api.post("/assistant/interpret", headers=headers,
                    json=body | {"reference": "ontem"}).status_code == 422
    client.fail = OllamaUnavailable("fora")
    assert api.post("/assistant/interpret", headers=headers, json=body).status_code == 503
    client.fail = None
    client.reply = {"texto": "Igaci teve 9 registros."}
    rewritten = api.post("/assistant/rewrite", headers=headers,
                         json={"question": "roubos", "answer": "CVP em Igaci: 4 registros."}).json()
    assert not rewritten["rewritten"]
    client.reply = {"texto": "Igaci teve 7 registros de CVP, concentrados no Centro."}
    drafted = api.post("/assistant/draft", headers=headers, json={"kind": "alert", "facts": FACTS})
    assert drafted.json()["drafted"]
    assert api.post("/assistant/draft", headers=headers,
                    json={"kind": "outro", "facts": FACTS}).status_code == 422

    class Down(FakeClient):
        def models(self):
            raise OllamaUnavailable("fora")

    monkeypatch.setattr(main, "ollama_client", lambda: Down())
    assert api.get("/assistant/status", headers=headers).json() == {"available": False, "model": None}
    monkeypatch.setenv("GTB_DEMO_MODE", "1")
    assert api.post("/assistant/interpret", json=body).status_code == 403
    assert api.post("/assistant/draft", json={"kind": "alert", "facts": FACTS}).status_code == 403
