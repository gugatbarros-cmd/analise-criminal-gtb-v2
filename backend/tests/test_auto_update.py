"""A atualização automática só instala versão nova com o sistema ocioso."""

from fastapi.testclient import TestClient

from gtb.api import main
from gtb.ops import auto_update
from gtb.ops.auto_update import AutoUpdater, parse_version


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def make(latest="0.1.116", busy=False, current="0.1.115"):
    clock = Clock()
    calls = {"launch": 0, "fetch": 0, "prefetch": 0}
    state = {"busy": busy, "latest": latest, "installing": True}

    def fetch():
        calls["fetch"] += 1
        return state["latest"]

    def launch():
        calls["launch"] += 1

    def prefetch():
        calls["prefetch"] += 1

    updater = AutoUpdater(current, fetch_latest=fetch, is_busy=lambda: state["busy"], launch=launch,
                          still_installing=lambda: state["installing"], prefetch=prefetch, clock=clock,
                          idle_seconds=600)
    return updater, clock, calls, state


def test_parse_version_accepts_tags():
    assert parse_version("v0.1.115") == (0, 1, 115)
    assert parse_version("0.1.9") == (0, 1, 9)
    assert parse_version("beta") is None


def test_installs_only_after_ten_idle_minutes():
    updater, clock, calls, _ = make()
    assert updater.tick() == "waiting-idle"
    assert updater.status()["pending_version"] == "0.1.116"
    clock.now += 300
    updater.touch()
    clock.now += 599
    assert updater.tick() == "waiting-idle"
    assert calls["launch"] == 0
    clock.now += 2
    assert updater.tick() == "installing"
    assert calls["launch"] == 1
    assert updater.tick() == "installing"
    assert calls["launch"] == 1


def test_does_not_install_while_import_or_cad_is_running():
    updater, clock, calls, state = make(busy=True)
    clock.now += 3600
    assert updater.tick() == "waiting-idle"
    state["busy"] = False
    assert updater.tick() == "installing"
    assert calls["launch"] == 1


def test_current_or_older_release_does_nothing():
    for latest in ("0.1.115", "0.1.114", None):
        updater, clock, calls, _ = make(latest=latest)
        clock.now += 3600
        assert updater.tick() == "current"
        assert calls["launch"] == 0


def test_network_failure_is_retried_later():
    updater, clock, _calls, state = make()

    def offline():
        raise OSError("sem rede")

    updater.fetch_latest = offline
    assert updater.tick() == "check-failed"
    updater.fetch_latest = lambda: state["latest"]
    clock.now += max(auto_update.CHECK_INTERVAL_SECONDS, 600) + 1
    assert updater.tick() == "installing"


def test_failed_install_allows_new_attempt_later():
    updater, clock, calls, state = make()
    clock.now += 3600
    assert updater.tick() == "installing"
    state["installing"] = False
    assert updater.tick() == "install-failed"
    clock.now += auto_update.RETRY_AFTER_FAILURE_SECONDS + 1
    state["installing"] = True
    assert updater.tick() == "installing"
    assert calls["launch"] == 2


def test_activity_endpoint_postpones_install_and_status_is_available():
    client = TestClient(main.app)
    headers = {"Authorization": "Bearer sintetico"}
    before = main.auto_updater.last_activity
    assert client.post("/system/activity", headers=headers).status_code == 200
    assert main.auto_updater.last_activity >= before
    status = client.get("/system/auto-update", headers=headers).json()
    assert status["enabled"] is False  # fora do aplicativo instalado


def serve_release(manifest):
    """Servidor local com manifesto (ou 404) e API sintéticos."""
    import json
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    calls = {"api": 0}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            if self.path.split("?")[0] == "/manifest" and manifest is not None:
                body = json.dumps(manifest).encode()
            elif self.path == "/api":
                calls["api"] += 1
                body = json.dumps({"tag_name": "v0.2.0", "assets": [{"name": "GTB2-Instalador-0.2.0.exe"}]}).encode()
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    return server, calls, {"manifest_url": f"{base}/manifest", "releases_url": f"{base}/api"}


def test_latest_version_prefers_manifest_and_falls_back_to_api():
    valid = {"version": "0.3.0", "installer": "GTB2-Instalador-0.3.0.exe", "size": 10, "sha256": "a" * 64}
    for manifest, expected, api_calls in [
        (valid, "0.3.0", 0),
        (None, "0.2.0", 1),
        ({**valid, "installer": "outro.exe"}, None, 0),
        ({**valid, "sha256": "curto"}, None, 0),
    ]:
        server, calls, urls = serve_release(manifest)
        try:
            assert auto_update.latest_release_version(5, **urls) == expected
        finally:
            server.shutdown()
        assert calls["api"] == api_calls


def test_new_version_is_downloaded_in_background_once_while_in_use():
    updater, clock, calls, _ = make()
    assert updater.tick() == "waiting-idle"
    assert calls["prefetch"] == 1
    for _ in range(5):
        clock.now += auto_update.CHECK_INTERVAL_SECONDS + 1
        updater.touch()
        assert updater.tick() == "waiting-idle"
    assert calls["prefetch"] == 1 and calls["launch"] == 0


def test_after_deadline_a_short_pause_is_enough():
    updater, clock, calls, _ = make()
    assert updater.tick() == "waiting-idle"
    # Uso contínuo: o sistema nunca fica 10 minutos parado.
    for _ in range(int(auto_update.DEADLINE_SECONDS // 300)):
        clock.now += 300
        updater.touch()
        assert updater.tick() == "waiting-idle"
    assert updater.status()["overdue"] is True
    clock.now += auto_update.DEADLINE_IDLE_SECONDS + 1
    assert updater.tick() == "installing"
    assert calls["launch"] == 1


def test_user_request_installs_without_waiting_but_respects_busy_system():
    updater, _clock, calls, state = make()
    assert updater.request_install() is False  # nenhuma versão conhecida ainda
    assert updater.tick() == "waiting-idle"
    state["busy"] = True
    assert updater.request_install() is True
    assert updater.tick() == "waiting-idle"
    state["busy"] = False
    updater.touch()
    assert updater.tick() == "installing"
    assert calls["launch"] == 1 and updater.status()["install_requested"] is False


def test_install_request_endpoint_is_refused_outside_installed_app():
    client = TestClient(main.app)
    response = client.post("/system/auto-update/install", headers={"Authorization": "Bearer sintetico"})
    assert response.status_code == 409
    status = client.get("/system/auto-update", headers={"Authorization": "Bearer sintetico"}).json()
    assert status["download"] == {"phase": "idle", "progress": None}


def test_prefetch_status_reads_progress_and_ready(tmp_path, monkeypatch):
    import json
    status_file = tmp_path / "update-prefetch.json"
    monkeypatch.setattr(main, "prefetch_status_file", status_file)
    monkeypatch.setattr(main, "prefetch_process", None)
    assert main.prefetch_status() == {"phase": "idle", "progress": None}
    status_file.write_text(json.dumps({"phase": "downloading", "progress": 40}), encoding="utf-8")
    assert main.prefetch_status() == {"phase": "idle", "progress": 40}
    status_file.write_text(json.dumps({"phase": "ready", "message": "ok"}), encoding="utf-8")
    assert main.prefetch_status() == {"phase": "ready", "progress": 100}
    status_file.write_text(json.dumps({"phase": "failed", "progress": 300}), encoding="utf-8")
    assert main.prefetch_status() == {"phase": "failed", "progress": None}


def test_stuck_updater_is_killed_after_maximum_time(monkeypatch):
    class Process:
        def __init__(self):
            self.alive, self.killed = True, False

        def poll(self):
            return None if self.alive else 1

        def kill(self):
            self.alive, self.killed = False, True

        def wait(self, timeout=None):
            return 1

    process = Process()
    monkeypatch.setattr(main.time, "monotonic", lambda: 10_000.0)
    assert main.end_if_stuck(process, 10_000.0 - 60) is True and not process.killed
    assert main.end_if_stuck(process, 10_000.0 - main.UPDATER_MAX_SECONDS - 1) is False
    assert process.killed
    assert main.end_if_stuck(None, 0) is False
