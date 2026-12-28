"""Checagem IML e cruzamento MVI CAD × IML × NEAC, somente com dados sintéticos."""

import threading

import pytest

from gtb.cad.automation import CadImportManager
from gtb.cad.iml_check import (
    assess,
    iml_count,
    normalize_entry,
    similar_name,
    unaccented,
    wants_detail,
)
from gtb.db.store import Store

CAD_CSV = """Número da ocorrência;Data da ocorrência;Hora da ocorrência;Cidade ocorrência;Tipificação no despacho;Nome da vítima;Idade;Envolvimento;Óbito?;Texto do Complemento do Quimera
CAD-SYN-101;05/01/2026;18:35;Palmeira dos Índios;Homicídio doloso;Maria Aparecida Silva;30;Vítima;S;Vítima morreu após disparos.
CAD-SYN-102;06/01/2026;10:00;Igaci;Tentativa de homicídio;Joana Ribeiro Lima;25;Vítima;N;Vítima socorrida ao hospital.
CAD-SYN-103;07/01/2026;11:00;Igaci;Tentativa de homicídio;Pedro Fictício Souza;40;Vítima;N;Vítima socorrida.
CAD-SYN-103;07/01/2026;11:00;Igaci;Tentativa de homicídio;Autor Fictício;41;Autor;N;Autor fugiu.
"""
NEAC_CSV = """Número da ocorrência;Data;Hora;Cidade;Natureza;Nome Vítima;Idade;Relato
CAD-SYN-101;05/01/2026;21:45;Palmeira dos Índios;Homicídio doloso;Maria Aparecida Silva;30;Vítima morreu.
NEAC-SYN-102;20/01/2026;08:00;Igaci;Homicídio doloso;Joana Ribeiro Lima;25;Vítima morreu no hospital.
NEAC-SYN-104;09/01/2026;02:00;Igaci;Homicídio doloso;Helena Costa Silva;33;Vítima morreu.
"""


def entry(**values):
    base = {"cod_obito": "SYN1/2026", "tipo_entrada": "Cadáver", "tipo_morte": "Arma de Fogo",
            "nome": "MARIA APARECIDA SILVA", "data_entrada": "2026-01-06", "data_obito": "2026-01-05",
            "idade": 30, "mae": "MÃE FICTÍCIA"}
    return base | values


def mvi(**values):
    return {"victim": "Maria Aparecida Silva", "event_date": "2026-01-05", "kind": "mvi", "age": 30} | values


def test_panel_count_requires_current_search_and_treats_missing_iml_as_zero():
    panel = ("REGISTROS ENCONTRADOS:\nPOLICIA CIVIL(PPE): (3)\nPERICIA(IML): (2)\n"
             "30 ULTIMAS PESQUISAS:\nDT PESQUISA: 01-01-2026\nNOME: MARIA APARECIDA SILVA\nAPELIDO:\n")
    assert iml_count(panel, "Maria Aparecida Silva") == 2
    assert iml_count(panel, "Outra Pessoa Fictícia") is None
    assert iml_count(panel.replace("PERICIA(IML): (2)\n", ""), "MARIA APARECIDA SILVA") == 0
    assert iml_count("Filtro Nome Completo") is None
    assert unaccented("Cícero Fictício") == "CICERO FICTICIO"


def test_iml_row_normalization_and_name_similarity():
    raw = {"imlenv_cod_obito": "SYN1/2026", "vit_nom_vitima": "MARIA", "imlenv_dat_entrada": "06/01/2026",
           "imlenv_ano_idade": "30", "imlenv_dat_obito": "05/01/2026", "outra_coluna": "x"}
    assert normalize_entry(raw) == {"cod_obito": "SYN1/2026", "nome": "MARIA", "data_entrada": "2026-01-06",
                                    "idade": 30, "data_obito": "2026-01-05"}
    assert similar_name("Maria Aparecida Silva", "MARIA APARECIDA SILVA")
    assert similar_name("Maria Silva", "Maria Aparecida da Silva")
    assert not similar_name("Maria Silva", "José Maria Souza")
    assert not similar_name("Ravi Sintético", "Caio Ravi Sintético")
    assert wants_detail(mvi(), entry())
    assert not wants_detail(mvi(), entry(data_entrada="2025-01-06"))


def test_assess_confirms_death_and_discards_homonyms_by_age_and_date():
    result = assess(mvi(), [entry(), entry(cod_obito="SYN2/2020", data_obito="2020-01-01", data_entrada="2020-01-01"),
                            entry(cod_obito="SYN3/2026", idade=70)], count=3)
    assert result["status"] == "obito_confirmado"
    assert result["confidence"] == "alta"
    assert result["match"]["cod_obito"] == "SYN1/2026"
    assert "05/01/2026" in result["summary"]


def test_assess_attempt_states():
    attempt = mvi(kind="tentativa")
    later = entry(data_obito="2026-02-10", data_entrada="2026-02-10")
    assert assess(attempt, [later])["status"] == "tentativa_com_obito"
    injury = entry(tipo_entrada="Lesão Corp.", data_obito="", tipo_morte="")
    assert assess(attempt, [injury])["status"] == "lesao_registrada"
    assert assess(attempt, [])["status"] == "sem_registro_iml"
    assert assess(mvi(), [entry(), entry(cod_obito="SYN9/2026")])["status"] == "ambiguo"
    assert assess(mvi(), [entry(nome="MARIA APARECIDA DA SILVA SANTOS")])["status"] == "ambiguo"
    assert assess(mvi(), [], count=80, truncated=True)["status"] == "ambiguo"


def load(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    store.import_file("mvi_cad", "mvi-cad.csv", CAD_CSV.encode("utf-8"))
    store.import_file("mvi_neac", "mvi-neac.csv", NEAC_CSV.encode("utf-8"))
    return store


def test_candidates_cross_with_neac_and_list_neac_only(tmp_path):
    store = load(tmp_path)
    candidates = store.iml_candidates("2026-01-01", "2026-01-31")
    assert [(item["victim"], item["kind"]) for item in candidates] == [
        ("Pedro Fictício Souza", "tentativa"), ("Joana Ribeiro Lima", "tentativa"),
        ("Maria Aparecida Silva", "mvi")]
    report = store.iml_check_results("2026-01-01", "2026-01-31")
    verdicts = {item["victim"]: item["verdict"] for item in report["items"]}
    assert verdicts == {"Joana Ribeiro Lima": "tentativa_evoluiu", "Maria Aparecida Silva": "confirmado_neac",
                        "Pedro Fictício Souza": "pendente"}
    assert [row["victim"] for row in report["neac_only"]] == ["Helena Costa Silva"]

    maria = next(item for item in candidates if item["kind"] == "mvi")
    store.save_iml_check(maria, assess(maria, [entry()]), "admin")
    pedro = candidates[0]
    store.save_iml_check(pedro, assess(pedro, [entry(nome="PEDRO FICTICIO SOUZA", data_obito="2026-01-08",
                                                     data_entrada="2026-01-08", idade=40)]), "admin")
    report = store.iml_check_results("2026-01-01", "2026-01-31")
    verdicts = {item["victim"]: item["verdict"] for item in report["items"]}
    assert verdicts["Maria Aparecida Silva"] == "confirmado"
    assert verdicts["Pedro Fictício Souza"] == "tentativa_evoluiu"
    assert report["items"][0]["verdict"] == "tentativa_evoluiu"
    assert report["checked"] == 2
    assert store.iml_verdict("mvi", "sem_registro_iml", None) == "mvi_nao_confirmado"
    assert store.iml_verdict("mvi", "obito_confirmado", None) == "mvi_fora_neac"
    assert store.iml_verdict("tentativa", "erro", None) == "pendente"
    assert store.iml_verdict("mvi", "erro", {"natural_key": "n"}) == "confirmado_neac"


def test_iml_job_reuses_session_and_saves_each_victim(tmp_path, monkeypatch):
    store = load(tmp_path)
    manager = CadImportManager(store, tmp_path)
    release = threading.Event()
    manager.worker = threading.Thread(target=release.wait, daemon=True)
    manager.worker.start()
    try:
        manager.session_active, manager.session_owner = True, "admin"
        manager._set("complete", "Pronto", progress=100)
        with pytest.raises(ValueError, match="Nenhuma vítima"):
            manager.start_iml("", "", "2025-01-01", "2025-01-31", "admin")
        manager.start_iml("", "", "2026-01-01", "2026-01-31", "admin")
        assert manager.commands.get_nowait() == ("iml", ("2026-01-01", "2026-01-31", True, "admin"))
    finally:
        release.set()
        manager.worker.join(timeout=2)

    class Driver:
        def __init__(self, *_args):
            pass

        def open(self):
            pass

        def lookup(self, candidate):
            if candidate["victim"].startswith("Pedro"):
                raise TimeoutError("Tela sintética sem resposta")
            if candidate["kind"] == "mvi":
                return [entry()], 1, False
            return [], 0, False

    class Page:
        url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_cntr_busca_pessoas_envolvidas/"

        def is_closed(self):
            return False

    monkeypatch.setattr("gtb.cad.automation.ImlPageDriver", Driver)
    assert manager._run_iml(Page(), "2026-01-01", "2026-01-31", True, "admin") is True
    status = manager.status()
    assert status["phase"] == "complete"
    assert status["result"] == {"kind": "iml", "checked": 3, "deaths": 1, "errors": 1, "total": 3}
    report = store.iml_check_results("2026-01-01", "2026-01-31")
    by_name = {item["victim"]: item for item in report["items"]}
    assert by_name["Maria Aparecida Silva"]["verdict"] == "confirmado"
    assert by_name["Pedro Fictício Souza"]["iml"]["status"] == "erro"
    # Só as pendentes (e as com erro) voltam a ser consultadas.
    assert manager._run_iml(Page(), "2026-01-01", "2026-01-31", True, "admin") is True
    assert manager.status()["result"]["total"] == 1


def test_pending_rechecks_attempts_without_death_inside_window(tmp_path):
    from datetime import date
    store = load(tmp_path)
    candidates = store.iml_candidates("2026-01-01", "2026-01-31")
    for candidate in candidates:
        store.save_iml_check(candidate, assess(candidate, [entry()] if candidate["kind"] == "mvi" else []), "admin")
    # Fora da janela de 180 dias, nada é rechecado.
    assert store.iml_pending("2026-01-01", "2026-01-31", date(2099, 1, 1)) == []
    with store._connect() as db:
        db.execute("UPDATE cad_iml_checks SET checked_at = TIMESTAMP '2026-01-10 10:00:00'")
    # Três dias depois da última consulta, as tentativas sem óbito voltam à fila; o MVI confirmado não.
    due = [item["victim"] for item in store.iml_pending("2026-01-01", "2026-01-31", date(2026, 1, 14))]
    assert due == ["Pedro Fictício Souza", "Joana Ribeiro Lima"]
    assert store.iml_pending("2026-01-01", "2026-01-31", date(2026, 1, 12)) == []


def test_mvi_cad_import_confirms_new_victims_in_iml(tmp_path, monkeypatch):
    store = load(tmp_path)
    manager = CadImportManager(store, tmp_path)
    manager.session_owner = "admin"
    calls = []
    monkeypatch.setattr(manager, "_download_and_import", lambda *_args: {
        "row_count": 4, "inserted": 4, "updated": 0, "quarantined": 0, "repeated": False})

    def fake_check(_page, first, last, only_pending, owner):
        calls.append((first, last, only_pending, owner))
        return {"kind": "iml", "checked": 3, "deaths": 1, "errors": 0, "total": 3}
    monkeypatch.setattr(manager, "_check_iml", fake_check)
    assert manager._run_import(object(), "2026-01-01", "2026-01-31", ["ocorrencias"]) is True
    assert calls == []
    assert manager._run_import(object(), "2026-01-01", "2026-01-31", ["mvi_cad"]) is True
    assert calls == [("2025-08-04", "2026-01-31", True, "admin")]
    status = manager.status()
    assert status["phase"] == "complete"
    assert status["result"]["iml"]["deaths"] == 1
    assert "Checagem IML: 3 vítima(s), 1 com óbito no IML" in status["message"]


def test_neac_accepts_typos_only_in_same_city_and_age_and_feeds_iml_search(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    neac = [{"natural_key": "n1", "occurrence": "", "victim": "Taís Fictícia da Silva", "event_date": "2026-01-05",
             "municipality": "Igaci", "category": "Homicídio doloso", "age": 37},
            {"natural_key": "n2", "occurrence": "", "victim": "Otávio Rui dos Testes Júnior", "event_date": "2026-06-28",
             "municipality": "Município Sintético", "category": "Homicídio doloso", "age": 38},
            {"natural_key": "n3", "occurrence": "", "victim": "Ravi Sintético de Sena", "event_date": "2026-06-03",
             "municipality": "Igaci", "category": "Homicídio doloso", "age": 40}]
    base = {"kind": "mvi", "municipality": "Igaci"}
    typo = store.neac_match(base | {"victim": "Taís Fictícia da Sdilva", "event_date": "2026-01-05", "age": 37}, neac)
    assert typo["natural_key"] == "n1" and typo["fuzzy_name"] is True
    swapped = store.neac_match({"kind": "tentativa", "municipality": "Município Sintético", "victim": "Rui Otávio dos Testes Júnior",
                                "event_date": "2026-06-28", "age": None}, neac)
    assert swapped["natural_key"] == "n2"
    assert store.neac_match(base | {"victim": "Ravi Sintético Santos", "event_date": "2026-06-03", "age": 40}, neac)["natural_key"] == "n3"
    # Sem idade nas duas fontes, os dois primeiros nomes não bastam; outro município ou outra idade também não.
    assert store.neac_match(base | {"victim": "Ravi Sintético Santos", "event_date": "2026-06-03", "age": None}, neac) is None
    assert store.neac_match(base | {"victim": "Taís Fictícia da Sdilva", "event_date": "2026-01-05", "age": 37,
                                    "municipality": "Arapiraca"}, neac) is None
    assert store.neac_match(base | {"victim": "Taís Fictícia da Sdilva", "event_date": "2026-01-05", "age": 50}, neac) is None
    # A grafia do NEAC vira nome alternativo: a entrada do IML com o nome correto é aceita.
    candidate = mvi(victim="Taís Fictícia da Sdilva", age=37, alt_names=["Taís Fictícia da Silva"])
    result = assess(candidate, [entry(nome="TAÍS FICTÍCIA DA SILVA", idade=37)])
    assert result["status"] == "obito_confirmado"


def test_manual_confirmation_without_neac(tmp_path):
    store = load(tmp_path)
    store.import_file("mvi_cad", "extra.csv", (CAD_CSV.splitlines()[0] + "\nCAD-SYN-105;08/01/2026;09:00;Igaci;"
                      "Homicídio doloso;Bruno Sintético Alves;28;Vítima;S;Vítima morreu após disparos.\n").encode())
    period = ("2026-01-01", "2026-01-31")

    def by_name():
        return {item["victim"]: item for item in store.iml_check_results(*period)["items"]}

    def total():
        with store._connect() as db:
            return db.execute("""SELECT count(*) FROM record_versions WHERE source = 'mvi_cad'
                AND is_current AND eligible""").fetchone()[0]

    before = total()
    # MVI já contado: a conferência muda a conclusão, não a contagem.
    bruno = by_name()["Bruno Sintético Alves"]
    assert bruno["verdict"] == "pendente" and bruno["neac"] is None
    with pytest.raises(ValueError, match="anterior"):
        store.confirm_mvi_without_neac(bruno["natural_key"], "confirmado", "", "admin", "2026-01-01")
    store.confirm_mvi_without_neac(bruno["natural_key"], "confirmado", "Relato do CAD", "admin", "2026-01-08")
    bruno = by_name()["Bruno Sintético Alves"]
    assert bruno["verdict"] == "confirmado_manual"
    assert bruno["manual"]["origin"] == "corroboracao" and bruno["manual"]["death_date"] == "2026-01-08"
    assert total() == before
    store.confirm_mvi_without_neac(bruno["natural_key"], "descartado", "", "admin")
    bruno = by_name()["Bruno Sintético Alves"]
    assert (bruno["verdict"], bruno["review"]) == ("pendente", "rejected")

    # Tentativa sem NEAC nem IML: entra no MVI, segue como evolução e pode ser reaberta.
    pedro = by_name()["Pedro Fictício Souza"]
    store.review_mvi_cad(pedro["natural_key"], pedro["row_hash"], "confirmed", "Homicídio doloso", "admin",
                         "Informação do hospital", "2026-01-09")
    pedro = by_name()["Pedro Fictício Souza"]
    assert (pedro["kind"], pedro["verdict"], pedro["review"]) == ("tentativa", "confirmado_manual", "confirmed")
    assert pedro["manual"]["note"] == "Informação do hospital"
    assert total() == before + 1
    # Com NEAC, a tentativa confirmada continua na relação das que evoluíram.
    joana = by_name()["Joana Ribeiro Lima"]
    store.review_mvi_cad(joana["natural_key"], joana["row_hash"], "confirmed", "Homicídio doloso", "admin",
                         "NEAC 20/01/2026 sintético")
    assert by_name()["Joana Ribeiro Lima"]["verdict"] == "tentativa_evoluiu"
    store.review_mvi_cad(pedro["natural_key"], pedro["row_hash"], "pending", None, "admin")
    assert by_name()["Pedro Fictício Souza"]["manual"] is None
    assert total() == before + 1


def test_case_detail_gathers_narratives_people_and_fields(tmp_path):
    store = load(tmp_path)
    store.import_file("ocorrencias", "ocorrencias.csv", (
        "Número da ocorrência;Data da ocorrência;Cidade ocorrência;Natureza;Relato\n"
        "CAD-SYN-103;07/01/2026;Igaci;Tentativa de homicídio;Relato sintético da ocorrência vinculada.\n").encode())
    keys = {item["victim"]: item["natural_key"] for item in store.iml_candidates("2026-01-01", "2026-01-31")}
    pedro = store.iml_case_detail(keys["Pedro Fictício Souza"])
    assert pedro["narratives"][0] == {"source": "MVI CAD", "text": "Vítima socorrida.", "death_signal": False}
    assert [(person["name"], person["role"]) for person in pedro["people"]] == [("Autor Fictício", "Autor")]
    assert {"label": "Envolvimento", "value": "Vítima"} in pedro["highlights"]
    assert not any("Complemento" in field["label"] for field in pedro["fields"])
    assert "Relato sintético da ocorrência vinculada." in [row["text"] for row in pedro["narratives"]]
    joana = store.iml_case_detail(keys["Joana Ribeiro Lima"])
    assert ("NEAC", True) in [(row["source"], row["death_signal"]) for row in joana["narratives"]]
    with pytest.raises(ValueError, match="não encontrado"):
        store.iml_case_detail("inexistente")


def test_reimport_keeps_manual_decision_and_count(tmp_path):
    store = load(tmp_path)
    changed = CAD_CSV.replace("Vítima socorrida.\n", "Vítima socorrida ao HGE.\n")

    def pedro():
        return next(item for item in store.iml_check_results("2026-01-01", "2026-01-31")["items"]
                    if item["victim"] == "Pedro Fictício Souza")

    def count():
        return store.summary(2026)["mvi_cad"]

    assert count() == 1
    case = pedro()
    store.review_mvi_cad(case["natural_key"], case["row_hash"], "confirmed", "Feminicídio", "admin",
                         "Informação do hospital", "2026-01-09")
    assert count() == 2
    store.import_file("mvi_cad", "novo.csv", changed.encode())
    current = pedro()
    assert current["row_hash"] != case["row_hash"] and current["category"] == "Feminicídio"
    assert current["manual"]["note"] == "Informação do hospital" and current["manual"]["death_date"] == "2026-01-09"
    assert count() == 2

    # Base antiga em que a reimportação já tinha desfeito a decisão: recuperada na abertura, com cópia.
    with store._connect() as db:
        db.execute("DELETE FROM mvi_cad_reviews WHERE row_hash = ?", [current["row_hash"]])
        db.execute("DELETE FROM mvi_cad_review_evidence WHERE row_hash = ?", [current["row_hash"]])
        db.execute("UPDATE record_versions SET eligible = false WHERE row_hash = ? AND source = 'mvi_cad'",
                   [current["row_hash"]])
    assert count() == 1
    store = Store(tmp_path / "gtb.duckdb")
    assert count() == 2 and pedro()["review"] == "confirmed"
    assert len(list((tmp_path / "backups").glob("before-mvi-reviews-*"))) == 1

    # Reaberto, não volta sozinho em nova importação nem na abertura.
    store.review_mvi_cad(current["natural_key"], current["row_hash"], "pending", None, "admin")
    store.import_file("mvi_cad", "outro.csv", changed.replace("ao HGE", "ao hospital").encode())
    store = Store(tmp_path / "gtb.duckdb")
    assert count() == 1 and pedro()["manual"] is None

    # Descarte se mantém em mudança comum, mas cede quando o CAD passa a informar o óbito.
    case = pedro()
    store.review_mvi_cad(case["natural_key"], case["row_hash"], "rejected", None, "admin", "Vítima teve alta")
    store.import_file("mvi_cad", "alta.csv", changed.replace("ao HGE", "e liberada").encode())
    assert count() == 1 and pedro()["review"] == "rejected"
    store.import_file("mvi_cad", "obito.csv", CAD_CSV.replace(
        "Tentativa de homicídio;Pedro Fictício Souza;40;Vítima;N;Vítima socorrida.",
        "Homicídio doloso;Pedro Fictício Souza;40;Vítima;S;Vítima morreu após disparos.").encode())
    assert count() == 2 and pedro()["manual"] is None
