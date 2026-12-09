"""Desfecho dos mandados citados nas ocorrências, com relatos sintéticos."""

import pytest

from gtb.indicators.rules import operational_action, warrant_outcome


def row(**fields):
    base = {"Número da ocorrência": "SYN-1", "Data": "05/01/2026", "Cidade": "Igaci"}
    return {**base, **fields}


@pytest.mark.parametrize(("fields", "status", "kind"), [
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Solução da Ocorrência": "CONDUZIU A OCORRENCIA A(OS) ORGAO(S) COMPETENTE(S)",
      "Texto do Despachante": "Mandado de prisão cumprido; o alvo foi conduzido à delegacia."},
     "cumprido_conducao", "Prisão"),
    ({"Tipificação Geral": "LEI DE TOXICOS",
      "Texto do Despachante": "Durante o cumprimento do mandado de busca e apreensão, nenhuma droga foi encontrada.",
      "Solução da Ocorrência": "EXECUTADO DILIGENCIAS E/OU ORIENTACOES"},
     "cumprido", "Busca e apreensão"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL", "Solução da Ocorrência": "NADA CONSTATADO"},
     "nao_localizado", "Não especificado"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Guarnição foi ao endereço para cumprir mandado de prisão, o acusado não foi localizado.",
      "Solução da Ocorrência": "EXECUTADO DILIGENCIAS E/OU ORIENTACOES"},
     "nao_localizado", "Prisão"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Solução da Ocorrência": "FUGA DO(S) INFRATOR(ES) E/OU ENVOLVIDO(S)"}, "fuga", "Não especificado"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL", "Solução da Ocorrência": "DUPLICIDADE DE OCORRENCIA"},
     "descartado", "Não especificado"),
    ({"Tipificação Geral": "LEI MARIA DA PENHA",
      "Texto do Despachante": "Vítima informa que há mandado de prisão em aberto contra o autor."},
     "pendente", "Prisão"),
    ({"Tipificação Geral": "CODIGO PENAL", "Texto do Despachante": "Autor possui mandado.",
      "Solução da Ocorrência": "RESOLVIDO NO LOCAL"}, "sem_confirmacao", "Não especificado"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Cumprimento do mandado expedido pela 2ª Vara, medida protetiva de afastamento do lar.",
      "Solução da Ocorrência": "APOIOU INSTITUICAO PUBLICA E/OU PARTICULAR"},
     "cumprido", "Medida protetiva"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Para cumprimento do mandado de prisão, a guarnição foi à residência; o requerido não estava.",
      "Solução da Ocorrência": "EXECUTADO DILIGENCIAS E/OU ORIENTACOES"}, "nao_localizado", "Prisão"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Cumprimento de mandado de prisão: o alvo não estava em casa, foi localizado na feira e preso.",
      "Solução da Ocorrência": "CONDUZIU A OCORRENCIA A(OS) ORGAO(S) COMPETENTE(S)"}, "cumprido_conducao", "Prisão"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Ao avistar a guarnição para cumprimento do mandado, o foragido empreendeu fuga pelo mato.",
      "Solução da Ocorrência": "EXECUTADO DILIGENCIAS E/OU ORIENTACOES"}, "fuga", "Prisão"),
    ({"Tipificação Geral": "CUMPRIMENTO DE MANDADO JUDICIAL",
      "Texto do Despachante": "Cumprimento de mandado de busca e apreensão; ninguém em casa, busca realizada sem achados.",
      "Solução da Ocorrência": "APOIOU INSTITUICAO PUBLICA E/OU PARTICULAR"}, "cumprido", "Busca e apreensão"),
])
def test_warrant_outcome(fields, status, kind):
    outcome = warrant_outcome(row(**fields))
    assert (outcome["status"], outcome["kind"]) == (status, kind)
    counted, detail = operational_action(row(**fields), "Mandados")
    assert counted == status.startswith("cumprido")
    assert outcome["label"] in detail


def test_without_warrant_has_no_outcome():
    assert warrant_outcome(row(**{"Tipificação Geral": "ROUBO", "Texto do Despachante": "Roubo em via pública."})) is None
    assert operational_action(row(**{"Tipificação Geral": "ROUBO"}), "Mandados") == (False, "Sem menção a mandado")
