"""Conferência de homicídios e importação do MVI CAD, somente com dados sintéticos."""

import pytest

from gtb.db.store import Store

HEAD = ("Número da ocorrência;Data da ocorrência;Hora da ocorrência;Cidade ocorrência;Tipificação no despacho;"
        "Nome da vítima;Idade;Envolvimento;Óbito?;Endereço;Endereço ocorrência;Texto do Complemento do Quimera\n")


def row(number, nature, victim, death="", role="VITIMA", text="", person="Rua A", place="Rua B"):
    return f"{number};05/01/2026;18:35;Igaci;{nature};{victim};30;{role};{death};{person};{place};{text}\n"


BASE = HEAD + row(1000001, "HOMICÍDIO", "Ana Fictícia Lima", "S") + row(1000002, "HOMICÍDIO", "Beto Fictício Reis") \
    + row(1000003, "HOMICÍDIO", "Não identificado", "S") + row(1000004, "LESÃO CORPORAL", "Caio Fictício Melo") \
    + row(1000001, "HOMICÍDIO", "Rui Fictício Dias", "", "OUTROS")
OCC = ("Número da ocorrência;Data da ocorrência;Cidade ocorrência;Natureza;Relato\n"
       + "".join(f"100000{n};05/01/2026;Igaci;{nature};Relato sintético {n}.\n" for n, nature in
                 ((1, "HOMICÍDIO"), (2, "HOMICÍDIO"), (3, "HOMICÍDIO"), (4, "LESÃO CORPORAL"), (5, "HOMICÍDIO"), (6, "FURTO"))))
NEAC = ("Número da ocorrência;Data;Hora;Cidade;Natureza;Nome Vítima;Idade;Relato\n"
        "NEAC-1;05/01/2026;21:45;Igaci;Homicídio doloso;Caio Fictício Melo;30;Vítima morreu.\n")


@pytest.fixture
def store(tmp_path):
    result = Store(tmp_path / "gtb.duckdb")
    result.import_file("mvi_cad", "cad.csv", BASE.encode())
    result.import_file("ocorrencias", "occ.csv", OCC.encode())
    result.import_file("mvi_neac", "neac.csv", NEAC.encode())
    return result


def cases(store):
    return {item["occurrence"]: item for item in store.homicide_followup(2026)["items"]}


def total(store):
    return store.summary(2026)["mvi_cad"]


def test_followup_explains_every_homicide(store):
    report = store.homicide_followup(2026)
    items = {item["occurrence"]: item for item in report["items"]}
    assert {number: item["status"] for number, item in items.items()} == {
        "1000001": "contado", "1000002": "sem_vitima", "1000003": "sem_vitima", "1000004": "neac_fora",
        "1000005": "sem_vitima"}
    assert "Óbito em branco" in items["1000002"]["reasons"][0]
    assert any("sem nome" in reason for reason in items["1000003"]["reasons"])
    assert "não trouxe nenhuma pessoa" in items["1000005"]["reasons"][0]
    assert (report["homicides"], report["homicides_counted"], report["mvi_cad"], report["pending"]) == (4, 1, 1, 4)
    assert report["mvi_cad"] == total(store)
    assert report["months"] == [{"month": "2026-01", "homicides": 4, "mvi_cad": 1, "mvi_neac": 1, "pending": 4}]


def test_confirm_reconfirm_and_remove(store):
    person = cases(store)["1000002"]["people"][0]
    with pytest.raises(ValueError, match="referência"):
        store.review_mvi_cad(person["natural_key"], person["row_hash"], "confirmed", "Homicídio doloso", "admin")
    store.review_mvi_cad(person["natural_key"], person["row_hash"], "confirmed", "Homicídio doloso", "admin",
                         "Laudo sintético do IML")
    assert total(store) == 2 and cases(store)["1000002"]["status"] == "contado"
    counted = next(item for item in cases(store)["1000001"]["people"] if item["counted"])
    store.review_mvi_cad(counted["natural_key"], counted["row_hash"], "confirmed", "Homicídio doloso", "admin")
    assert total(store) == 2 and cases(store)["1000001"]["reconfirmed"] == 1
    store.review_mvi_cad(counted["natural_key"], counted["row_hash"], "rejected", None, "admin", "Morte natural no laudo")
    assert total(store) == 1 and cases(store)["1000001"]["status"] == "descartado"


def test_manual_victim_counts_once_and_gives_way_to_cad(store):
    args = (2026, "1000005", "", "Homicídio doloso", "Laudo sintético do IML", None, "admin")
    with pytest.raises(ValueError, match="não encontrada"):
        store.add_manual_mvi(2026, "9999999", *args[2:])
    with pytest.raises(ValueError, match="já está"):
        store.add_manual_mvi(2026, "1000002", "Beto Ficticio Reis", *args[3:])
    store.add_manual_mvi(*args)
    item = cases(store)["1000005"]
    assert total(store) == 2 and item["status"] == "contado" and item["people"][0]["manual"]
    assert not [row for row in store.iml_candidates("2026-01-01", "2026-01-31") if "identificada" in row["victim"]]
    store = Store(store.path)  # reabrir o GTB não desfaz a inclusão
    assert total(store) == 2
    store.import_file("mvi_cad", "novo.csv", (BASE + row(1000005, "HOMICÍDIO", "Davi Fictício Sá", "S")).encode())
    assert total(store) == 2
    assert [person["victim"] for person in cases(store)["1000005"]["people"]] == ["Davi Fictício Sá"]
    created = store.add_manual_mvi(2026, "1000003", "Eva Fictícia", *args[3:])
    person = cases(store)["1000003"]["people"][0]
    store.review_mvi_cad(created["natural_key"], person["row_hash"], "rejected", None, "admin")
    assert total(store) == 2 and cases(store)["1000003"]["people"] == []


def test_dismiss_and_reopen_occurrence(store):
    with pytest.raises(ValueError, match="motivo"):
        store.dismiss_homicide(2026, "1000005", "curto", "admin")
    store.dismiss_homicide(2026, "1000005", "Ocorrência duplicada no CAD", "admin")
    assert cases(store)["1000005"]["status"] == "descartado"
    store.dismiss_homicide(2026, "1000005", "", "admin", undo=True)
    assert cases(store)["1000005"]["status"] == "sem_vitima"


def test_death_reported_later_by_cad_is_not_held_as_homonym(store):
    updated = BASE.replace("Beto Fictício Reis;30;VITIMA;;", "Beto Fictício Reis;30;VITIMA;S;")
    result = store.import_file("mvi_cad", "atualizado.csv", updated.encode())
    assert result["updated"] == 1 and total(store) == 2
    # Homônimo de verdade (outra idade) continua retido.
    other = updated.replace("Beto Fictício Reis;30;", "Beto Fictício Reis;61;")
    assert store.import_file("mvi_cad", "homonimo.csv", other.encode())["updated"] == 0


def test_same_person_twice_keeps_the_line_with_death(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    store.import_file("mvi_cad", "cad.csv", (HEAD + row(1, "HOMICÍDIO", "Ana Fictícia") + row(1, "HOMICÍDIO", "Ana Fictícia", "S")).encode())
    assert total(store) == 1
