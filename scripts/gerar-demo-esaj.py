"""Gera os dados FICTÍCIOS da demonstração do acompanhamento do eSAJ (frontend/public/esaj-demo/dados.json).

Nenhum dado real é lido: os processos são inventados com sorteio de semente fixa e passam pela mesma
lógica do GTB (leitura da página, pedido de incineração, status real e marcos da linha do tempo).
Os números de processo usam o foro 9999, que não existe no TJAL, e as ocorrências têm o prefixo DEMO.

Uso: python scripts/gerar-demo-esaj.py
"""
from __future__ import annotations

import json
import random
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))

from gtb.esaj.cases import result_from_page  # noqa: E402
from gtb.esaj.tracking import TrackingStore  # noqa: E402

REFERENCE = date(2026, 12, 1)  # "hoje" da demonstração; a tela recalcula os dias em curso pela data real
TOTAL = 320
OUTPUT = ROOT / "frontend" / "public" / "esaj-demo" / "dados.json"
CITIES = ["Palmeira dos Índios", "Igaci", "Estrela de Alagoas", "Minador do Negrão", "Cacimbinhas",
          "Quebrangulo", "Belém", "Tanque d'Arca", "Mar Vermelho", "Paulo Jacinto"]
COURTS = ["Juizado Especial Criminal · Comarca Fictícia A", "Juizado Especial Criminal · Comarca Fictícia B",
          "Vara Criminal · Comarca Fictícia C"]
# (material, tipificação, peso)
KINDS = [("drogas", "POSSE DE DROGA PARA CONSUMO PESSOAL", 34), ("som", "PERTURBAÇÃO DO SOSSEGO ALHEIO", 18),
         ("veiculos", "DIRIGIR SEM HABILITAÇÃO GERANDO PERIGO", 14), ("armas", "PORTE DE ARMA BRANCA", 10),
         ("outros", "AMEAÇA", 12), ("outros", "VIAS DE FATO", 12)]


def cnj(sequence: int, year: int) -> str:
    """Número no padrão CNJ com dígito verificador correto e foro 9999 (inexistente)."""
    base = f"{sequence:07d}{year}8029999"
    digit = 98 - int(base + "00") % 97
    return f"{sequence:07d}-{digit:02d}.{year}.8.02.9999"


def br(day: date) -> str:
    return day.strftime("%d/%m/%Y")


def lifecycle(rng: random.Random, start: date, material: str) -> tuple[list[tuple[date, str]], str]:
    """Movimentações de um TCO, da distribuição ao arquivamento (só as que já aconteceram)."""
    moves = [(start, "Distribuído por Sorteio"), (start + timedelta(days=1), "Certidão Emitida Certidão de distribuição")]
    day = start + timedelta(days=rng.randint(4, 20))
    moves.append((day, "Vista ao MP - Termo Circunstanciado"))
    scheduled = start + timedelta(days=max(25, int(rng.gauss(68, 22))))
    moves.append((day + timedelta(days=rng.randint(2, 12)),
                  f"Audiência Designada Preliminar Data: {br(scheduled)} Hora 09:00 Local: Sala de audiências"))
    moves.append((day + timedelta(days=rng.randint(13, 20)), "Mandado Expedido Mandado de intimação"))
    situation = ""
    branch = rng.random()
    judged = None
    if branch < 0.52:  # transação penal na audiência preliminar
        moves.append((scheduled, "Audiência Realizada ABERTA A AUDIÊNCIA, presentes as partes"))
        moves.append((scheduled, "Homologada a Transação ABERTA A AUDIÊNCIA, homologo a transação penal"))
        judged = scheduled
        done = scheduled + timedelta(days=rng.randint(30, 120))
        moves.append((done, "Cumprimento de transação penal comprovado nos autos"))
        moves.append((done + timedelta(days=rng.randint(5, 20)), "Extinta a Punibilidade por cumprimento da transação penal"))
        moves.append((done + timedelta(days=rng.randint(25, 60)), "Arquivado Definitivamente"))
    elif branch < 0.66:  # ausência de representação
        moves.append((scheduled, "Audiência Realizada Assentada - ausente a vítima"))
        judged = scheduled + timedelta(days=rng.randint(0, 25))
        moves.append((judged, "Extinto o processo por ausência de representação da vítima"))
        moves.append((judged + timedelta(days=rng.randint(15, 60)), "Arquivado Definitivamente"))
    elif branch < 0.76:  # suspensão condicional
        moves.append((scheduled, "Audiência Realizada Modelo - proposta aceita"))
        moves.append((scheduled, "Suspensão Condicional do Processo homologada em audiência"))
        judged = scheduled
        moves.append((scheduled + timedelta(days=3), "Processo Suspenso ou Sobrestado pelo prazo do benefício"))
        situation = "Suspenso"
    elif branch < 0.88:  # instrução e julgamento
        moves.append((scheduled, "Audiência Realizada ABERTA A AUDIÊNCIA, sem acordo"))
        hearing = scheduled + timedelta(days=rng.randint(45, 140))
        moves.append((scheduled + timedelta(days=2), f"Audiência Designada Instrução e Julgamento Data: {br(hearing)} Hora 10:00"))
        moves.append((hearing, "Audiência Realizada Autos nº: instrução concluída"))
        moves.append((hearing + timedelta(days=1), "Concluso para Sentença"))
        judged = hearing + timedelta(days=rng.randint(5, 50))
        moves.append((judged, rng.choice(["Julgado procedente o pedido Em face do exposto",
                                          "Julgado improcedente o pedido Em face do exposto"])))
        final = judged + timedelta(days=rng.randint(25, 70))
        moves.append((final, "Transitado em Julgado Certidão de trânsito"))
        moves.append((final + timedelta(days=rng.randint(10, 45)), "Arquivado Definitivamente"))
    else:  # audiência redesignada: ainda em curso
        later = scheduled + timedelta(days=rng.randint(40, 120))
        moves.append((scheduled - timedelta(days=3), f"Audiência Redesignada Preliminar Data: {br(later)} Hora 09:30"))
        moves.append((scheduled + timedelta(days=5), "Concluso para Despacho"))
    if judged and material in {"drogas", "armas"} and rng.random() < 0.62:
        when = judged + timedelta(days=rng.randint(8, 90))
        moves.append((when, "Determinada a incineração da droga apreendida, com lavratura do auto"
                      if material == "drogas" else "Determinada a destruição da arma apreendida, oficie-se"))
    happened = [(day, text) for day, text in moves if day <= REFERENCE]
    happened.sort(key=lambda pair: pair[0], reverse=True)
    if not situation and any(text.startswith("Arquivado") for _day, text in happened):
        situation = "Arquivado"
    return happened, situation


def build() -> dict:
    rng = random.Random(20261216)
    origins: dict[str, list[dict]] = {}
    pages: dict[str, dict] = {}
    weights = [weight for _m, _t, weight in KINDS]
    for index in range(TOTAL):
        material, typification, _weight = rng.choices(KINDS, weights)[0]
        age = int(rng.betavariate(1.3, 2.6) * 680) + 8
        fact = REFERENCE - timedelta(days=age)
        start = fact + timedelta(days=max(0, min(90, int(rng.gauss(13, 8)))))
        number = cnj(900001 + index, start.year)
        city = rng.choice(CITIES)
        sources = ["tco_cad"]
        if material in {"drogas", "armas"} and rng.random() < 0.55:
            sources.append("materiais")
        origins[number] = [{
            "fonte": source, "ocorrencia": f"DEMO-{index + 1:04d}/{fact.year}", "data": fact.isoformat(), "cidade": city,
            "descricao": typification,
            "materiais": [] if material == "outros" else [material], "situacao_material": "" if source == "tco_cad" else "Apreendido",
        } for source in sources]
        if start > REFERENCE - timedelta(days=4) or rng.random() < 0.03:
            continue  # ainda não lido no eSAJ
        moves, situation = lifecycle(rng, start, material)
        pages[number] = {"numero": number, "situacao": situation, "classe": "Termo Circunstanciado",
                         "assunto": typification.title(), "foro": "Foro fictício", "vara": rng.choice(COURTS),
                         "movimentos": [{"data": br(day), "descricao": text, "link": ""} for day, text in moves],
                         "lista": [], "naoEncontrado": False, "segredo": False, "loginNecessario": False}
    with tempfile.TemporaryDirectory() as folder:
        store = TrackingStore(Path(folder))
        store.sync(origins, {})
        for number, page in pages.items():
            store.save_result(number, result_from_page(page))
        board = store.tracking(today=REFERENCE)
        details = {}
        for item in board["items"]:
            stored = store.detail(item["numero"]) or {}
            details[item["numero"]] = {"movimentos": stored.get("movimentos") or [], "historico": store.history(item["numero"])}
    # Sem data de leitura real nem novidades: a demonstração mostra um retrato estável.
    for item in board["items"]:
        item["consultado_em"] = f"{REFERENCE.isoformat()}T09:00:00+00:00" if item["estado"] == "consultado" else None
        item["novidades"], item["novidades_em"] = [], None
    for detail in details.values():
        for entry in detail["historico"]:
            entry["em"] = f"{REFERENCE.isoformat()}T09:00:00+00:00"
    board.update(novidades=0, file_name="Demonstração com dados fictícios", imported_by="demonstração",
                 imported_at=f"{REFERENCE.isoformat()}T09:00:00+00:00",
                 fontes_sync={"tco_cad": {"ok": True, "processos": sum("tco_cad" in i["fontes"] for i in board["items"])},
                              "materiais": {"ok": True, "processos": sum("materiais" in i["fontes"] for i in board["items"])}})
    return {"aviso": "Dados fictícios gerados para demonstração. Nenhum processo, pessoa ou ocorrência é real.",
            "referencia": REFERENCE.isoformat(), "acompanhamento": board, "detalhes": details}


if __name__ == "__main__":
    data = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    items = data["acompanhamento"]["items"]
    print(f"{OUTPUT.relative_to(ROOT)}: {len(items)} processos fictícios, "
          f"{sum(i['estado'] == 'consultado' for i in items)} lidos, {sum(bool(i['pedido_destruicao']) for i in items)} com destinação; "
          f"{OUTPUT.stat().st_size // 1024} KB")
