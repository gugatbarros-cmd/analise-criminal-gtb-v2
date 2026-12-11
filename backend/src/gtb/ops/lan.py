"""Acesso pela rede local: desligado por padrão, ligado pelo administrador neste computador.

Ligado, o servidor escuta em todas as interfaces na próxima abertura do GTB. Pela rede só entram
contas com perfil "esaj", e só para consultar a lista de processos (sem importar nem ler o eSAJ).
"""

from __future__ import annotations

import ipaddress
import json
import socket
from pathlib import Path

PORT = 8000
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
# Rotas que uma conta eSAJ pode usar a partir de outro computador.
REMOTE_GET_PREFIXES = ("/esaj/status", "/esaj/processes", "/esaj/export")
REMOTE_POST_PATHS = {"/auth/login", "/auth/logout", "/auth/password", "/audit/activity"}
REMOTE_GET_PATHS = {"/auth/me"}


def settings_file(data_dir: Path) -> Path:
    return data_dir / "lan-access.json"


def lan_enabled(data_dir: Path) -> bool:
    try:
        return json.loads(settings_file(data_dir).read_text(encoding="utf-8")).get("enabled") is True
    except (OSError, ValueError, AttributeError):
        return False


def save_lan_enabled(data_dir: Path, enabled: bool) -> None:
    data_dir.mkdir(parents=True, exist_ok=True)
    settings_file(data_dir).write_text(json.dumps({"enabled": enabled}), encoding="utf-8")


def lan_addresses() -> list[str]:
    """Endereços IPv4 privados deste computador (rede doméstica ou da unidade)."""
    found: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(info[4][0])
    except OSError:
        pass
    try:  # interface usada para sair da rede; não envia pacotes
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("10.255.255.255", 1))
            found.add(probe.getsockname()[0])
    except OSError:
        pass
    return sorted(address for address in found
                  if ipaddress.ip_address(address).is_private
                  and not ipaddress.ip_address(address).is_loopback
                  and not ipaddress.ip_address(address).is_link_local)


def lan_hosts() -> list[str]:
    hosts = lan_addresses()
    name = socket.gethostname().lower()
    return [*hosts, name] if name else hosts


def is_remote(client_host: str | None) -> bool:
    """Requisição vinda de outro computador (o TestClient usa "testclient", tratado como local)."""
    if not client_host or client_host in LOOPBACK or client_host == "testclient":
        return False
    try:
        return not ipaddress.ip_address(client_host).is_loopback
    except ValueError:
        return True


def remote_path_allowed(method: str, path: str) -> bool:
    if method == "GET":
        return path in REMOTE_GET_PATHS or path.startswith(REMOTE_GET_PREFIXES)
    return method == "POST" and path in REMOTE_POST_PATHS
