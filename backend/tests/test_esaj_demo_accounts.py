"""Contas da demonstração do eSAJ, com o Firebase Authentication simulado (sem internet)."""

import json
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

from gtb.api import main
from gtb.esaj import demo_accounts
from gtb.esaj.demo_accounts import AccountGone, DemoAccountError, DemoAccounts
from gtb.security.local_auth import ACTIVITY_ACTIONS


class FakeFirebase:
    """Guarda as contas como o Firebase: e-mail, senha, nome exibido e tokens."""

    def __init__(self):
        self.users: dict[str, dict] = {}
        self.calls: list[str] = []

    def __call__(self, url: str, payload: dict, form: bool = False) -> dict:
        action = "token" if form else url.split("accounts:")[1].split("?")[0]
        self.calls.append(action)
        if action == "signUp":
            if any(user["email"] == payload["email"] for user in self.users.values()):
                raise DemoAccountError("Este login já existe. Escolha outro.")
            uid = f"uid{len(self.users) + 1}"
            self.users[uid] = {"email": payload["email"], "password": payload["password"], "name": "", "refresh": f"r-{uid}-0"}
            return {"localId": uid, "idToken": f"id-{uid}", "refreshToken": f"r-{uid}-0"}
        if action == "token":
            uid = next((key for key, user in self.users.items() if user["refresh"] == payload["refresh_token"]), None)
            if not uid:
                raise AccountGone("A conta não existe mais no Firebase.")
            return {"id_token": f"id-{uid}"}
        uid = payload["idToken"].removeprefix("id-")
        if uid not in self.users:
            raise AccountGone("A conta não existe mais no Firebase.")
        user = self.users[uid]
        if action == "update":
            if "displayName" in payload:
                user["name"] = payload["displayName"]
            if "password" in payload:
                user["password"] = payload["password"]
                user["refresh"] = f"r-{uid}-{len(self.calls)}"  # trocar a senha invalida o token anterior
            return {"refreshToken": user["refresh"]}
        if action == "lookup":
            return {"users": [{"lastLoginAt": "1765900800000"}]}
        if action == "delete":
            del self.users[uid]
            return {}
        raise AssertionError(action)


@pytest.fixture
def fake(monkeypatch):
    firebase = FakeFirebase()
    monkeypatch.setattr(demo_accounts, "firebase", firebase)
    return firebase


def accounts(tmp_path) -> DemoAccounts:
    return DemoAccounts(tmp_path, seal=lambda value: "selado:" + value, unseal=lambda value: value.removeprefix("selado:"))


def test_creates_account_with_name_validity_and_no_password_on_disk(tmp_path, fake):
    store = accounts(tmp_path)
    result = store.create("  Maria   da Silva ", "maria.silva", 15, "admin")
    password = result["senha"]
    assert len(password) == 10 and any(c.isdigit() for c in password) and any(c.isupper() for c in password)
    user = fake.users[result["conta"]["uid"]]
    assert user["email"] == "maria.silva@demo-esaj.gtb2.invalid" and user["password"] == password
    validity = (demo_accounts.now().date() + timedelta(days=15)).isoformat()
    assert user["name"] == f"Maria da Silva|{validity}"  # a demonstração recusa a conta vencida pelo nome
    saved = (tmp_path / "esaj-demo" / "contas.json").read_text(encoding="utf-8")
    assert password not in saved and "selado:r-uid1-0" in saved
    assert result["conta"] == {"uid": "uid1", "login": "maria.silva", "nome": "Maria da Silva", "criada_por": "admin",
                               "validade": validity, "ativa": True, "ultimo_acesso": "",
                               "criada_em": json.loads(saved)[0]["criada_em"]}
    listed = store.list()
    assert listed[0]["ultimo_acesso"].startswith("2025-12-16")


def test_refuses_invalid_input_and_repeated_login(tmp_path, fake):
    store = accounts(tmp_path)
    for name, login, days in [("Jo", "joao", 10), ("João", "J", 10), ("João", "joão", 10), ("João", "joao", 0), ("João", "joao", 400)]:
        with pytest.raises(DemoAccountError):
            store.create(name, login, days, "admin")
    store.create("João Souza", "joao", 10, "admin")
    with pytest.raises(DemoAccountError, match="já existe"):
        store.create("Outro João", "joao", 10, "admin")
    assert fake.calls.count("signUp") == 1


def test_new_password_keeps_working_token_and_removal_deletes_in_firebase(tmp_path, fake):
    store = accounts(tmp_path)
    uid = store.create("Ana Lima", "ana", 30, "admin")["conta"]["uid"]
    reset = store.reset_password(uid)
    assert fake.users[uid]["password"] == reset["senha"]
    store.reset_password(uid)  # usa o token novo, guardado depois da primeira troca
    store.remove(uid)
    assert uid not in fake.users and store.list() == []


def test_expired_accounts_are_deleted_and_missing_ones_leave_the_list(tmp_path, fake, monkeypatch):
    store = accounts(tmp_path)
    old = store.create("Conta Antiga", "antiga", 1, "admin")["conta"]["uid"]
    store.create("Conta Nova", "nova", 30, "admin")
    gone = store.create("Apagada Fora", "fora", 30, "admin")["conta"]["uid"]
    del fake.users[gone]  # apagada direto no console do Firebase
    store.remove(gone)
    later = demo_accounts.now() + timedelta(days=3)
    monkeypatch.setattr(demo_accounts, "now", lambda: later)
    assert {row["login"]: row["ativa"] for row in store.list(False)} == {"nova": True, "antiga": False}
    assert store.expire() == ["antiga"]
    assert old not in fake.users and [row["login"] for row in store.list(False)] == ["nova"]


def test_api_is_admin_only_and_returns_password_once(monkeypatch, tmp_path, fake):
    class Accounts:
        role = "admin"

        def __init__(self):
            self.logged = []

        def has_users(self):
            return True

        def user_for_token(self, _token):
            return {"username": "admin", "role": self.role}

        def log_activity(self, *args):
            # Igual ao registro real: ação fora da lista é recusada (foi o defeito da 0.1.171).
            assert args[1] in ACTIVITY_ACTIONS
            self.logged.append(args)

    users = Accounts()
    monkeypatch.setattr(main, "auth_manager", users)
    monkeypatch.setattr(main, "demo_accounts", accounts(tmp_path))
    client = TestClient(main.app, headers={"Authorization": "Bearer sintetico"})
    created = client.post("/esaj-demo/accounts", json={"nome": "Visitante Um", "login": "visitante", "dias": 7})
    assert created.status_code == 200 and len(created.json()["senha"]) == 10
    listed = client.get("/esaj-demo/accounts").json()
    assert listed["page"] == "esaj-demo/" and "senha" not in json.dumps(listed) and "renovacao" not in json.dumps(listed)
    assert client.post("/esaj-demo/accounts", json={"nome": "Visitante Dois", "login": "visitante", "dias": 7}).status_code == 409
    uid = listed["items"][0]["uid"]
    assert client.post(f"/esaj-demo/accounts/{uid}/password").status_code == 200
    assert client.delete(f"/esaj-demo/accounts/{uid}").status_code == 200
    assert [entry[1] for entry in users.logged] == ["esaj_demo_conta"] * 3
    for role in ("analyst", "viewer", "esaj"):
        users.role = role
        assert client.get("/esaj-demo/accounts").status_code == 403
        assert client.post("/esaj-demo/accounts", json={"nome": "Sem Permissão", "login": "sem", "dias": 7}).status_code == 403
