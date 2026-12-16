"""Contas individuais da demonstração do eSAJ (dados fictícios), no Firebase Authentication do projeto.

As contas existem só no login do Firebase: não têm o documento ``users/{uid}`` com perfil ativo, por isso
as regras do Firestore não lhes dão acesso a nenhuma base real (nem à consulta online do GTB). A
demonstração publicada lê apenas o arquivo de dados fictícios.

Sem o SDK administrativo (plano Spark, sem servidor), o GTB guarda neste computador, protegido pelo
Windows (DPAPI), o token de renovação de cada conta criada por ele; é com ele que troca a senha, lê o
último acesso e apaga a conta ao desativar ou quando vence a validade. A senha nunca é gravada.
"""
from __future__ import annotations

import base64
import json
import re
import secrets
import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from gtb.sync.cloud import API_KEY, protect

IDENTITY = "https://identitytoolkit.googleapis.com/v1/accounts:"
TOKEN_URL = "https://securetoken.googleapis.com/v1/token?key=" + API_KEY
# Login curto (ex.: joao.silva) vira o e-mail técnico do Firebase; o domínio .invalid não recebe e-mails.
LOGIN_DOMAIN = "demo-esaj.gtb2.invalid"
LOGIN_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9._-]{1,38}[a-z0-9])$")
MAX_DAYS = 365
PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"
FIREBASE_ERRORS = {
    "EMAIL_EXISTS": "Este login já existe. Escolha outro.",
    "OPERATION_NOT_ALLOWED": "O cadastro de contas por e-mail e senha está desligado no Firebase do projeto.",
    "TOO_MANY_ATTEMPTS_TRY_LATER": "Muitas tentativas seguidas. Aguarde alguns minutos.",
    "INVALID_EMAIL": "Login inválido.",
    "WEAK_PASSWORD": "Senha fraca.",
    "TOKEN_EXPIRED": "A conta foi alterada fora do GTB. Apague-a da lista e crie outra.",
    "USER_NOT_FOUND": "A conta não existe mais no Firebase.",
    "USER_DISABLED": "A conta foi desativada no Firebase.",
    "INVALID_REFRESH_TOKEN": "A conta foi alterada fora do GTB. Apague-a da lista e crie outra.",
}


class DemoAccountError(ValueError):
    """Falha que pode ser mostrada ao administrador."""


def firebase(url: str, payload: dict, form: bool = False) -> dict:
    headers = {"Content-Type": "application/x-www-form-urlencoded" if form else "application/json"}
    body = (urlencode(payload) if form else json.dumps(payload)).encode()
    try:
        with urlopen(Request(url, body, headers, method="POST"), timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        try:
            message = json.load(error).get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            message = ""
        code = str(message).split(" ")[0].split(":")[0]
        if code in {"USER_NOT_FOUND", "INVALID_REFRESH_TOKEN", "TOKEN_EXPIRED", "USER_DISABLED"}:
            raise AccountGone(FIREBASE_ERRORS[code]) from None
        raise DemoAccountError(FIREBASE_ERRORS.get(code, f"O Firebase recusou o pedido ({code or error.code}).")) from None
    except (URLError, TimeoutError, OSError) as error:
        raise DemoAccountError("Sem conexão com o Firebase. Confira a internet deste computador.") from error


class AccountGone(DemoAccountError):
    """A conta já não existe (ou foi mudada fora do GTB) no Firebase."""


def new_password() -> str:
    """Senha de 10 caracteres sem letras parecidas (0/O, 1/l), com maiúscula, minúscula e número."""
    while True:
        value = "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(10))
        if any(c.isupper() for c in value) and any(c.islower() for c in value) and any(c.isdigit() for c in value):
            return value


def login_email(login: str) -> str:
    return f"{login}@{LOGIN_DOMAIN}"


def now() -> datetime:
    return datetime.now(UTC)


class DemoAccounts:
    def __init__(self, folder: Path, seal=None, unseal=None):
        self.file = folder / "esaj-demo" / "contas.json"
        self.lock = threading.RLock()
        self.seal = seal or (lambda value: base64.b64encode(protect(value.encode())).decode())
        self.unseal = unseal or (lambda value: protect(base64.b64decode(value), decrypt=True).decode())
        self.last_access: dict[str, tuple[float, str]] = {}

    def _load(self) -> list[dict]:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def _save(self, accounts: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.file.with_suffix(".tmp")
        temporary.write_text(json.dumps(accounts, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(self.file)

    def _id_token(self, account: dict) -> str:
        result = firebase(TOKEN_URL, {"grant_type": "refresh_token", "refresh_token": self.unseal(account["renovacao"])}, form=True)
        return result["id_token"]

    @staticmethod
    def _public(account: dict, last_access: str = "") -> dict:
        expired = account["validade"] < now().date().isoformat()
        return {key: account[key] for key in ("uid", "login", "nome", "criada_em", "criada_por", "validade")} | {
            "ativa": not expired, "ultimo_acesso": last_access}

    def list(self, with_access: bool = True) -> list[dict]:
        with self.lock:
            accounts = self._load()
        rows = []
        for account in accounts:
            access = ""
            if with_access:
                cached = self.last_access.get(account["uid"])
                if cached and time.monotonic() - cached[0] < 300:
                    access = cached[1]
                else:
                    try:
                        user = firebase(IDENTITY + "lookup?key=" + API_KEY, {"idToken": self._id_token(account)})["users"][0]
                        stamp = int(user.get("lastLoginAt") or 0) / 1000
                        access = datetime.fromtimestamp(stamp, UTC).isoformat() if stamp else ""
                        self.last_access[account["uid"]] = (time.monotonic(), access)
                    except (DemoAccountError, KeyError, IndexError, OSError, ValueError):
                        access = ""
            rows.append(self._public(account, access))
        return sorted(rows, key=lambda row: row["criada_em"], reverse=True)

    def create(self, name: str, login: str, days: int, created_by: str) -> dict:
        name = " ".join((name or "").split())[:80]
        login = (login or "").strip().lower()
        if len(name) < 3:
            raise DemoAccountError("Informe o nome de quem vai usar a demonstração.")
        if not LOGIN_PATTERN.fullmatch(login):
            raise DemoAccountError("Login de 3 a 40 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado.")
        if not 1 <= int(days) <= MAX_DAYS:
            raise DemoAccountError(f"Validade de 1 a {MAX_DAYS} dias.")
        with self.lock:
            if any(account["login"] == login for account in self._load()):
                raise DemoAccountError("Este login já existe. Escolha outro.")
            password = new_password()
            valid_until = (now().date() + timedelta(days=int(days))).isoformat()
            created = firebase(IDENTITY + "signUp?key=" + API_KEY,
                               {"email": login_email(login), "password": password, "returnSecureToken": True})
            # Nome e validade vão no perfil da conta: a demonstração mostra o nome e recusa a conta vencida
            # mesmo se este computador estiver desligado no dia em que ela vence.
            try:
                updated = firebase(IDENTITY + "update?key=" + API_KEY,
                                   {"idToken": created["idToken"], "displayName": f"{name}|{valid_until}",
                                    "returnSecureToken": True})
            except DemoAccountError:
                try:  # não deixa conta solta no Firebase
                    firebase(IDENTITY + "delete?key=" + API_KEY, {"idToken": created["idToken"]})
                except DemoAccountError:
                    pass
                raise
            refresh = updated.get("refreshToken") or created["refreshToken"]
            account = {"uid": created["localId"], "login": login, "nome": name, "criada_em": now().isoformat(),
                       "criada_por": created_by, "validade": valid_until, "renovacao": self.seal(refresh)}
            accounts = self._load()
            accounts.append(account)
            self._save(accounts)
        return {"conta": self._public(account), "senha": password}

    def _find(self, uid: str) -> dict:
        account = next((item for item in self._load() if item["uid"] == uid), None)
        if not account:
            raise DemoAccountError("Conta não encontrada.")
        return account

    def reset_password(self, uid: str) -> dict:
        with self.lock:
            account = self._find(uid)
            password = new_password()
            result = firebase(IDENTITY + "update?key=" + API_KEY,
                              {"idToken": self._id_token(account), "password": password, "returnSecureToken": True})
            accounts = self._load()
            for item in accounts:
                if item["uid"] == uid:
                    item["renovacao"] = self.seal(result["refreshToken"])  # a troca de senha invalida o token antigo
            self._save(accounts)
        return {"conta": self._public(account), "senha": password}

    def remove(self, uid: str) -> None:
        """Apaga a conta no Firebase (o login para de funcionar na hora) e da lista local."""
        with self.lock:
            account = self._find(uid)
            try:
                firebase(IDENTITY + "delete?key=" + API_KEY, {"idToken": self._id_token(account)})
            except AccountGone:
                pass  # já não existe: só tira da lista
            self._save([item for item in self._load() if item["uid"] != uid])
            self.last_access.pop(uid, None)

    def expire(self) -> list[str]:
        """Apaga as contas com a validade vencida; as que falharem ficam para a próxima vez."""
        today = now().date().isoformat()
        removed = []
        for account in [item for item in self._load() if item["validade"] < today]:
            try:
                self.remove(account["uid"])
                removed.append(account["login"])
            except DemoAccountError:
                continue
        return removed
