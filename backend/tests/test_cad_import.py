"""A entrada CAD exige sessão local autorizada e período válido."""

import json
import os
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from gtb.api import main
from gtb.cad.automation import CadImportManager, check_period
from gtb.db.store import Store


def test_cad_period_rejects_invalid_and_reversed_dates():
    check_period("2026-11-01", "2026-11-03")
    with pytest.raises(ValueError):
        check_period("2026-02-30", "2026-03-01")
    with pytest.raises(ValueError):
        check_period("2026-11-03", "2026-11-01")


def test_cad_start_rejects_bad_input_without_opening_browser(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    monkeypatch.setattr(main, "cad_import", manager)
    client = TestClient(main.app)
    response = client.post("/cad/start", json={
        "cpf": "12345678901", "password": "synthetic-only", "start_date": "2026-11-03",
        "end_date": "2026-11-01",
    })
    assert response.status_code == 422
    assert manager.status()["phase"] == "idle"
    assert client.get("/cad/status").json()["result"] is None


def test_viewer_cannot_start_cad(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    monkeypatch.setattr(main, "cad_import", manager)

    class ViewerAuth:
        def has_users(self):
            return True

        def user_for_token(self, _token):
            return {"username": "synthetic-viewer", "role": "viewer"}

    monkeypatch.setattr(main, "auth_manager", ViewerAuth())
    client = TestClient(main.app)
    response = client.post("/cad/start", json={
        "cpf": "12345678901", "password": "synthetic-only", "start_date": "2026-11-01",
        "end_date": "2026-11-03",
    })
    assert response.status_code == 403
    assert client.post("/cad/session", json={"cpf": "12345678901", "password": "synthetic-only"}).status_code == 403
    assert manager.status()["phase"] == "idle"


def test_cad_session_shortcut_only_logs_in_and_reuses_open_session(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    with pytest.raises(ValueError, match="CPF"):
        manager.start_session("123", "synthetic-only", "operador-a")
    assert manager.worker is None
    assert manager._run_job(object(), ("session", ())) is True
    assert manager.status()["phase"] == "ready" and manager.status()["progress"] == 100
    release = threading.Event()
    manager.worker = threading.Thread(target=release.wait, daemon=True)
    manager.worker.start()
    try:
        manager.session_active = True
        manager.session_owner = "operador-a"
        with pytest.raises(ValueError, match="outro perfil"):
            manager.start_session("", "", "operador-b")
        assert manager.start_session("", "", "operador-a")["session_active"] is True
        assert manager.commands.empty()  # sessão já aberta: nada a consultar
    finally:
        release.set()
        manager.worker.join(timeout=2)


class FakeContext:
    """Contexto do navegador com cookies sintéticos do CAD e de outro site."""

    def __init__(self):
        self.added: list[dict] = []

    def cookies(self):
        return [{"name": "PHPSESSID", "value": "sintetico", "domain": "analisacad.seguranca.al.gov.br",
                 "path": "/", "expires": -1, "httpOnly": True, "secure": True, "sameSite": "Lax"},
                {"name": "outro", "value": "x", "domain": "exemplo.invalid", "path": "/", "expires": -1,
                 "httpOnly": False, "secure": False, "sameSite": "Lax"}]

    def add_cookies(self, cookies):
        self.added.extend(cookies)


def sealed(monkeypatch):
    from gtb.cad import automation
    monkeypatch.setattr(automation, "protect", lambda value, decrypt=False: value[::-1])


def test_cad_session_is_kept_for_24_hours_after_token(tmp_path, monkeypatch):
    sealed(monkeypatch)
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager._save_session(FakeContext())
    assert not manager.session_file.exists()  # sem token confirmado não guarda nada
    manager.token_at = time.time() - 3600
    manager._save_session(FakeContext())
    stored = manager.session_file.read_text(encoding="utf-8")
    assert "sintetico" not in stored and "exemplo.invalid" not in stored
    reopened = CadImportManager(Store(tmp_path / "gtb2.duckdb"), tmp_path)
    assert reopened.status()["token_valid_until"] is not None
    context = FakeContext()
    assert reopened._restore_session(context) is True
    assert [cookie["name"] for cookie in context.added] == ["PHPSESSID"]
    assert reopened.forget_session()["token_valid_until"] is None
    assert not reopened.session_file.exists()


def test_cad_expired_token_session_is_discarded(tmp_path, monkeypatch):
    sealed(monkeypatch)
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager.token_at = time.time() - 3600
    manager._save_session(FakeContext())
    data = json.loads(manager.session_file.read_text(encoding="utf-8"))
    data["token_at"] = time.time() - 25 * 3600
    manager.session_file.write_text(json.dumps(data), encoding="utf-8")
    reopened = CadImportManager(Store(tmp_path / "gtb2.duckdb"), tmp_path)
    assert reopened.status()["token_valid_until"] is None
    context = FakeContext()
    assert reopened._restore_session(context) is False and context.added == []
    assert not reopened.session_file.exists()


def test_cad_token_time_counts_only_when_a_token_was_sent(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    class Page:
        url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_blank_menu_respons/cad_blank_menu_respons.php"

        def is_closed(self):
            return False

    manager._await_access(Page())
    assert manager.token_at is None  # entrou sem token: não sabe quando o token vence
    manager.token_sent = True
    manager._await_access(Page())
    assert abs(manager.token_at - time.time()) < 5


def test_cad_session_with_windows_protection_round_trip(tmp_path):
    if os.name != "nt":
        pytest.skip("DPAPI só existe no Windows")
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager.token_at = time.time()
    manager._save_session(FakeContext())
    context = FakeContext()
    assert manager._restore_session(context) is True and context.added[0]["value"] == "sintetico"


def test_cad_progress_is_monotonic_and_only_finishes_on_completion(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    assert manager.status()["progress"] == 0
    manager._set("filtering", "Consulta", progress=40)
    manager._set("filtering", "Aguardando", progress=32)
    assert manager.status()["progress"] == 40
    manager._set("importing", "Gravando", progress=95)
    assert manager.status()["progress"] == 95
    manager._set("complete", "Concluído", {"inserted": 1}, progress=100)
    assert manager.status()["progress"] == 100


def test_cad_column_progress_uses_confirmed_selection(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    counts = iter([2, 1, 1, 0, 0])
    inventory = lambda: {"count": next(counts), "from": {"x": 1, "y": 1},
                         "to": {"x": 2, "y": 2}}
    monkeypatch.setattr(manager, "_action", lambda *_args: inventory())

    class Mouse:
        def __init__(self):
            self.moves = []

        def move(self, *_args, **kwargs):
            self.moves.append(kwargs)

        def down(self):
            pass

        def up(self):
            pass

    class Page:
        def __init__(self):
            self.mouse = Mouse()
            self.waits = []

        def evaluate(self, _script):
            return {"width": 10, "height": 10}

        def wait_for_timeout(self, milliseconds):
            self.waits.append(milliseconds)

    page = Page()
    manager._select_all_columns(page)
    assert manager.status()["progress"] == 70
    assert manager.status()["message"] == "Todas as colunas foram selecionadas."
    assert page.waits[:3] == [150, 100, 350]
    assert any(move.get("steps") == 24 for move in page.mouse.moves)


def test_cad_cancel_releases_query_and_keeps_authenticated_session(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager.session_active = True
    manager._set("filtering", "Consultando", progress=40)
    assert manager.cancel()["phase"] == "cancelling"
    class Page:
        url = "https://analisacad.seguranca.al.gov.br/app/cad/consulta/"
        def is_closed(self):
            return False
    monkeypatch.setattr(manager, "_download_and_import", lambda *_args: manager._check_stop())
    assert manager._run_import(Page(), "2026-11-01", "2026-11-03") is True
    assert manager.status()["phase"] == "cancelled"
    assert manager.status()["session_active"] is True


def test_cad_reuses_session_without_credentials_and_blocks_other_local_profile(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    release = threading.Event()
    manager.worker = threading.Thread(target=release.wait, daemon=True)
    manager.worker.start()
    try:
        manager.session_active = True
        manager.session_owner = "operador-a"
        manager._set("complete", "Lote concluído", progress=100)
        assert manager.status("operador-b")["session_active"] is False
        with pytest.raises(ValueError, match="outro perfil"):
            manager.start("", "", "2026-11-01", "2026-11-03", "operador-b")
        status = manager.start("", "", "2026-11-01", "2026-11-03", "operador-a")
        assert status["phase"] == "filtering"
        assert status["session_active"] is True
        assert manager.commands.get_nowait() == ("import", ("2026-11-01", "2026-11-03", ["ocorrencias"]))
        assert manager.disconnect("operador-a")["phase"] == "disconnecting"
    finally:
        release.set()
        manager.worker.join(timeout=2)


def test_cad_rejects_empty_or_unknown_sources_before_opening_browser(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    for sources in ([], ["desconhecida"], ["drogas", "drogas"]):
        with pytest.raises(ValueError, match="Marque ocorrências"):
            manager.start("12345678901", "synthetic-only", "2026-11-01", "2026-11-03",
                          "operador", sources)
    assert manager.worker is None


def test_cad_arms_uses_advanced_search_and_imports_arms_xls(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    actions = []

    class Page:
        url = ""

        def goto(self, url, **_kwargs):
            self.url = url

        def wait_for_timeout(self, _milliseconds):
            pass

    class Download:
        suggested_filename = "armas.xls"

        def failure(self):
            return None

        def save_as(self, path):
            path.write_bytes(b"synthetic XLS content")

    monkeypatch.setattr(manager, "_wait_control", lambda _page, label, *_args: actions.append(label) or (
        "Exportação" if label == ("Exportação", "XLS") else None))
    monkeypatch.setattr(manager, "_action", lambda _page, action, _message, options=None,
                        **_kwargs: actions.append((action, options)) or {"ok": True})
    monkeypatch.setattr(manager, "_select_all_columns", lambda _page, source: actions.append(("select_all", source)))
    monkeypatch.setattr(manager, "_request_xls_download", lambda _page: Download())
    monkeypatch.setattr(manager.store, "import_file", lambda *args, **kwargs: (
        actions.append(("import", args, kwargs)) or
        {"row_count": 1, "inserted": 1, "updated": 0, "quarantined": 0, "repeated": False}))

    page = Page()
    result = manager._download_and_import(page, "2026-11-01", "2026-11-10", "armas")
    assert page.url.endswith("/cad_grid_arma_boletim/")
    assert actions.index(("Pesquisa Avançada", "Pesquisar")) < actions.index(("advancedSearch", None))
    assert ("dispatchUnit", None) in actions
    assert ("titular", None) not in actions
    assert ("select_all", "armas") in actions
    assert ("columns", {"grade": "armas"}) in actions
    assert ("exportMenu", None) in actions
    assert ("import", ("armas", "armas.xls", b"synthetic XLS content", "partial"),
            {"require_accepted": True}) in actions
    assert result["inserted"] == 1


def test_cad_drugs_uses_available_search_button_and_imports_xls(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    actions = []

    class Page:
        url = ""

        def goto(self, url, **_kwargs):
            self.url = url

        def wait_for_timeout(self, _milliseconds):
            pass

    class Download:
        suggested_filename = "drogas.xls"

        def failure(self):
            return None

        def save_as(self, path):
            path.write_bytes(b"synthetic XLS content")

    def wait_control(_page, label, *_args):
        actions.append(("wait", label))
        if label == ("Exportação", "XLS"):
            return "Exportação"
        return "Pesquisar" if isinstance(label, tuple) else label

    monkeypatch.setattr(manager, "_wait_control", wait_control)
    monkeypatch.setattr(manager, "_action", lambda _page, action, _message, options=None,
                        **_kwargs: actions.append((action, options)) or {"ok": True})
    monkeypatch.setattr(manager, "_select_all_columns", lambda _page, source: actions.append(("select_all", source)))
    monkeypatch.setattr(manager, "_request_xls_download", lambda _page: Download())
    monkeypatch.setattr(manager.store, "import_file", lambda *args, **kwargs: (
        actions.append(("import", args, kwargs)) or
        {"row_count": 1, "inserted": 1, "updated": 0, "quarantined": 0, "repeated": False}))

    result = manager._download_and_import(Page(), "2026-11-01", "2026-11-12", "drogas")
    assert ("wait", ("Pesquisa Avançada", "Pesquisar")) in actions
    assert ("dateRangeMode", None) in actions
    assert ("dispatchUnit", None) in actions
    assert ("titular", None) in actions
    assert actions.index(("titular", None)) < actions.index(("search", None))
    assert ("select_all", "drogas") in actions
    assert ("import", ("drogas", "drogas.xls", b"synthetic XLS content", "partial"),
            {"require_accepted": True}) in actions
    assert result["inserted"] == 1


def test_cad_imports_both_selected_sources_in_order(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    imported = []
    def fake_import(_page, _first, _last, source, _seed_live=False):
        imported.append(source)
        return {"row_count": 2, "inserted": 1, "updated": 0, "quarantined": 1,
                "repeated": False}
    monkeypatch.setattr(manager, "_download_and_import", fake_import)
    assert manager._run_import(object(), "2026-11-01", "2026-11-03",
                               ["ocorrencias", "drogas"]) is True
    assert imported == ["ocorrencias", "drogas"]
    result = manager.status()["result"]
    assert result["sources"] == imported
    assert result["row_count"] == 4
    assert manager.status()["phase"] == "complete"


def test_cad_cannot_cancel_started_database_write(tmp_path):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    manager._set("importing", "Gravando", progress=95)
    with pytest.raises(ValueError, match="gravação do lote já começou"):
        manager.cancel()


def test_cad_captures_xls_download_started_by_xls_click(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    class Events:
        def __init__(self):
            self.handlers = {}
        def on(self, name, callback):
            self.handlers.setdefault(name, []).append(callback)
        def remove_listener(self, name, callback):
            self.handlers[name].remove(callback)
        def emit(self, name, value):
            for callback in self.handlers.get(name, []):
                callback(value)
    class Page(Events):
        def __init__(self):
            super().__init__()
            self.context = Events()
            self.context.pages = [self]
        def wait_for_timeout(self, _milliseconds):
            pass
    page = Page()
    download = object()
    monkeypatch.setattr(manager, "_action", lambda *_args, **_kwargs: page.emit("download", download))
    assert manager._request_xls_download(page) is download
    assert manager.status()["phase"] == "downloading"


def test_cad_clicks_baixar_inside_export_frame(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    download = object()
    class Events:
        def __init__(self):
            self.handlers = {}
        def on(self, name, callback):
            self.handlers.setdefault(name, []).append(callback)
        def remove_listener(self, name, callback):
            self.handlers[name].remove(callback)
        def emit(self, name, value):
            for callback in self.handlers.get(name, []):
                callback(value)
    class Locator:
        @property
        def first(self):
            return self
        def is_visible(self):
            return True
        def click(self, **_kwargs):
            page.emit("download", download)
    class Frame:
        url = "https://analisacad.seguranca.al.gov.br/exportacao/"
        def get_by_role(self, role, **_kwargs):
            return Locator() if role == "button" else None
        def get_by_text(self, *_args, **_kwargs):
            return None
    class Page(Events):
        url = "https://analisacad.seguranca.al.gov.br/consulta/"
        def __init__(self):
            super().__init__()
            self.frames = [Frame()]
            self.context = Events()
            self.context.pages = [self]
        def is_closed(self):
            return False
        def wait_for_timeout(self, _milliseconds):
            pass
    page = Page()
    monkeypatch.setattr(manager, "_action", lambda *_args, **_kwargs: None)
    assert manager._request_xls_download(page) is download


def test_cad_waits_for_large_xls_beyond_two_minutes(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    elapsed = [0.0]
    download = object()
    monkeypatch.setattr("gtb.cad.automation.time", SimpleNamespace(monotonic=lambda: elapsed[0]))
    monkeypatch.setattr(manager, "_action", lambda *_args, **_kwargs: None)

    class Events:
        def __init__(self):
            self.handlers = {}
        def on(self, name, callback):
            self.handlers.setdefault(name, []).append(callback)
        def remove_listener(self, name, callback):
            self.handlers[name].remove(callback)
        def emit(self, name, value):
            for callback in self.handlers.get(name, []):
                callback(value)

    class Page(Events):
        url = "https://analisacad.seguranca.al.gov.br/consulta/"
        def __init__(self):
            super().__init__()
            self.frames = []
            self.context = Events()
            self.context.pages = [self]
        def is_closed(self):
            return False
        def wait_for_timeout(self, _milliseconds):
            elapsed[0] += 30
            if elapsed[0] >= 180:
                self.emit("download", download)

    assert manager._request_xls_download(Page()) is download
    assert elapsed[0] >= 180


def test_cad_mvi_uses_envolvidos_grid_with_unit_and_mvi_natures(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    actions = []

    class Page:
        url = ""

        def goto(self, url, **_kwargs):
            self.url = url

        def wait_for_timeout(self, _milliseconds):
            pass

    class Download:
        suggested_filename = "cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa.xls"

        def failure(self):
            return None

        def save_as(self, path):
            path.write_bytes(b"synthetic XLS content")

    def action(_page, name, _message, options=None, **_kwargs):
        actions.append((name, options))
        return {"ok": True}

    monkeypatch.setattr(manager, "_wait_control", lambda _page, label, *_args: (
        actions.append(("wait", label)) or ("XLS" if label == ("Exportação", "XLS")
                                            else "Filtrar" if isinstance(label, tuple) else label)))
    monkeypatch.setattr(manager, "_action", action)
    monkeypatch.setattr(manager, "_select_all_columns", lambda _page, source: actions.append(("select_all", source)))
    monkeypatch.setattr(manager, "_request_xls_download", lambda _page: Download())
    monkeypatch.setattr(manager.store, "import_file", lambda *args, **kwargs: (
        actions.append(("import", args[0], args[1])) or
        {"row_count": 3, "inserted": 3, "updated": 0, "quarantined": 0, "repeated": False}))

    page = Page()
    result = manager._download_and_import(page, "2026-11-01", "2026-11-30", "mvi_cad")
    assert page.url.endswith("/cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa/")
    assert ("wait", ("Filtrar", "Pesquisa Avançada", "Pesquisar")) in actions
    assert actions.index(("mviUnit", None)) < actions.index(("filter", None))
    assert ("dispatchUnit", None) not in actions and ("scope", None) not in actions
    assert ("mviNatures", None) not in actions  # como na exportação manual, sem filtro de tipificação
    assert actions.index(("dateRangeValues", {"startDate": "2026-11-01", "endDate": "2026-11-30"})) < actions.index(("filter", None))
    assert ("titular", None) not in actions
    assert ("columns", {"grade": "mvi_cad"}) in actions
    assert ("exportMenu", None) not in actions  # a grade de envolvidos mostra XLS na barra
    assert ("import", "mvi_cad", "cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa.xls") in actions
    assert result["inserted"] == 3


def test_cad_mvi_stops_without_unit_filter(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    def action(_page, name, _message, options=None, **_kwargs):
        if name == "mviUnit":
            raise ValueError("Campos vistos: Unidade Responsável.")
        return {"ok": True}

    monkeypatch.setattr(manager, "_action", action)
    with pytest.raises(ValueError, match="Campos vistos: Unidade Responsável.*interrompida"):
        manager._mvi_unit(object())


def test_cad_wait_timeout_lists_visible_buttons(tmp_path, monkeypatch):
    from gtb.cad import automation
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    monkeypatch.setattr(automation.time, "monotonic", iter([0, 1]).__next__)

    class Page:
        url = automation.CAD_ORIGIN + "/app/cad/cad_grid_tb_ocor_despc_envl_envolvidos_pesquisa/"
        frames = None

        def is_closed(self):
            return False

        def evaluate(self, _script):
            return ["Limpar", "Filtrar"]

    with pytest.raises(TimeoutError, match="Botões visíveis na tela: Limpar, Filtrar"):
        manager._wait_control(Page(), ("Pesquisar",), timeout=0)


def test_cad_auto_update_plan_covers_only_cad_sources_without_import_today():
    from datetime import date

    from gtb.cad.automation import auto_update_plan

    plan = auto_update_plan({"ocorrencias": "2026-12-10", "drogas": "2026-12-13", "armas": "2026-12-12",
                             "mvi_cad": None, "mvi_neac": "2026-01-01"}, date(2026, 12, 13))
    assert plan == {"sources": ["ocorrencias", "armas"], "missing": ["mvi_cad"],
                    "start_date": "2026-12-03", "end_date": "2026-12-13"}
    assert auto_update_plan({"ocorrencias": "2025-01-01", "drogas": "2026-12-13", "armas": "2026-12-13",
                             "mvi_cad": "2026-12-13"}, date(2026, 12, 13))["start_date"] == "2026-06-16"
    assert auto_update_plan({source: "2026-12-13" for source in ("ocorrencias", "drogas", "armas", "mvi_cad")},
                            date(2026, 12, 13))["sources"] == []


def test_cad_auto_reuses_saved_token_or_asks_for_login(tmp_path, monkeypatch):
    sealed(monkeypatch)
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    started = []
    monkeypatch.setattr(manager, "_run", lambda *args: started.append(args))
    status = manager.start_auto("operador-a")
    assert status["login_required"] is True and manager.worker is None  # sem token guardado: pede a entrada
    manager.token_at = time.time() - 3600
    manager._save_session(FakeContext())
    status = manager.start_auto("operador-a")
    manager.worker.join(timeout=2)
    assert status["login_required"] is False
    assert started == [("", "", ("auto", ()))]  # token em vigor: entra sem CPF, senha nem token


def test_cad_auto_runs_once_a_day_on_open_session_and_turns_live_on(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    release = threading.Event()
    manager.worker = threading.Thread(target=release.wait, daemon=True)
    manager.worker.start()
    try:
        manager.session_active = True
        manager.session_owner = "operador-a"
        manager._set("ready", "Sessão do CAD ativa.", progress=100)
        assert manager.start_auto("operador-b")["login_required"] is False
        assert manager.commands.empty()
        manager.start_auto("operador-a")
        assert manager.commands.get_nowait() == ("auto", ())
        manager._set("ready", "Sessão do CAD ativa.", progress=100)
        manager.auto_day = time.strftime("%Y-%m-%d")
        manager.start_auto("operador-a")
        assert manager.commands.empty() and manager.live.enabled
    finally:
        release.set()
        manager.worker.join(timeout=2)


def test_cad_auto_job_turns_live_on_and_imports_stale_sources(tmp_path, monkeypatch):
    from datetime import date, timedelta

    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    monkeypatch.setattr(manager.store, "last_import_days", lambda sources: {
        "ocorrencias": yesterday, "drogas": date.today().isoformat(), "armas": date.today().isoformat(),
        "mvi_cad": None})
    monkeypatch.setattr(manager, "_run_live", lambda _page: True)
    imports = []
    monkeypatch.setattr(manager, "_run_import", lambda _page, start, end, sources, seed_live=False: (
        imports.append((start, end, sources, seed_live)), manager._set("complete", "Importação do CAD concluída.", progress=100))[0] or True)
    assert manager._run_job(object(), ("auto", ())) is True
    assert manager.live.enabled and manager.auto_day == date.today().isoformat()
    # Ocorrências entram no plano: a importação as traz (seed_live) e a leitura ao vivo à parte é dispensada.
    assert imports == [((date.today() - timedelta(days=8)).isoformat(), date.today().isoformat(), ["ocorrencias"], True)]
    message = manager.status()["message"]
    assert message.startswith("Atualização automática concluída") and "mvi_cad" in message


def test_cad_expired_token_logs_in_again_and_waits_for_new_token(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    steps = []
    monkeypatch.setattr(manager, "_login", lambda _page, cpf, password: steps.append(("login", cpf, password)))
    monkeypatch.setattr(manager, "_await_access", lambda _page: steps.append("token"))
    monkeypatch.setattr(manager, "_save_session", lambda _context: None)
    assert manager._relogin(object(), FakeContext()) is False  # sem senha na memória: pede nova entrada
    assert manager.status()["login_required"] is True and steps == []
    manager._access = ("12345678901", "synthetic-only")
    assert manager._relogin(object(), FakeContext()) is True
    assert steps == [("login", "12345678901", "synthetic-only"), "token"]
    status = manager.status()
    assert status["session_active"] is True and status["login_required"] is False
    manager.disconnect()
    assert manager._access == ("", "")


def test_store_reports_last_import_day_per_source(tmp_path):
    store = Store(tmp_path / "gtb.duckdb")
    assert store.last_import_days(["ocorrencias", "mvi_neac"]) == {"ocorrencias": None, "mvi_neac": None}


def test_cad_import_keeps_going_when_one_source_fails(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    tried = []

    class Page:
        url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_grid_arma_boletim/"

        def is_closed(self):
            return False

    def fake_import(_page, _first, _last, source, _seed_live=False):
        tried.append(source)
        if source == "armas":
            raise TimeoutError("O CAD não mostrou Colunas após a etapa anterior.")
        return {"row_count": 2, "inserted": 2, "updated": 0, "quarantined": 0, "repeated": False}

    monkeypatch.setattr(manager, "_download_and_import", fake_import)
    monkeypatch.setattr(manager, "_check_iml", lambda *_args: {})
    monkeypatch.setattr(manager, "_iml_message", lambda _result: "IML conferido.")
    assert manager._run_import(Page(), "2026-12-08", "2026-12-22", ["ocorrencias", "armas", "mvi_cad"]) is True
    status = manager.status()
    assert tried == ["ocorrencias", "armas", "mvi_cad"]  # armas falhou e o MVI CAD rodou mesmo assim
    assert status["phase"] == "complete"
    assert status["result"]["sources"] == ["ocorrencias", "mvi_cad"]
    assert "armas" in status["result"]["failed"]
    assert "Não concluída: armas" in status["message"] and "IML conferido." in status["message"]


def test_cad_import_reports_error_when_every_source_fails(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    class Page:
        url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_grid_arma_boletim/"

        def is_closed(self):
            return False

    def failing(*_args):
        raise ValueError("Falha sintética.")

    monkeypatch.setattr(manager, "_download_and_import", failing)
    assert manager._run_import(Page(), "2026-12-08", "2026-12-22", ["armas"]) is True
    status = manager.status()
    assert status["phase"] == "error" and "armas: Falha sintética." in status["message"]


def test_cad_empty_period_counts_as_checked_and_leaves_auto_plan(tmp_path, monkeypatch):
    from datetime import date

    from gtb.cad.automation import AUTO_SOURCES, auto_update_plan

    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    monkeypatch.setattr(manager, "_download_xls", lambda *_args: ("", b""))
    monkeypatch.setattr(manager.store, "import_file", lambda *_args, **_kwargs: pytest.fail("nada a gravar"))
    result = manager._download_and_import(object(), "2026-12-08", "2026-12-22", "armas")
    assert result["empty"] is True and result["row_count"] == 0
    monkeypatch.setattr(manager.store, "last_import_days", lambda sources: {
        source: "2026-12-15" for source in sources})
    days = manager.last_update_days(AUTO_SOURCES)
    assert days["armas"] == date.today().isoformat() and days["drogas"] == "2026-12-15"
    assert "armas" not in auto_update_plan(days, date.today())["sources"]


def test_cad_wait_results_detects_grid_without_records(tmp_path, monkeypatch):
    from gtb.cad import automation

    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    def no_columns(*_args):
        raise TimeoutError("O CAD não mostrou Colunas após a etapa anterior.")

    class Page:
        url = automation.CAD_ORIGIN + "/app/cad/cad_grid_arma_boletim/"
        frames = None
        text = "Pesquisa Avançada · Não há registros para exibir"

        def is_closed(self):
            return False

        def evaluate(self, _script, pattern):
            import re
            import unicodedata
            plain = "".join(char for char in unicodedata.normalize("NFD", self.text)
                            if unicodedata.category(char) != "Mn").upper()
            return re.search(pattern, plain) is not None

    monkeypatch.setattr(manager, "_wait_control", no_columns)
    page = Page()
    assert manager._wait_results(page) is False
    page.text = "Carregando a consulta"
    with pytest.raises(TimeoutError, match="Colunas"):
        manager._wait_results(page, timeout=0)


def test_cad_auto_updates_mvi_right_after_occurrences():
    from gtb.cad.automation import AUTO_SOURCES

    assert AUTO_SOURCES[:2] == ("ocorrencias", "mvi_cad")


def test_auto_ocorrencias_seeds_live_from_same_read(tmp_path, monkeypatch):
    """Primeira leitura do dia: a importação de ocorrências alimenta o painel ao vivo sem nova consulta."""
    from datetime import date, timedelta

    from test_imports import cad, csv_bytes

    from gtb.indicators.rules import key

    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
    today = date.today().strftime("%d/%m/%Y")
    yesterday = (date.today() - timedelta(days=1)).strftime("%d/%m/%Y")
    content = csv_bytes([
        cad(**{"Número da ocorrência": "HOJE-1", "Data da ocorrência": today}),
        cad(**{"Número da ocorrência": "ONTEM-1", "Data da ocorrência": yesterday}),
    ])
    monkeypatch.setattr(manager, "_download_xls", lambda *_args, **_kwargs: ("ocorrencias.csv", content))
    imported = []
    monkeypatch.setattr(manager.store, "import_file", lambda *args, **_kwargs: imported.append(args[0]) or
                        {"row_count": 2, "inserted": 2, "updated": 0, "quarantined": 0, "repeated": False})

    # Sem seed_live o painel ao vivo não é tocado (comportamento das importações manuais).
    manager._download_and_import(object(), "2026-01-01", date.today().isoformat(), "ocorrencias", False)
    assert manager.live.day == ""

    # Com seed_live só a ocorrência de hoje entra no painel, numa leitura única (sem consulta extra).
    manager._download_and_import(object(), "2026-01-01", date.today().isoformat(), "ocorrencias", True)
    assert manager.live.day == date.today().isoformat()
    assert manager.live.polls == 1
    assert set(manager.live.entries) == {key("HOJE-1")}
    assert imported == ["ocorrencias", "ocorrencias"]


def test_run_import_reports_new_mvi_cad_cases(tmp_path, monkeypatch):
    manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)

    def fake_import(_page, _first, _last, source, _seed_live=False):
        return {"row_count": 3, "inserted": 3, "updated": 1, "quarantined": 0, "repeated": False}

    monkeypatch.setattr(manager, "_download_and_import", fake_import)
    monkeypatch.setattr(manager, "_check_iml", lambda *_args: {})
    monkeypatch.setattr(manager, "_iml_message", lambda _result: "IML conferido.")
    assert manager._run_import(object(), "2026-01-01", "2026-01-31", ["mvi_cad"]) is True
    message = manager.status()["message"]
    assert "MVI CAD revisado: 3 caso(s) novo(s) no dashboard" in message
    assert "1 atualizado(s)" in message
