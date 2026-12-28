"""API local para importações auditáveis e indicadores provisórios."""

import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import date
from pathlib import Path
from typing import Annotated
from urllib.parse import unquote

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from gtb.ai.assistant import draft as ai_draft
from gtb.ai.assistant import interpret as ai_interpret
from gtb.ai.assistant import rewrite as ai_rewrite
from gtb.ai.motives import MotiveJob
from gtb.ai.narratives import NarrativeJob
from gtb.ai.ollama import OllamaClient, OllamaError, OllamaUnavailable, suggested_model
from gtb.ai.similar import EmbeddingJob, suggested_embedding_model
from gtb.cad.automation import CadImportManager
from gtb.db.store import MAX_UPLOAD_BYTES, Store
from gtb.esaj import ask as esaj_ask
from gtb.esaj import tracking as esaj_tracking
from gtb.esaj.automation import EsajManager, open_extension_setup
from gtb.esaj.cases import LISTS, MAX_LIST_BYTES, EsajStore, movement_key, read_table
from gtb.esaj.demo_accounts import DemoAccountError, DemoAccounts
from gtb.ingestion.adapters.normalize import SOURCES
from gtb.ops.auto_update import AutoUpdater, latest_release_version
from gtb.ops.lan import (
    PORT,
    is_remote,
    lan_addresses,
    lan_enabled,
    lan_hosts,
    remote_path_allowed,
    save_lan_enabled,
)
from gtb.security.local_auth import AuthManager
from gtb.sync.cloud import CloudSync

APP_VERSION = "0.1.188"
PROJECT_ROOT = Path(__file__).resolve().parents[4]
DATA_DIR = Path(os.environ.get("GTB_DATA_DIR", PROJECT_ROOT / "data"))
store = Store(DATA_DIR / "gtb.duckdb")
auth_manager = AuthManager(DATA_DIR / "auth.sqlite3")
cloud_sync = CloudSync(store, DATA_DIR, APP_VERSION)
cad_import = CadImportManager(store, DATA_DIR, lambda: (cloud_sync.start(), cloud_sync.wake.set()))
# Processos do eSAJ: somente locais, fora da sincronização online.
esaj_stores = {name: EsajStore(DATA_DIR, file) for name, file in LISTS.items()}
esaj_store = esaj_stores["principal"]
esaj = EsajManager(esaj_store, DATA_DIR, lambda username, count: auth_manager.log_activity(
    username, "esaj_consulta", f"{count} processos enviados para consulta"), APP_VERSION)
tracking_store = esaj_tracking.TrackingStore(DATA_DIR)
esaj_stores[esaj_tracking.TRACKING_LIST] = tracking_store


def sync_tracking() -> dict:
    """Reúne os processos do CAD (TCO), da planilha de materiais apreendidos e das listas do eSAJ."""
    origins, report = esaj_tracking.collect(store, {name: esaj_stores[name] for name in LISTS})
    return tracking_store.sync(origins, report)


def tracking_job(_owner: str) -> tuple:
    sync_tracking()
    return tracking_store, tracking_store.numbers(True), esaj_tracking.TRACKING_LIST


esaj.on_ready = tracking_job
if esaj.bridge.folder.exists():
    try:  # extensão já instalada: atualiza as leituras para esta versão do GTB
        esaj.install_extension()
    except OSError:
        pass
update_lock = threading.Lock()
update_process: subprocess.Popen | None = None
prefetch_process: subprocess.Popen | None = None
update_started_at = 0.0
prefetch_started_at = 0.0
# Um atualizador preso (rede que não responde) não pode segurar o bloqueio para sempre.
UPDATER_MAX_SECONDS = 60 * 60
active_data_operations = 0
update_status_file = DATA_DIR / "update-status.json"
prefetch_status_file = DATA_DIR / "update-prefetch.json"


def installed_updater_path() -> Path | None:
    if not getattr(sys, "frozen", False) or os.name != "nt":
        return None
    return Path(sys.executable).resolve().parent / "atualizar-gtb.ps1"
# A interface de desenvolvimento usa 5173; a interface embutida no executável
# usa a mesma porta 8000 da API, inclusive para login e importação.
LOCAL_ORIGINS = {"http://127.0.0.1:5173", "http://localhost:5173",
                 "http://127.0.0.1:8000", "http://localhost:8000"}
# Rede local: lida na abertura do GTB; o launcher usa a mesma configuração para escutar na rede.
LAN_ACTIVE = lan_enabled(DATA_DIR)
LAN_HOSTS = lan_hosts() if LAN_ACTIVE else []
LOCAL_ORIGINS |= {f"http://{host}:{PORT}" for host in LAN_HOSTS}


def demo_mode() -> bool:
    return os.environ.get("GTB_DEMO_MODE") == "1"


def require_admin(request: Request) -> None:
    """Permissão declarada na rota; a autenticação continua no middleware."""
    if demo_mode():
        return
    user = getattr(request.state, "user", None)
    if not user or user["role"] != "admin":
        raise HTTPException(403, "Acesso restrito ao administrador")


def require_writer(request: Request) -> None:
    if demo_mode():
        return
    user = getattr(request.state, "user", None)
    if not user or user["role"] == "viewer":
        raise HTTPException(403, "Perfil somente para consulta")


def require_esaj_operator(request: Request) -> None:
    if demo_mode():
        raise HTTPException(403, "Módulo eSAJ indisponível na demonstração")
    user = getattr(request.state, "user", None)
    if not user or user["role"] not in {"admin", "analyst", "esaj"}:
        raise HTTPException(403, "Perfil sem permissão para consultar o eSAJ")


ADMIN_ONLY = [Depends(require_admin)]
ESAJ_OPERATORS = [Depends(require_esaj_operator)]
# Conta exclusiva do eSAJ: só vê o próprio módulo e a manutenção da própria sessão.
ESAJ_ROLE_PATHS = {"/auth/me", "/auth/password", "/auth/logout", "/audit/activity"}
WRITERS_ONLY = [Depends(require_writer)]


class HealthResponse(BaseModel):
    status: str
    version: str
    mode: str


class LoginRequest(BaseModel):
    username: str
    password: str


class CreateUserRequest(LoginRequest):
    role: str


class UpdateUserRequest(BaseModel):
    role: str
    status: str


class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str


class PasswordResetRequest(BaseModel):
    password: str


class OnlineCredentials(BaseModel):
    email: str
    password: str


class CadStartRequest(BaseModel):
    cpf: str = ""
    password: str = ""
    start_date: str
    end_date: str
    sources: list[str] = ["ocorrencias"]


class CadImlRequest(BaseModel):
    cpf: str = ""
    password: str = ""
    start_date: str
    end_date: str
    only_pending: bool = True


class CadTokenRequest(BaseModel):
    token: str


class CadAccessRequest(BaseModel):
    cpf: str = ""
    password: str = ""


class CadPeriodRequest(CadAccessRequest):
    start_date: str
    end_date: str


class CadLiveRequest(CadAccessRequest):
    enabled: bool
    interval_minutes: int = 10
    business_hours_only: bool = True


class CadScreenRequest(BaseModel):
    path: str = ""


class MviCadReviewRequest(BaseModel):
    row_hash: str
    decision: str
    category: str | None = None
    evidence_note: str | None = None
    death_date: str | None = None


class ManualMviRequest(BaseModel):
    year: int
    occurrence: str
    victim: str = ""
    category: str
    note: str
    death_date: str | None = None


class HomicideDismissRequest(BaseModel):
    year: int
    occurrence: str
    note: str = ""
    undo: bool = False


class ActivityRequest(BaseModel):
    action: str
    detail: str = ""


class MapLocationReviewRequest(BaseModel):
    row_hash: str
    latitude: float | None = None
    longitude: float | None = None


class AiSettingsRequest(BaseModel):
    model: str


class AiClassifyRequest(BaseModel):
    limit: int | None = None


class NarrativeInstrumentRequest(BaseModel):
    row_hash: str
    instrument: str | None = None


class MotiveReviewRequest(BaseModel):
    row_hash: str
    motive: str | None = None


class MviNeacConfirmRequest(BaseModel):
    decision: str | None = None
    note: str = ""
    death_date: str | None = None


class AssistantInterpretRequest(BaseModel):
    question: str
    reference: str
    indicators: dict[str, str]
    cities: list[str]
    previous: dict[str, str | None] | None = None


class AssistantRewriteRequest(BaseModel):
    question: str
    answer: str


class AssistantDraftRequest(BaseModel):
    kind: str
    facts: str


class SimilarSearchRequest(BaseModel):
    text: str
    source: str | None = None
    city: str | None = None
    start: date | None = None
    end: date | None = None
    limit: int = 10


app = FastAPI(title="Análise Criminal GTB 2.0", version=APP_VERSION)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver", *LAN_HOSTS])
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(LOCAL_ORIGINS),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Accept", "Content-Type", "X-Filename", "Authorization"],
)


@app.middleware("http")
async def authorize(request: Request, call_next):
    global active_data_operations
    if request.url.path.startswith("/esaj/bridge/"):
        # Extensão GTB eSAJ no Chrome deste computador: sem conta local, identificada pelo segredo.
        if (demo_mode() or is_remote(request.client.host if request.client else None)
                or not esaj.bridge.valid(request.headers.get("x-gtb-bridge"))):
            return JSONResponse({"detail": "Acesso não autorizado"}, status_code=403)
        return await call_next(request)
    origin = request.headers.get("origin")
    if origin and origin not in LOCAL_ORIGINS:
        return JSONResponse({"detail": "Origem não autorizada"}, status_code=403)
    if request.method == "OPTIONS":
        return await call_next(request)
    path = request.url.path
    remote = is_remote(request.client.host if request.client else None)
    request.state.remote = remote
    static = path == "/health" or (request.method == "GET" and
                                   (path in {"/", "/index.html", "/logo-10bpm-3d-ui.png"}
                                    or path.startswith("/assets/")))
    if remote and not static and not remote_path_allowed(request.method, path):
        return JSONResponse({"detail": "Pela rede local só é possível consultar o módulo eSAJ."},
                            status_code=403)
    if static:
        response = await call_next(request)
    elif demo_mode():
        if request.method != "GET" or path.startswith(("/auth/", "/audit/", "/ai/", "/assistant/", "/mvi/cad/reviews", "/cad/iml", "/esaj/",
                                                         "/map/location-reviews", "/links/", "/domestic/risk",
                                                         "/indicators/mvi/neac-cad")):
            return JSONResponse({"detail": "Demonstração somente para consulta"}, status_code=403)
        response = await call_next(request)
    elif path in {"/auth/login", "/auth/setup"}:
        response = await call_next(request)
    elif not auth_manager.has_users():
        return JSONResponse({"detail": "Crie a primeira conta administradora local"},
                            status_code=503)
    else:
        authorization = request.headers.get("authorization", "")
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        user = auth_manager.user_for_token(token)
        if not user:
            return JSONResponse({"detail": "Sessão inválida ou expirada"}, status_code=401)
        if user.get("must_change_password") and path not in {"/auth/me", "/auth/password", "/auth/logout"}:
            return JSONResponse({"detail": "Troque a senha temporária antes de continuar"}, status_code=403)
        if remote and user["role"] != "esaj":
            return JSONResponse({"detail": "Pela rede local só entram contas Somente eSAJ."},
                                status_code=403)
        if user["role"] == "esaj" and path not in ESAJ_ROLE_PATHS and not path.startswith("/esaj/"):
            return JSONResponse({"detail": "Esta conta acessa somente o módulo eSAJ"}, status_code=403)
        request.state.user = user
        request.state.token = token
        data_operation = request.method == "POST" and path.startswith(("/imports/", "/cad/", "/esaj/"))
        if data_operation:
            auto_updater.touch()
            with update_lock:
                if end_if_stuck(update_process, update_started_at):
                    return JSONResponse({"detail": "Aguarde a atualização do sistema terminar."}, status_code=409)
                active_data_operations += 1
        try:
            response = await call_next(request)
        finally:
            if data_operation:
                with update_lock:
                    active_data_operations -= 1
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get('/online/status', dependencies=ADMIN_ONLY)
def online_status() -> dict:
    cloud_sync.start()
    return cloud_sync.status()


@app.post('/online/connect', dependencies=ADMIN_ONLY)
def online_connect(credentials: OnlineCredentials) -> dict:
    try:
        cloud_sync.connect(credentials.email, credentials.password)
        return cloud_sync.status()
    except (ValueError, OSError):
        raise HTTPException(400, 'Não foi possível conectar. Confira o e-mail, a senha e a permissão de administrador ou analista da conta online.') from None


@app.post('/online/sync', dependencies=ADMIN_ONLY)
def online_sync_now() -> dict:
    if not cloud_sync.credential.exists():
        raise HTTPException(409, 'Conecte a conta online primeiro.')
    cloud_sync.start()
    cloud_sync.wake.set()
    return cloud_sync.status()


@app.post('/online/publish-anyway', dependencies=ADMIN_ONLY)
def online_publish_anyway(request: Request) -> dict:
    """Substitui a cópia online mesmo que outra máquina tenha publicado dados mais recentes."""
    try:
        cloud_sync.publish_anyway()
    except ValueError as error:
        raise HTTPException(409, str(error)) from None
    auth_manager.log_activity(request_username(request), 'online_publish_anyway',
                              f"máquina {cloud_sync.status()['machine']}")
    return cloud_sync.status()


@app.post('/online/disconnect', dependencies=ADMIN_ONLY)
def online_disconnect() -> dict:
    cloud_sync.disconnect()
    return cloud_sync.status()


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok", version=APP_VERSION,
                          mode="demo" if demo_mode() else "local" if auth_manager.has_users()
                          else "setup")


@app.get("/system/update/status", dependencies=ADMIN_ONLY)
def system_update_status() -> dict:
    if not update_status_file.is_file():
        return {"phase": "idle", "message": "Nenhuma atualização em andamento."}
    try:
        status = json.loads(update_status_file.read_text(encoding="utf-8-sig"))
        if status.get("phase") not in {"checking", "available", "downloading", "verifying", "installing", "complete", "failed", "ready"}:
            raise ValueError("Estado inválido")
        progress = status.get("progress")
        if progress is not None and (type(progress) is not int or not 0 <= progress <= 100):
            raise ValueError("Percentual inválido")
        return {"phase": status["phase"], "message": str(status.get("message", "")), "progress": progress}
    except (OSError, ValueError, TypeError):
        return {"phase": "failed", "message": "Não foi possível ler o andamento da atualização."}


class UpdateBlocked(RuntimeError):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


def cad_busy() -> bool:
    with cad_import.lock:
        return cad_import.worker is not None and cad_import.worker.is_alive()


def esaj_busy() -> bool:
    """Leitura de processos no eSAJ em andamento: reiniciar o GTB a cortaria e exigiria nova entrada."""
    return esaj.status()["phase"] in {"reading", "cancelling"}


def system_busy() -> bool:
    """Importação, sessão CAD ou leitura do eSAJ em execução, ou atualização já em andamento."""
    with update_lock:
        running = end_if_stuck(update_process, update_started_at)
    return (running or bool(active_data_operations) or cad_busy() or esaj_busy() or narrative_job.running() or motive_job.running()
            or embedding_job.running())


def end_if_stuck(process: subprocess.Popen | None, started_at: float) -> bool:
    """Encerra um atualizador além do prazo máximo; retorna True se ainda está rodando."""
    if process is None or process.poll() is not None:
        return False
    if time.monotonic() - started_at < UPDATER_MAX_SECONDS:
        return True
    process.kill()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass
    return False


def updater_running() -> bool:
    with update_lock:
        return end_if_stuck(update_process, update_started_at)


def windows_powershell() -> Path:
    return Path(os.environ.get("WINDIR", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"


def child_environment() -> dict[str, str]:
    """Ambiente para o atualizador sem as variáveis internas do PyInstaller.

    Herdadas, elas fazem o GTB reiniciado reaproveitar a pasta temporária da versão antiga
    e servir a interface anterior, o que recarrega a janela sem parar.
    """
    environment = {key: value for key, value in os.environ.items() if not key.upper().startswith("_PYI_")}
    environment["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    return environment


def prefetch_running() -> bool:
    return end_if_stuck(prefetch_process, prefetch_started_at)


def stop_prefetch() -> None:
    """A instalação retoma o arquivo parcial; o download antecipado não pode segurar o bloqueio."""
    global prefetch_process
    if prefetch_running():
        prefetch_process.terminate()
        try:
            prefetch_process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            prefetch_process.kill()
    prefetch_process = None


def launch_prefetch() -> None:
    """Baixa e confere o instalador da versão nova em segundo plano, sem instalar."""
    global prefetch_process, prefetch_started_at
    script = installed_updater_path()
    if script is None or not script.is_file():
        return
    with update_lock:
        if prefetch_running() or end_if_stuck(update_process, update_started_at):
            return
        prefetch_status_file.unlink(missing_ok=True)
        prefetch_started_at = time.monotonic()
        try:
            prefetch_process = subprocess.Popen(
                [str(windows_powershell()), "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                 "-File", str(script), "-AllowRunning", "-DownloadOnly", "-StatusFile", str(prefetch_status_file)],
                cwd=str(script.parent), env=child_environment(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError as error:
            raise RuntimeError("Não foi possível iniciar o download antecipado.") from error


def prefetch_status() -> dict:
    """Andamento do download antecipado: downloading, ready, failed ou idle."""
    try:
        status = json.loads(prefetch_status_file.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {"phase": "downloading" if prefetch_running() else "idle", "progress": None}
    phase = status.get("phase")
    progress = status.get("progress")
    if type(progress) is not int or not 0 <= progress <= 100:
        progress = None
    if phase == "ready" and not prefetch_running():
        return {"phase": "ready", "progress": 100}
    if phase == "failed":
        return {"phase": "failed", "progress": progress}
    return {"phase": "downloading" if prefetch_running() else "idle", "progress": progress}


def launch_updater() -> bool:
    """Inicia o atualizador que instala e reinicia. Retorna False se já estava em andamento."""
    global update_process, update_started_at
    script = installed_updater_path()
    if script is None:
        raise UpdateBlocked(409, "A instalação automática está disponível apenas no aplicativo Windows instalado.")
    if not script.is_file():
        raise UpdateBlocked(503, "O atualizador não foi encontrado nesta instalação.")
    with update_lock:
        if end_if_stuck(update_process, update_started_at):
            return False
        if cad_busy() or active_data_operations:
            raise UpdateBlocked(409, "Conclua a importação e encerre a sessão do CAD antes de atualizar.")
        stop_prefetch()
        update_started_at = time.monotonic()
        update_status_file.write_text(json.dumps({"phase": "checking", "message": "Verificando nova versão…"}), encoding="utf-8")
        powershell = windows_powershell()
        try:
            update_process = subprocess.Popen(
                [str(powershell), "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                 "-File", str(script), "-AllowRunning", "-Restart", "-StatusFile", str(update_status_file)],
                cwd=str(script.parent), env=child_environment(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError:
            raise UpdateBlocked(503, "Não foi possível iniciar o atualizador do Windows.") from None
    return True


@app.post("/system/update", dependencies=ADMIN_ONLY)
def start_system_update() -> dict:
    try:
        started = launch_updater()
    except UpdateBlocked as error:
        raise HTTPException(error.status_code, str(error)) from None
    if not started:
        return {"phase": "checking", "message": "Atualização já em andamento.", "progress": None}
    return {"phase": "checking", "message": "Verificando nova versão…", "progress": None}


def _auto_launch() -> None:
    try:
        launch_updater()
    except UpdateBlocked as error:
        raise RuntimeError(str(error)) from None


auto_updater = AutoUpdater(APP_VERSION, fetch_latest=latest_release_version, is_busy=system_busy,
                           launch=_auto_launch, still_installing=updater_running,
                           prefetch=launch_prefetch)
auto_update_stop = threading.Event()


@app.on_event("startup")
def start_auto_update() -> None:
    # Somente o aplicativo Windows instalado se atualiza sozinho; testes e desenvolvimento não.
    if installed_updater_path() is None or demo_mode() or os.environ.get("GTB_AUTO_UPDATE") == "0":
        return
    threading.Thread(target=auto_updater.run_forever, args=(auto_update_stop,),
                     name="gtb-auto-update", daemon=True).start()


@app.post("/system/activity")
def register_system_activity() -> dict:
    """A interface informa uso recente; a instalação automática espera o sistema ficar ocioso."""
    auto_updater.touch()
    return {"status": "ok"}


@app.get("/system/auto-update")
def auto_update_status() -> dict:
    if installed_updater_path() is None:
        return {"enabled": False, "pending_version": None, "idle_minutes_required": None,
                "seconds_until_install": None, "installing": False, "overdue": False,
                "install_requested": False, "download": {"phase": "idle", "progress": None}}
    return {**auto_updater.status(), "download": prefetch_status()}


@app.post("/system/auto-update/install")
def request_auto_install() -> dict:
    """Qualquer conta logada pode antecipar a instalação de uma versão já publicada."""
    if installed_updater_path() is None:
        raise HTTPException(409, "A instalação automática está disponível apenas no aplicativo Windows instalado.")
    if not auto_updater.request_install():
        raise HTTPException(409, "Nenhuma versão nova pendente para instalar.")
    if system_busy():
        return {"status": "queued", "message": "A instalação começa quando a importação ou a sessão do CAD terminar."}
    return {"status": "queued", "message": "Instalando a versão nova em instantes. O sistema reinicia sozinho."}


@app.get('/reports/dataset', dependencies=ADMIN_ONLY)
def reports_dataset() -> dict:
    from gtb.reports import report_dataset
    return report_dataset(store)


@app.get('/comparisons/dataset')
def comparisons_dataset() -> dict:
    from gtb.comparisons import comparison_dataset
    return comparison_dataset(store)


@app.get('/insights/dataset')
def insights_dataset_route() -> dict:
    from gtb.insights import insights_dataset
    return insights_dataset(store)


class GoalRequest(BaseModel):
    indicator: str
    year: int
    city: str = ""
    change_percent: float | None = None


def request_username(request: Request) -> str:
    user = getattr(request.state, "user", None)
    return user["username"] if user else "demonstração"


@app.get('/insights/goals')
def list_goals() -> dict:
    return {"items": store.goals()}


@app.post('/insights/goals', dependencies=ADMIN_ONLY)
def save_goal(body: GoalRequest, request: Request) -> dict:
    try:
        store.save_goal(body.indicator, body.year, body.city, body.change_percent,
                        request_username(request))
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    return {"items": store.goals()}


class FollowupRequest(BaseModel):
    status: str
    note: str = ""


@app.get('/seized/followups')
def list_seized_followups() -> dict:
    return {"items": store.seized_followups()}


@app.post('/seized/followups/{item_id}', dependencies=WRITERS_ONLY)
def save_seized_followup(item_id: str, body: FollowupRequest, request: Request) -> dict:
    try:
        store.save_seized_followup(unquote(item_id), body.status, body.note,
                                   request_username(request))
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    return {"items": store.seized_followups()}


@app.post("/auth/login")
def login(body: LoginRequest, request: Request) -> dict:
    result = auth_manager.authenticate(body.username, body.password)
    if not result and auth_manager.is_locked(body.username):
        raise HTTPException(429, "Muitas tentativas sem sucesso. Aguarde alguns minutos e tente novamente.")
    if not result:
        raise HTTPException(401, "Usuário ou senha inválidos")
    if getattr(request.state, "remote", False) and result["role"] != "esaj":
        auth_manager.revoke(result["token"])
        raise HTTPException(403, "Pela rede local só entram contas Somente eSAJ. Use este perfil "
                                 "no computador onde o GTB está instalado.")
    return result


class LanRequest(BaseModel):
    enabled: bool


def lan_status() -> dict:
    saved = lan_enabled(DATA_DIR)
    return {"enabled": saved, "active": LAN_ACTIVE, "restart_needed": saved != LAN_ACTIVE,
            "addresses": [f"http://{address}:{PORT}" for address in lan_addresses()]}


@app.get("/system/lan", dependencies=ADMIN_ONLY)
def system_lan() -> dict:
    return lan_status()


@app.post("/system/lan", dependencies=ADMIN_ONLY)
def system_lan_configure(body: LanRequest, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Indisponível na demonstração")
    save_lan_enabled(DATA_DIR, body.enabled)
    auth_manager.log_activity(request_username(request), "lan_access",
                              "ligado" if body.enabled else "desligado")
    return lan_status()


@app.post("/auth/setup")
def setup_first_admin(body: LoginRequest) -> dict:
    if auth_manager.has_users():
        raise HTTPException(409, "A primeira conta já foi criada")
    try:
        auth_manager.create_user(body.username, body.password, "admin")
    except PermissionError as error:
        raise HTTPException(409, str(error)) from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    session = auth_manager.authenticate(body.username, body.password)
    if session is None:
        raise HTTPException(500, "Conta criada, mas não foi possível iniciar a sessão")
    return session


@app.get("/auth/me")
def me(request: Request) -> dict:
    return request.state.user


@app.post("/auth/logout")
def logout(request: Request) -> dict:
    for session in (cad_import, esaj):
        try:
            session.disconnect(request.state.user["username"])
        except ValueError:
            pass
    auth_manager.revoke(request.state.token)
    return {"status": "ok"}


@app.get("/auth/users", dependencies=ADMIN_ONLY)
def users() -> dict:
    return {"items": auth_manager.users()}


@app.post("/auth/users", dependencies=ADMIN_ONLY)
def create_user(body: CreateUserRequest, request: Request) -> dict:
    try:
        auth_manager.create_user(body.username, body.password, body.role, request.state.user)
    except (ValueError, PermissionError) as error:
        raise HTTPException(422, str(error)) from error
    return {"status": "created", "username": body.username, "role": body.role}


@app.post("/auth/users/{username}/profile", dependencies=ADMIN_ONLY)
def update_user(username: str, body: UpdateUserRequest, request: Request) -> dict:
    try:
        auth_manager.update_user(username, body.role, body.status, request.state.user)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {"status": "updated"}


@app.post("/auth/users/{username}/reset", dependencies=ADMIN_ONLY)
def reset_user_password(username: str, body: PasswordResetRequest, request: Request) -> dict:
    try:
        auth_manager.reset_password(username, body.password, request.state.user)
    except (ValueError, PermissionError) as error:
        raise HTTPException(422, str(error)) from error
    return {"status": "reset", "must_change_password": True}


@app.post("/auth/password")
def change_password(body: PasswordChangeRequest, request: Request) -> dict:
    try:
        auth_manager.change_password(request.state.user["username"], body.current_password,
                                     body.new_password, request.state.token)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {"status": "changed"}


@app.post("/audit/activity")
def register_activity(body: ActivityRequest, request: Request) -> dict:
    if demo_mode():
        return {"status": "ignored"}
    try:
        auth_manager.log_activity(request.state.user["username"], body.action, body.detail)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {"status": "ok"}


@app.get("/audit/activity", dependencies=ADMIN_ONLY)
def list_activity(page: int = Query(1, ge=1, le=100_000),
                  size: int = Query(50, ge=1, le=200)) -> dict:
    items, total = auth_manager.activity(size, (page - 1) * size)
    return {"items": items, "total": total, "page": page, "size": size}


class EsajConsultRequest(BaseModel):
    only_pending: bool = True
    list: str = "principal"


class EsajLoginRequest(BaseModel):
    cpf: str
    password: str


class EsajTokenRequest(BaseModel):
    token: str


def esaj_list(name: str) -> EsajStore:
    store = esaj_stores.get(name)
    if store is None:
        raise HTTPException(422, "Lista desconhecida.")
    return store


ListName = Annotated[str, Query(alias="list", max_length=20)]


demo_accounts = DemoAccounts(DATA_DIR)
DEMO_PAGE_PATH = "esaj-demo/"
demo_expiry_stop = threading.Event()


class DemoAccountRequest(BaseModel):
    nome: str
    login: str
    dias: int = 30


def require_demo_admin(request: Request) -> None:
    """Contas da demonstração do eSAJ: só o administrador, no computador do GTB (não pela rede nem na demonstração)."""
    if demo_mode():
        raise HTTPException(403, "Indisponível na demonstração")
    require_admin(request)


DEMO_ADMIN = [Depends(require_demo_admin)]


def demo_account_call(action, *args):
    try:
        return action(*args)
    except DemoAccountError as error:
        raise HTTPException(409, str(error)) from error


@app.get("/esaj-demo/accounts", dependencies=DEMO_ADMIN)
def list_demo_accounts() -> dict:
    return {"items": demo_account_call(demo_accounts.list), "page": DEMO_PAGE_PATH}


@app.post("/esaj-demo/accounts", dependencies=DEMO_ADMIN)
def create_demo_account(body: DemoAccountRequest, request: Request) -> dict:
    result = demo_account_call(demo_accounts.create, body.nome, body.login, body.dias, request_username(request))
    auth_manager.log_activity(request_username(request), "esaj_demo_conta", f"conta de demonstração criada: {result['conta']['login']}")
    return result


@app.post("/esaj-demo/accounts/{uid}/password", dependencies=DEMO_ADMIN)
def reset_demo_account(uid: str, request: Request) -> dict:
    result = demo_account_call(demo_accounts.reset_password, uid)
    auth_manager.log_activity(request_username(request), "esaj_demo_conta", f"nova senha da demonstração: {result['conta']['login']}")
    return result


@app.delete("/esaj-demo/accounts/{uid}", dependencies=DEMO_ADMIN)
def remove_demo_account(uid: str, request: Request) -> dict:
    demo_account_call(demo_accounts.remove, uid)
    auth_manager.log_activity(request_username(request), "esaj_demo_conta", "conta de demonstração desativada")
    return {"removed": uid}


def expire_demo_accounts_forever(stop: threading.Event) -> None:
    """Apaga no Firebase as contas da demonstração vencidas: ao abrir o GTB e a cada 6 horas."""
    while True:
        try:
            demo_accounts.expire()
        except (DemoAccountError, OSError):
            pass
        if stop.wait(6 * 3600):
            return


@app.on_event("startup")
def start_demo_expiry() -> None:
    if demo_mode() or installed_updater_path() is None:
        return  # só no aplicativo instalado, que é quem cria as contas
    threading.Thread(target=expire_demo_accounts_forever, args=(demo_expiry_stop,),
                     name="gtb-esaj-demo-expiry", daemon=True).start()


@app.get("/esaj/status")
def esaj_status() -> dict:
    return esaj.status()


@app.post("/esaj/session", dependencies=ESAJ_OPERATORS)
def esaj_open(body: EsajLoginRequest, request: Request) -> dict:
    try:
        return esaj.start(request_username(request), body.cpf, body.password)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/session/chrome", dependencies=ESAJ_OPERATORS)
def esaj_open_chrome(request: Request) -> dict:
    """Entrada pelo Chrome do usuário (certificado digital), com a extensão GTB eSAJ."""
    try:
        return esaj.start_chrome(request_username(request))
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/session/recheck", dependencies=ESAJ_OPERATORS)
def esaj_recheck(request: Request) -> dict:
    try:
        return esaj.recheck(request_username(request))
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/extension", dependencies=ESAJ_OPERATORS)
def esaj_extension() -> dict:
    """Grava a extensão do Chrome e abre a pasta e a página de extensões para a instalação."""
    folder = esaj.install_extension()
    open_extension_setup(folder)
    return {"path": str(folder)}


@app.get("/esaj/bridge/next")
def esaj_bridge_next() -> dict:
    return esaj.bridge.next_command()


@app.post("/esaj/bridge/result")
async def esaj_bridge_result(request: Request) -> dict:
    content = await request.body()
    if len(content) > 48 * 1024 * 1024:
        raise HTTPException(413, "Resposta grande demais.")
    try:
        payload = json.loads(content)
    except ValueError as error:
        raise HTTPException(422, "Resposta inválida.") from error
    if not isinstance(payload, dict):
        raise HTTPException(422, "Resposta inválida.")
    return {"accepted": esaj.bridge.submit_result(payload)}


@app.post("/esaj/session/token", dependencies=ESAJ_OPERATORS)
def esaj_token(body: EsajTokenRequest, request: Request) -> dict:
    try:
        return esaj.submit_token(request_username(request), body.token)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/session/close", dependencies=ESAJ_OPERATORS)
def esaj_close(request: Request) -> dict:
    try:
        return esaj.disconnect(request_username(request))
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/list", dependencies=ESAJ_OPERATORS)
async def esaj_import_list(request: Request, name: ListName = "principal") -> dict:
    store = esaj_list(name)
    if name == esaj_tracking.TRACKING_LIST:
        raise HTTPException(422, "O acompanhamento é montado sozinho a partir do CAD, da planilha e das listas.")
    status = esaj.status()
    if status["phase"] in {"reading", "cancelling"} and status["list"] == name:
        raise HTTPException(409, "Aguarde a consulta em andamento terminar antes de trocar a lista.")
    content = await request.body()
    if len(content) > MAX_LIST_BYTES:
        raise HTTPException(413, "O arquivo passa de 8 MB.")
    filename = unquote(request.headers.get("x-filename", "lista.xlsx"))
    try:
        table = read_table(filename, content)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    username = request_username(request)
    label = "TCO" if name == "tco" else "principal"
    auth_manager.log_activity(username, "esaj_lista",
                              f"{label} · {filename[:120]}: {len(table['numbers'])} processos")
    return store.import_list(filename, table["numbers"], username, table)


@app.post("/esaj/consult", dependencies=ESAJ_OPERATORS)
def esaj_consult(body: EsajConsultRequest, request: Request) -> dict:
    try:
        return esaj.consult(request_username(request), body.only_pending, esaj_list(body.list), body.list)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/esaj/consult/cancel", dependencies=ESAJ_OPERATORS)
def esaj_cancel(request: Request) -> dict:
    try:
        return esaj.cancel(request_username(request))
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.get("/esaj/processes")
def esaj_processes(name: ListName = "principal", filter: str = Query("todos", max_length=20),
                   situacao: str = Query("", max_length=80),
                   term: str = Query("", max_length=120)) -> dict:
    try:
        return esaj_list(name).query(filter, situacao, term)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/esaj/tracking")
def esaj_tracking_list(filter: str = Query("todos", max_length=20), source: str = Query("", max_length=30),
                       material: str = Query("", max_length=30), status: str = Query("", max_length=30),
                       term: str = Query("", max_length=120), order: str = Query("movimentacao", max_length=20)) -> dict:
    try:
        return tracking_store.tracking(filter, source, material, status, term, order)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/esaj/tracking/sync", dependencies=ESAJ_OPERATORS)
def esaj_tracking_sync(request: Request) -> dict:
    result = sync_tracking()
    auth_manager.log_activity(request_username(request), "esaj_acompanhamento",
                              f"{result['total']} processos no acompanhamento")
    return result


@app.post("/esaj/tracking/seen", dependencies=ESAJ_OPERATORS)
def esaj_tracking_seen() -> dict:
    return tracking_store.mark_seen()


@app.get("/esaj/export")
def esaj_export(name: ListName = "principal") -> dict:
    return esaj_list(name).export()


@app.get("/esaj/processes/{number}")
def esaj_process(number: str, name: ListName = "principal") -> dict:
    item = esaj_list(name).detail(number)
    if not item:
        raise HTTPException(404, "Processo fora da lista importada.")
    # Cada movimentação leva a chave usada para pedir a folha dela sob demanda.
    return {**item, "movimentos": [{**move, "chave": movement_key(move)} for move in item.get("movimentos") or []]}


def require_esaj_admin(request: Request) -> None:
    require_esaj_operator(request)
    if request.state.user["role"] == "esaj":
        raise HTTPException(403, "Diagnóstico restrito ao sistema criminal")


@app.get("/esaj/diagnostic", dependencies=[Depends(require_esaj_admin)])
def esaj_diagnostic() -> dict:
    """Últimas telas do eSAJ guardadas em falhas de login ou token (sem valores digitados)."""
    folder = esaj.diagnostics_dir
    items = []
    for file in sorted(folder.glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True):
        try:
            items.append(json.loads(file.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return {"items": items}


@app.get("/esaj/diagnostic/{stage}.png", dependencies=[Depends(require_esaj_admin)])
def esaj_diagnostic_image(stage: str) -> FileResponse:
    path = esaj.diagnostics_dir / f"{stage}.png"
    if not re.fullmatch(r"[a-z-]{3,40}", stage) or not path.is_file():
        raise HTTPException(404, "Tela não encontrada.")
    return FileResponse(path, media_type="image/png")


class EsajMovementRequest(BaseModel):
    key: str = Field(pattern=r"^m[0-9a-f]{12}$")


@app.post("/esaj/processes/{number}/movements/document", dependencies=ESAJ_OPERATORS)
def esaj_movement_document(number: str, body: EsajMovementRequest, request: Request,
                           name: ListName = "principal") -> dict:
    """Baixa do eSAJ a folha de qualquer movimentação do processo, quando o usuário pede."""
    try:
        document = esaj.fetch_movement(request_username(request), esaj_list(name), number, body.key)
    except LookupError as error:
        raise HTTPException(404, str(error)) from error
    except (ValueError, TimeoutError) as error:
        raise HTTPException(409, str(error)) from error
    auth_manager.log_activity(request_username(request), "esaj_folha", f"folha baixada do processo {number}")
    return document


class EsajAskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=esaj_ask.MAX_QUESTION)


@app.post("/esaj/processes/{number}/ask", dependencies=ESAJ_OPERATORS)
def esaj_ask_process(number: str, body: EsajAskRequest, request: Request, name: ListName = "principal") -> dict:
    """Pergunta à IA local sobre as movimentações do processo (Ollama neste computador)."""
    item = esaj_list(name).detail(number)
    if not item:
        raise HTTPException(404, "Processo fora da lista.")
    model = assistant_model()
    try:
        result = esaj_ask.ask_process(ollama_client(), model, item, body.question)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    auth_manager.log_activity(request_username(request), "esaj_ia", f"pergunta à IA sobre o processo {number}")
    return result


@app.post("/esaj/ai-search", dependencies=ESAJ_OPERATORS)
def esaj_ai_search(body: EsajAskRequest, request: Request, name: ListName = "principal") -> dict:
    """A IA local sugere os termos; o GTB procura nas movimentações de todos os processos da lista."""
    store = esaj_list(name)
    model = assistant_model()
    try:
        terms = esaj_ask.search_terms(ollama_client(), model, body.question)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    items = esaj_ask.search_items(store.all_items(), terms)
    auth_manager.log_activity(request_username(request), "esaj_ia", f"busca com IA na lista {name}")
    return {"termos": terms, "items": items, "modelo": model}


@app.get("/esaj/processes/{number}/documents/{document_id}")
def esaj_document(number: str, document_id: str, name: ListName = "principal") -> FileResponse:
    path = esaj_list(name).document_path(number, document_id)
    if not path:
        raise HTTPException(404, "Folha não encontrada para este processo.")
    digits = "".join(char for char in number if char.isdigit())
    return FileResponse(path, media_type="application/pdf",
                        filename=f"folha-{digits}-{document_id}.pdf", content_disposition_type="inline")


@app.get("/sources")
def sources() -> dict:
    return {"items": list(SOURCES)}


@app.get("/cad/status")
def cad_status(request: Request) -> dict:
    return cad_import.status(request.state.user["username"])


@app.post("/cad/start", dependencies=WRITERS_ONLY)
def cad_start(body: CadStartRequest, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.start(body.cpf, body.password, body.start_date, body.end_date,
                                request.state.user["username"], body.sources)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/iml/start", dependencies=ADMIN_ONLY)
def cad_iml_start(body: CadImlRequest, request: Request) -> dict:
    """Checa óbitos de MVI e tentativas na aba IML da pesquisa integrada do CAD."""
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        status = cad_import.start_iml(body.cpf, body.password, body.start_date, body.end_date,
                                      request.state.user["username"], body.only_pending)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    auth_manager.log_activity(request.state.user["username"], "cad_iml_check",
                              f"{body.start_date} a {body.end_date}")
    return status


@app.get("/cad/iml/results", dependencies=ADMIN_ONLY)
def cad_iml_results(start_date: str, end_date: str) -> dict:
    """Cruzamento MVI CAD × IML × NEAC. Contém dados pessoais: fica só na base local."""
    try:
        from gtb.cad.automation import check_period
        check_period(start_date, end_date)
        return store.iml_check_results(start_date, end_date)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/cad/iml/case", dependencies=ADMIN_ONLY)
def cad_iml_case(natural_key: str) -> dict:
    """Relato e dados de uma vítima para confirmar o óbito à mão. Contém dados pessoais: só local."""
    try:
        return store.iml_case_detail(natural_key)
    except ValueError as error:
        raise HTTPException(404, str(error)) from error


@app.get("/cad/iml/homicides", dependencies=ADMIN_ONLY)
def homicide_followup(year: int = Query(ge=2000, le=2100)) -> dict:
    """Homicídios do ano frente às vítimas contadas no MVI CAD. Contém nomes: só no GTB local."""
    return store.homicide_followup(year)


@app.post("/cad/iml/homicides/victim", dependencies=ADMIN_ONLY)
def add_manual_mvi(body: ManualMviRequest, request: Request) -> dict:
    try:
        result = store.add_manual_mvi(body.year, body.occurrence, body.victim, body.category, body.note,
                                      body.death_date, request.state.user["username"])
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    cloud_sync.start()
    cloud_sync.wake.set()
    return result


@app.post("/cad/iml/homicides/dismiss", dependencies=ADMIN_ONLY)
def dismiss_homicide(body: HomicideDismissRequest, request: Request) -> dict:
    try:
        return store.dismiss_homicide(body.year, body.occurrence, body.note,
                                      request.state.user["username"], body.undo)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.post("/cad/token", dependencies=WRITERS_ONLY)
def cad_token(body: CadTokenRequest) -> dict:
    try:
        return cad_import.submit_token(body.token)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/disconnect", dependencies=WRITERS_ONLY)
def cad_disconnect(request: Request) -> dict:
    try:
        return cad_import.disconnect(request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/cancel", dependencies=WRITERS_ONLY)
def cad_cancel(request: Request) -> dict:
    try:
        return cad_import.cancel(request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/cad/live")
def cad_live(request: Request) -> dict:
    """Ocorrências de hoje lidas periodicamente na sessão CAD aberta. Só na memória local."""
    return cad_import.live_status(request.state.user["username"])


@app.post("/cad/live", dependencies=WRITERS_ONLY)
def cad_live_configure(body: CadLiveRequest, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.configure_live(body.enabled, body.interval_minutes, body.business_hours_only,
                                         body.cpf, body.password, request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/live/ack", dependencies=WRITERS_ONLY)
def cad_live_ack(request: Request) -> dict:
    cad_import.live.acknowledge()
    return cad_import.live_status(request.state.user["username"])


@app.get("/cad/menu", dependencies=WRITERS_ONLY)
def cad_menu() -> dict:
    return cad_import.menu()


@app.post("/cad/session", dependencies=WRITERS_ONLY)
def cad_session_start(body: CadAccessRequest, request: Request) -> dict:
    """Entrada no CAD sem consulta: atalho do dashboard. Se o tempo real estiver ligado, a leitura volta."""
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.start_session(body.cpf, body.password, request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/auto", dependencies=WRITERS_ONLY)
def cad_auto(request: Request) -> dict:
    """Dashboard aberto: reaproveita o token em vigor, liga o tempo real e atualiza as bases do CAD."""
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.start_auto(request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/session/forget", dependencies=WRITERS_ONLY)
def cad_session_forget(request: Request) -> dict:
    """Apaga a sessão do CAD guardada neste computador: a próxima entrada pede senha e token."""
    try:
        return cad_import.forget_session(request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/menu", dependencies=WRITERS_ONLY)
def cad_menu_start(body: CadAccessRequest, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.start_menu(body.cpf, body.password, request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/cad/menu/seized-screen", dependencies=WRITERS_ONLY)
def cad_menu_seized_screen(body: CadScreenRequest) -> dict:
    try:
        return cad_import.set_seized_screen(body.path)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/cad/seized")
def cad_seized(start_date: str, end_date: str) -> dict:
    """Bens apreendidos registrados no CAD para cruzar com a planilha de depósitos."""
    try:
        from gtb.cad.automation import check_period
        check_period(start_date, end_date)
        records = store.cad_seized_records(start_date, end_date)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    from gtb.cad.live import occurrence_key
    grid = cad_import.seized_grid()
    grid_items = [item | {"occurrence_key": occurrence_key(item["occurrence"])} for item in grid.get("items", [])
                  if not item.get("date") or start_date <= item["date"] <= end_date]
    return {"records": records + grid_items, "screen": grid.get("screen"), "fetched_at": grid.get("fetched_at"),
            "grid_period": [grid.get("start_date"), grid.get("end_date")]}


@app.post("/cad/seized", dependencies=WRITERS_ONLY)
def cad_seized_start(body: CadPeriodRequest, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        return cad_import.start_seized(body.cpf, body.password, body.start_date, body.end_date,
                                       request.state.user["username"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/imports/{source}", dependencies=WRITERS_ONLY)
async def import_source(source: str, request: Request, scope: str = "partial") -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    if source not in SOURCES:
        raise HTTPException(404, "Fonte desconhecida")
    if int(request.headers.get("content-length", "0")) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Arquivo acima de 64 MB")
    content = await request.body()
    filename = unquote(request.headers.get("x-filename", ""))
    try:
        result = store.import_file(source, filename, content, scope)
        cloud_sync.start()
        cloud_sync.wake.set()
        return result
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/imports/{source}/validate", dependencies=WRITERS_ONLY)
async def validate_import(source: str, request: Request) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    if source not in SOURCES:
        raise HTTPException(404, "Fonte desconhecida")
    if int(request.headers.get("content-length", "0")) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Arquivo acima de 64 MB")
    content = await request.body()
    filename = unquote(request.headers.get("x-filename", ""))
    try:
        return store.validate_file(source, filename, content)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/imports")
def imports(page: int = Query(1, ge=1, le=1_000_000),
            size: int = Query(20, ge=1, le=100)) -> dict:
    return {"items": store.batches(size, (page - 1) * size),
            "total": store.batch_count(), "page": page, "size": size}


@app.get("/imports/checkpoints/{source}", dependencies=ADMIN_ONLY)
def import_checkpoints(source: str) -> dict:
    try:
        return {"items": store.restore_points_for_source(source)}
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/imports/checkpoints/{source}/{point_id}/restore", dependencies=ADMIN_ONLY)
def restore_import_checkpoint(source: str, point_id: str) -> dict:
    if demo_mode():
        raise HTTPException(403, "Demonstração somente para consulta")
    try:
        result = store.restore_source_point(source, point_id)
        cloud_sync.start()
        cloud_sync.wake.set()
        return result
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/imports/{batch_id}/divergences")
def import_divergences(batch_id: str, page: int = Query(1, ge=1, le=1_000_000),
                       size: int = Query(100, ge=1, le=1000)) -> dict:
    return {"items": store.divergences(batch_id, size, (page - 1) * size),
            "total": store.audit_counts(batch_id)["divergences"],
            "page": page, "size": size}


@app.get("/imports/{batch_id}/quarantine")
def import_quarantine(batch_id: str, page: int = Query(1, ge=1, le=1_000_000),
                      size: int = Query(100, ge=1, le=1000)) -> dict:
    return {"items": store.quarantines(batch_id, size, (page - 1) * size),
            "total": store.audit_counts(batch_id)["quarantine"],
            "page": page, "size": size}


@app.get("/indicators/summary")
def indicators_summary(year: int | None = None, municipality: str | None = None,
                       bpm_only: bool = False) -> dict:
    return store.summary(year, municipality, bpm_only)


@app.get("/indicators/tco/analysis")
def tco_analysis(year: int | None = None, municipality: str | None = None) -> dict:
    return store.tco_analysis(year, municipality)


@app.get("/indicators/crimes/analysis")
def crime_analysis(kind: str, year: int | None = None, municipality: str | None = None) -> dict:
    try:
        return store.crime_analysis(kind, year, municipality)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/indicators/domestic/analysis")
def domestic_analysis(year: int | None = None, municipality: str | None = None) -> dict:
    return store.domestic_analysis(year, municipality)


@app.get("/indicators/arms/analysis")
def arms_analysis(year: int | None = None, municipality: str | None = None,
                  month: int | None = Query(None, ge=1, le=12),
                  start_date: date | None = None, end_date: date | None = None,
                  arm_type: str | None = None, situation: str | None = None) -> dict:
    try:
        return store.arms_analysis(year, municipality, month, start_date, end_date,
                                   arm_type, situation)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/indicators/drugs/analysis")
def drugs_analysis(year: int | None = None, municipality: str | None = None,
                   month: int | None = Query(None, ge=1, le=12),
                   start_date: date | None = None, end_date: date | None = None,
                   drug_type: str | None = None,
                   procedure: Annotated[list[str] | None, Query()] = None) -> dict:
    try:
        return store.drugs_analysis(year, municipality, month, start_date, end_date,
                                    drug_type, procedure)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/indicators/teams/analysis")
def teams_analysis(year: int | None = None, municipality: str | None = None,
                   month: int | None = Query(None, ge=1, le=12),
                   start_date: date | None = None, end_date: date | None = None,
                   team_name: str | None = None,
                   officer_registration: str | None = None,
                   nature_filter: str | None = None) -> dict:
    try:
        return store.teams_analysis(year, municipality, month, start_date, end_date,
                                    team_name, officer_registration, nature_filter)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/indicators/operations/{kind}/analysis")
def operational_analysis(kind: str, year: int | None = None,
                         municipality: str | None = None) -> dict:
    try:
        return store.operational_analysis(kind, year, municipality)
    except ValueError as error:
        raise HTTPException(404, str(error)) from error


@app.get("/indicators/mvi/{source}/analysis")
def mvi_analysis(source: str, year: int | None = None,
                 municipality: str | None = None) -> dict:
    try:
        return store.mvi_analysis(source, year, municipality)
    except ValueError as error:
        raise HTTPException(404, str(error)) from error


@app.get("/indicators/mvi/comparison")
def mvi_comparison(year: int | None = None, municipality: str | None = None) -> dict:
    return store.mvi_comparison(year, municipality)


@app.get("/indicators/mvi/neac-cad")
def neac_cad_confirmation(year: int | None = None, municipality: str | None = None) -> dict:
    """Vítimas do NEAC procuradas no CAD; usa nomes e dados do CAD, por isso fica só no GTB local."""
    return store.neac_cad_confirmation(year, municipality)


@app.post("/indicators/mvi/neac-cad/confirm/{cad_natural_key}", dependencies=ADMIN_ONLY)
def confirm_mvi_without_neac(cad_natural_key: str, body: MviNeacConfirmRequest, request: Request) -> dict:
    """Confere um MVI CAD sem par no NEAC (corroboração humana; não muda a contagem). Só no GTB local."""
    try:
        return store.confirm_mvi_without_neac(cad_natural_key, body.decision, body.note,
                                              request.state.user["username"], body.death_date)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error


@app.get('/mvi/cad/reviews', dependencies=ADMIN_ONLY)
def mvi_cad_reviews(page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100),
                    status: str = 'pending', focus: str = 'all') -> dict:
    try:
        return store.mvi_cad_review_cases(page, size, status, focus)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/mvi/cad/reviews/{natural_key}', dependencies=ADMIN_ONLY)
def review_mvi_cad(natural_key: str, body: MviCadReviewRequest, request: Request) -> dict:
    try:
        result = store.review_mvi_cad(natural_key, body.row_hash, body.decision,
                                      body.category, request.state.user['username'],
                                      body.evidence_note, body.death_date)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    cloud_sync.start()
    cloud_sync.wake.set()
    return result


@app.get('/map/location-reviews', dependencies=ADMIN_ONLY)
def map_location_reviews(page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100),
                         status: str = 'pending') -> dict:
    try:
        return store.map_location_review_cases(page, size, status)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/map/location-reviews/{source}/{natural_key}', dependencies=ADMIN_ONLY)
def review_map_location(source: str, natural_key: str, body: MapLocationReviewRequest,
                        request: Request) -> dict:
    try:
        result = store.review_map_location(source, natural_key, body.row_hash,
                                           body.latitude, body.longitude,
                                           request.state.user['username'])
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    cloud_sync.start()
    cloud_sync.wake.set()
    return result


narrative_job = NarrativeJob(store)
motive_job = MotiveJob(store)


def ollama_client() -> OllamaClient:
    return OllamaClient()


def ai_model(models: list[dict]) -> str | None:
    """Modelo escolhido pelo administrador, se ainda instalado; senão a sugestão automática."""
    chosen = store.ai_setting("model")
    names = {model["name"] for model in models}
    return chosen if chosen in names else suggested_model(models)


@app.get('/ai/status', dependencies=ADMIN_ONLY)
def ai_status() -> dict:
    client = ollama_client()
    try:
        version = client.version()
        models = client.models()
        available, message = True, ""
    except (OllamaUnavailable, OllamaError) as error:
        version, models, available, message = "", [], False, str(error)
    return {"available": available, "message": message, "host": client.host,
            "version": version, "models": models,
            "model": ai_model(models) if available else store.ai_setting("model"),
            "job": narrative_job.status(), "summary": store.ai_narrative_summary()}


@app.post('/ai/settings', dependencies=ADMIN_ONLY)
def save_ai_settings(body: AiSettingsRequest) -> dict:
    try:
        names = {model["name"] for model in ollama_client().models()}
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if body.model not in names:
        raise HTTPException(422, "Modelo não instalado no Ollama.")
    store.save_ai_setting("model", body.model)
    return {"model": body.model}


@app.post('/ai/narratives/classify', dependencies=ADMIN_ONLY)
def classify_narratives(body: AiClassifyRequest) -> dict:
    if body.limit is not None and not 1 <= body.limit <= 100_000:
        raise HTTPException(422, "Limite inválido.")
    try:
        model = ai_model(ollama_client().models())
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if not model:
        raise HTTPException(503, "Nenhum modelo instalado no Ollama. Instale um, por exemplo: ollama pull qwen3.5:4b")
    try:
        return narrative_job.start(model, body.limit)
    except RuntimeError as error:
        raise HTTPException(409, str(error)) from error


@app.post('/ai/narratives/cancel', dependencies=ADMIN_ONLY)
def cancel_narratives() -> dict:
    return narrative_job.cancel()


@app.get('/ai/narratives/reviews', dependencies=ADMIN_ONLY)
def narrative_reviews(page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=50),
                      status: str = 'pending') -> dict:
    try:
        return store.ai_narrative_reviews(page, size, status)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get('/ai/narratives/unidentified', dependencies=ADMIN_ONLY)
def narrative_unidentified(page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=50),
                           source: str = 'all') -> dict:
    try:
        return store.ai_unidentified_cases(page, size, source)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/ai/narratives/reviews/{source}/{natural_key}', dependencies=ADMIN_ONLY)
def review_narrative(source: str, natural_key: str, body: NarrativeInstrumentRequest,
                     request: Request) -> dict:
    try:
        result = store.review_narrative_instrument(source, natural_key, body.row_hash,
                                                   body.instrument,
                                                   request.state.user['username'])
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    cloud_sync.start()
    cloud_sync.wake.set()
    return result


@app.get('/ai/motives/status', dependencies=ADMIN_ONLY)
def motive_status() -> dict:
    return {"job": motive_job.status(), "summary": store.ai_motive_summary()}


@app.post('/ai/motives/classify', dependencies=ADMIN_ONLY)
def classify_motives(body: AiClassifyRequest) -> dict:
    if body.limit is not None and not 1 <= body.limit <= 100_000:
        raise HTTPException(422, "Limite inválido.")
    try:
        model = ai_model(ollama_client().models())
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if not model:
        raise HTTPException(503, "Nenhum modelo instalado no Ollama. Instale um, por exemplo: ollama pull qwen3.5:4b")
    try:
        return motive_job.start(model, body.limit)
    except RuntimeError as error:
        raise HTTPException(409, str(error)) from error


@app.post('/ai/motives/cancel', dependencies=ADMIN_ONLY)
def cancel_motives() -> dict:
    return motive_job.cancel()


@app.get('/ai/motives/reviews', dependencies=ADMIN_ONLY)
def motive_reviews(page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=50),
                   status: str = 'pending') -> dict:
    try:
        return store.ai_motive_reviews(page, size, status)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/ai/motives/reviews/{source}/{natural_key}', dependencies=ADMIN_ONLY)
def review_motive(source: str, natural_key: str, body: MotiveReviewRequest, request: Request) -> dict:
    try:
        result = store.review_motive(source, natural_key, body.row_hash, body.motive,
                                     request.state.user['username'])
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    cloud_sync.start()
    cloud_sync.wake.set()
    return result


# Vínculos e risco doméstico usam nomes, telefones e endereços: só local, só administrador.
@app.get('/links/analysis', dependencies=ADMIN_ONLY)
def link_analysis(municipality: str | None = None) -> dict:
    return store.link_analysis(municipality)


@app.get('/domestic/risk', dependencies=ADMIN_ONLY)
def domestic_risk_cases(municipality: str | None = None) -> dict:
    return store.domestic_risk_cases(municipality)


def assistant_model() -> str:
    try:
        model = ai_model(ollama_client().models())
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if not model:
        raise HTTPException(503, "Nenhum modelo instalado no Ollama.")
    return model


@app.get('/assistant/status')
def assistant_status() -> dict:
    """Disponível para qualquer perfil: diz se o Stiven pode usar a IA local."""
    try:
        model = ai_model(ollama_client().models())
    except (OllamaUnavailable, OllamaError):
        return {"available": False, "model": None}
    return {"available": bool(model), "model": model}


@app.post('/assistant/interpret')
def assistant_interpret(body: AssistantInterpretRequest) -> dict:
    model = assistant_model()
    try:
        return ai_interpret(ollama_client(), model, body.question, body.reference,
                            body.indicators, body.cities, body.previous)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error


@app.post('/assistant/rewrite')
def assistant_rewrite(body: AssistantRewriteRequest) -> dict:
    model = assistant_model()
    try:
        return ai_rewrite(ollama_client(), model, body.question, body.answer)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error


embedding_job = EmbeddingJob(store)


def embedding_model(models: list[dict]) -> str | None:
    chosen = store.ai_setting("embedding_model")
    return chosen if chosen in {model["name"] for model in models} else suggested_embedding_model(models)


def require_embedding_model() -> str:
    try:
        model = embedding_model(ollama_client().embedding_models())
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if not model:
        raise HTTPException(503, "Nenhum modelo de embeddings instalado. No terminal: ollama pull bge-m3")
    return model


@app.get('/ai/similar/status', dependencies=ADMIN_ONLY)
def similar_status() -> dict:
    try:
        models = ollama_client().embedding_models()
        available = True
    except (OllamaUnavailable, OllamaError):
        models, available = [], False
    model = embedding_model(models) if available else store.ai_setting("embedding_model")
    return {"available": available, "models": models, "model": model,
            "job": embedding_job.status(), "summary": store.ai_embedding_summary(model)}


@app.post('/ai/similar/settings', dependencies=ADMIN_ONLY)
def save_similar_settings(body: AiSettingsRequest) -> dict:
    try:
        names = {model["name"] for model in ollama_client().embedding_models()}
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    if body.model not in names:
        raise HTTPException(422, "Modelo de embeddings não instalado no Ollama.")
    store.save_ai_setting("embedding_model", body.model)
    return {"model": body.model}


@app.post('/ai/similar/index', dependencies=ADMIN_ONLY)
def index_similar(body: AiClassifyRequest) -> dict:
    if body.limit is not None and not 1 <= body.limit <= 200_000:
        raise HTTPException(422, "Limite inválido.")
    model = require_embedding_model()
    try:
        return embedding_job.start(model, body.limit)
    except RuntimeError as error:
        raise HTTPException(409, str(error)) from error


@app.post('/ai/similar/cancel', dependencies=ADMIN_ONLY)
def cancel_similar() -> dict:
    return embedding_job.cancel()


@app.post('/ai/similar/search', dependencies=ADMIN_ONLY)
def search_similar(body: SimilarSearchRequest) -> dict:
    text = " ".join(body.text.split())
    if not 5 <= len(text) <= 1000:
        raise HTTPException(422, "Descreva o caso com 5 a 1.000 caracteres.")
    model = require_embedding_model()
    try:
        vector = ollama_client().embed(model, [text])[0]
        items = store.similar_cases(vector, model, source=body.source, city=body.city,
                                    start=str(body.start) if body.start else None,
                                    end=str(body.end) if body.end else None, limit=body.limit)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error
    return {"model": model, "items": items}


@app.get('/ai/similar/records/{source}/{natural_key}', dependencies=ADMIN_ONLY)
def similar_to_record(source: str, natural_key: str, limit: int = Query(10, ge=1, le=50)) -> dict:
    model = require_embedding_model()
    vector = store.record_embedding(source, natural_key, model)
    if vector is None:
        raise HTTPException(404, "Este registro ainda não foi indexado.")
    try:
        items = store.similar_cases(vector, model, exclude=(source, natural_key), limit=limit)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {"model": model, "items": items}


@app.get('/ai/similar/series', dependencies=ADMIN_ONLY)
def similar_series(days: int = Query(90, ge=7, le=365), threshold: float = Query(0.8, ge=0.5, le=0.99),
                   minimum: int = Query(3, ge=2, le=20)) -> dict:
    model = require_embedding_model()
    try:
        return {"model": model, "items": store.similar_series(model, days=days, threshold=threshold,
                                                              minimum=minimum)}
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/assistant/draft')
def assistant_draft(body: AssistantDraftRequest) -> dict:
    """Rascunho de explicação de alerta ou de análise do boletim, conferido contra os fatos."""
    model = assistant_model()
    try:
        return ai_draft(ollama_client(), model, body.kind, body.facts)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (OllamaUnavailable, OllamaError) as error:
        raise HTTPException(503, str(error)) from error


@app.get("/records/{source}")
def records(source: str, page: int = 1, size: int = 20, year: int | None = None,
            municipality: str | None = None, victim: str | None = None,
            eligible_only: bool = False, category_prefix: str | None = None,
            indicator: str | None = None, start_date: date | None = None,
            end_date: date | None = None,
            month: int | None = Query(None, ge=1, le=12),
            arm_type: str | None = None, situation: str | None = None,
            drug_type: str | None = None, team_name: str | None = None,
            officer_registration: str | None = None,
            nature_filter: str | None = None,
            procedure: Annotated[list[str] | None, Query()] = None) -> dict:
    try:
        return store.records(source, page, size, year, municipality, victim, eligible_only,
                             category_prefix, indicator, start_date, end_date,
                             month, arm_type, situation, drug_type, team_name,
                             officer_registration, nature_filter, procedure)
    except ValueError as error:
        raise HTTPException(404 if source not in SOURCES else 422, str(error)) from error


@app.get("/consolidated-records")
def consolidated_records(page: int = Query(1, ge=1, le=1_000_000),
                         size: int = Query(50, ge=1, le=100),
                         source: str | None = None, year: int | None = None,
                         municipality: str | None = None,
                         search: str | None = None) -> dict:
    try:
        return store.consolidated_records(page, size, source, year, municipality, search)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.get("/municipalities/overview")
def municipalities_overview(year: int | None = None) -> dict:
    return {"items": store.municipality_overview(year)}


@app.get("/mvi/{source}/records/{natural_key}/versions")
def mvi_record_versions(source: str, natural_key: str) -> dict:
    try:
        versions = store.mvi_record_versions(source, natural_key)
    except ValueError as error:
        raise HTTPException(404, str(error)) from error
    if not versions:
        raise HTTPException(404, "Caso MVI não encontrado")
    return {"items": versions}


@app.get("/mvi/{source}/records/{natural_key}")
def mvi_record_detail(source: str, natural_key: str, version: int | None = None) -> dict:
    try:
        detail = store.mvi_record_detail(source, natural_key, version)
    except ValueError as error:
        raise HTTPException(404, str(error)) from error
    if detail is None:
        raise HTTPException(404, "Caso MVI não encontrado")
    return detail
