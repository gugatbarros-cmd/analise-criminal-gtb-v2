from fastapi.testclient import TestClient

from gtb.api import main
from gtb.security.local_auth import AuthManager


def test_update_requires_admin_and_refuses_active_import(tmp_path, monkeypatch):
    manager = AuthManager(tmp_path / "auth.sqlite3")
    manager.create_user("admin", "Abcdefg!2345", "admin")
    admin = manager.authenticate("admin", "Abcdefg!2345")
    manager.create_user("reader", "Reader!12345", "viewer", admin)
    reader = manager.authenticate("reader", "Reader!12345")
    monkeypatch.setattr(main, "auth_manager", manager)
    monkeypatch.setattr(main, "installed_updater_path", lambda: tmp_path / "atualizar-gtb.ps1")
    monkeypatch.setattr(main, "active_data_operations", 1)
    monkeypatch.setattr(main, "update_process", None)
    (tmp_path / "atualizar-gtb.ps1").write_text("", encoding="utf-8")
    client = TestClient(main.app)
    assert client.post("/system/update", headers={"Authorization": f"Bearer {reader['token']}"}).status_code == 403
    response = client.post("/system/update", headers={"Authorization": f"Bearer {admin['token']}"})
    assert response.status_code == 409
    assert "importação" in response.json()["detail"]


def test_update_status_reads_only_known_phases(tmp_path, monkeypatch):
    manager = AuthManager(tmp_path / "auth.sqlite3")
    manager.create_user("admin", "Abcdefg!2345", "admin")
    token = manager.authenticate("admin", "Abcdefg!2345")["token"]
    monkeypatch.setattr(main, "auth_manager", manager)
    status = tmp_path / "update-status.json"
    monkeypatch.setattr(main, "update_status_file", status)
    status.write_text('{"phase":"downloading","message":"Baixando...","progress":42}', encoding="utf-8")
    client = TestClient(main.app)
    assert client.get("/system/update/status", headers={"Authorization": f"Bearer {token}"}).json() == {
        "phase": "downloading", "message": "Baixando...", "progress": 42}
    status.write_text('{"phase":"downloading","message":"Baixando...","progress":120}', encoding="utf-8")
    assert client.get("/system/update/status", headers={"Authorization": f"Bearer {token}"}).json()["phase"] == "failed"


def test_updater_environment_drops_pyinstaller_state(monkeypatch):
    # Herdadas, essas variáveis fazem o GTB reiniciado reaproveitar a pasta temporária antiga.
    monkeypatch.setenv("_PYI_APPLICATION_HOME_DIR", r"C:\Temp\_MEI000001")
    monkeypatch.setenv("_PYI_ARCHIVE_FILE", r"C:\GTB\GTB2-Local.exe")
    monkeypatch.setenv("_PYI_PARENT_PROCESS_LEVEL", "1")
    monkeypatch.setenv("GTB_DATA_DIR", r"C:\dados-sinteticos")
    environment = main.child_environment()
    assert not [key for key in environment if key.upper().startswith("_PYI_")]
    assert environment["PYINSTALLER_RESET_ENVIRONMENT"] == "1"
    assert environment["GTB_DATA_DIR"] == r"C:\dados-sinteticos"


def test_esaj_reading_keeps_system_busy_for_auto_update(monkeypatch):
    monkeypatch.setattr(main, "active_data_operations", 0)
    monkeypatch.setattr(main, "update_process", None)
    monkeypatch.setattr(main, "cad_busy", lambda: False)
    phase = {"value": "reading"}
    monkeypatch.setattr(main.esaj, "status", lambda: {"phase": phase["value"]})
    assert main.system_busy()
    phase["value"] = "cancelling"
    assert main.system_busy()
    for idle in ("ready", "certificate", "idle", "error"):
        phase["value"] = idle
        assert not main.system_busy()
