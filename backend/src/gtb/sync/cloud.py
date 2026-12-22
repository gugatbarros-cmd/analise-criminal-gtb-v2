"""Publicação autenticada no Firestore Spark, isolada das bases do legado."""
import base64
import gzip
import hashlib
import json
import os
import threading
import uuid
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from gtb.sync.snapshot import build_consistent_snapshot as build_snapshot
from gtb.sync.snapshot import machine_name

API_KEY = 'AIzaSyCh4pw9HsXVEz7RbIq_Ee5v7oGWxC66qnM'
PROJECT = 'analisecriminalgtb'
DOCUMENT = f'projects/{PROJECT}/databases/(default)/documents/sharedBases/gtb2-online'
ROOT = f'https://firestore.googleapis.com/v1/{DOCUMENT}'
AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY


def request_json(url, payload=None, token=None, method=None):
    headers = {'Content-Type': 'application/json'}
    form = url.startswith('https://securetoken.googleapis.com/')
    if form:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    body = None if payload is None else (urlencode(payload) if form else json.dumps(payload)).encode()
    request = Request(url, body,
                      headers, method=method)
    try:
        with urlopen(request, timeout=90 if url.endswith('/documents:commit') else 45) as response:
            return json.load(response)
    except HTTPError as error:
        if error.code == 429:
            raise ValueError('Cota gratuita indisponível. O envio será tentado depois; nenhum plano pago será ativado.') from None
        if error.code in (401, 403):
            raise ValueError('Acesso online recusado. Conecte uma conta online autorizada.') from None
        if error.code == 404:
            return None
        raise ValueError(f'Serviço online indisponível (HTTP {error.code}).') from None


SOURCE_LABELS = {'ocorrencias': 'Ocorrências', 'drogas': 'Drogas', 'armas': 'Armas',
                 'mvi_cad': 'MVI CAD', 'mvi_neac': 'MVI NEAC', 'guarnicoes': 'Guarnições'}


def coverage_from_snapshot(snapshot: dict) -> dict:
    """Ficha das bases de uma cópia publicada; cópias anteriores à ficha são lidas pelas tabelas."""
    if isinstance(snapshot.get('coverage'), dict):
        return snapshot['coverage']
    result = {}
    for source, items in (snapshot.get('records') or {}).items():
        if items:
            days = [str(item.get('event_date'))[:10] for item in items if item.get('event_date')]
            result[source] = {'records': len(items), 'last_event': max(days) if days else None,
                              'last_import': None}
    return result


def behind_sources(local: dict, remote: dict) -> list[dict]:
    """Bases em que a cópia publicada está à frente desta máquina (fato mais recente ou mais registros)."""
    behind = []
    for source, theirs in sorted(remote.items()):
        mine = local.get(source) or {'records': 0, 'last_event': None, 'last_import': None}
        newer = (theirs.get('last_event') or '') > (mine.get('last_event') or '')
        more = int(theirs.get('records') or 0) > int(mine.get('records') or 0)
        if newer or more:
            behind.append({'source': source, 'label': SOURCE_LABELS.get(source, source),
                           'local': mine, 'remote': theirs})
    return behind


def day_label(value: str | None) -> str:
    if not value:
        return 'sem dados'
    year, month, day = value[:10].split('-')
    return f'{day}/{month}/{year}'


def behind_message(behind: list[dict], machine: str) -> str:
    parts = [f"{item['label']} até {day_label(item['remote'].get('last_event'))} com "
             f"{int(item['remote'].get('records') or 0):,} registros (aqui: até "
             f"{day_label(item['local'].get('last_event'))}, {int(item['local'].get('records') or 0):,})".replace(',', '.')
             for item in behind]
    origin = f' vindos de {machine}' if machine else ''
    return (f"Envio suspenso: o site tem dados mais recentes{origin} — " + '; '.join(parts) +
            '. Importe essas bases neste computador para publicar, ou use “Publicar mesmo assim”.')


def protect(value: bytes, decrypt=False) -> bytes:
    """DPAPI do Windows: credencial vinculada ao usuário, sem guardar a senha."""
    import ctypes
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_byte))]
    buffer = ctypes.create_string_buffer(value)
    source = Blob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_byte)))
    target = Blob()
    if decrypt:
        ok = ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(source), None,
            None, None, None, 1, ctypes.byref(target))
    else:
        ok = ctypes.windll.crypt32.CryptProtectData(ctypes.byref(source), ctypes.c_wchar_p('GTB2'),
            None, None, None, 1, ctypes.byref(target))
    if not ok:
        raise OSError('Não foi possível proteger a credencial online neste Windows.')
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        ctypes.windll.kernel32.LocalFree(target.data)


class CloudSync:
    def __init__(self, store, directory: Path, version: str):
        self.store, self.directory, self.version = store, directory, version
        self.credential = directory / 'online-credential.dpapi'
        self.state_file = directory / 'online-state.json'
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.started = False
        self.busy = False
        self.epoch = 0
        self.force = False
        self.state ={'status': 'not_configured', 'message': 'Conecte sua conta para sincronizar.'}
        if self.state_file.exists():
            self.state.update(json.loads(self.state_file.read_text('utf-8')))

    def status(self):
        return self.state | {'configured': self.credential.exists(), 'busy': self.busy,
            'version': self.version, 'machine': machine_name(), 'url':'https://gugatbarros-cmd.github.io/analise-criminal-gtb-v2/'}

    def save_state(self, **values):
        self.state.update(values)
        temporary = self.state_file.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.state, ensure_ascii=False), 'utf-8')
        os.replace(temporary, self.state_file)

    def start(self):
        with self.lock:
            if self.started:
                return
            self.started = True
        threading.Thread(target=self.run, daemon=True, name='gtb-online-sync').start()

    def connect(self, email, password):
        session = request_json(AUTH, {'email': email.strip(), 'password': password,
                                      'returnSecureToken': True})
        # A leitura também verifica permissão nas regras existentes do Firestore.
        request_json(ROOT, token=session['idToken'])
        if session['email'].lower() != 'gugatbarros@hotmail.com':
            profile = request_json(f'https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/users/{session["localId"]}', token=session['idToken'])
            fields = (profile or {}).get('fields', {})
            if fields.get('status', {}).get('stringValue') != 'active' or fields.get('role', {}).get('stringValue') != 'analyst':
                raise ValueError('A conta deve ser administradora ou analista ativa para enviar dados.')
        with self.lock:
            self.epoch += 1
            temporary = self.credential.with_suffix('.tmp')
            temporary.write_bytes(protect(session['refreshToken'].encode()))
            os.replace(temporary, self.credential)
            self.save_state(status='pending', email=session['email'], signature='',
                            message='Conectado. Preparando a primeira sincronização.')
        self.start()
        self.wake.set()

    def disconnect(self):
        with self.lock:
            self.epoch += 1
            self.force = False
            self.credential.unlink(missing_ok=True)
            self.save_state(status='not_configured', email='', signature='', behind=[],
                            message='Sincronização desativada neste computador.')

    def publish_anyway(self):
        """Ação do administrador: substitui a cópia online mesmo que ela esteja à frente desta máquina."""
        with self.lock:
            if not self.credential.exists():
                raise ValueError('Conecte a conta online primeiro.')
            self.force = True
        self.start()
        self.wake.set()

    def remote_snapshot_info(self, token: str, previous: dict | None) -> dict | None:
        """Ficha da cópia publicada; baixada só quando a geração muda e guardada no estado local."""
        fields = (previous or {}).get('fields', {})
        generation = fields.get('generation', {}).get('stringValue')
        if not generation:
            return None
        cached = self.state.get('remote') or {}
        if cached.get('generation') == generation and isinstance(cached.get('coverage'), dict):
            return cached
        count = int(fields.get('chunkCount', {}).get('integerValue', '0'))
        if not 0 < count <= 50:
            return None
        hashes = [value.get('stringValue') for value in
                  fields.get('chunkHashes', {}).get('arrayValue', {}).get('values', [])]
        parts = []
        for index in range(count):
            document = request_json(f'{ROOT}/chunks/{generation}-{index}', token=token)
            content = ((document or {}).get('fields', {}).get('content', {}).get('stringValue'))
            if content is None or (index < len(hashes) and
                                   hashlib.sha256(content.encode()).hexdigest() != hashes[index]):
                return None  # cópia incompleta ou corrompida: publicar uma íntegra corrige
            parts.append(content)
        try:
            snapshot = json.loads(gzip.decompress(base64.b64decode(''.join(parts))))
        except (ValueError, OSError):
            return None
        info = {'generation': generation, 'machine': snapshot.get('machine') or '',
                'savedAt': snapshot.get('syncedAt') or fields.get('savedAt', {}).get('stringValue'),
                'updatedBy': fields.get('updatedBy', {}).get('stringValue', ''),
                'coverage': coverage_from_snapshot(snapshot)}
        with self.lock:
            self.save_state(remote=info)
        return info

    def run(self):
        while True:
            try:
                self.sync_once()
            except Exception as error:  # noqa: BLE001 -- worker must record failures and retry
                # Nunca registrar URL de autenticação, senha ou token.
                with self.lock:
                    if self.credential.exists():
                        self.save_state(status='retry', message=str(error) if isinstance(error, ValueError)
                                        else 'Sem conexão ou falha no envio. Nova tentativa em até 5 minutos.')
            self.wake.wait(300)
            self.wake.clear()

    def sync_once(self):
        with self.lock:
            if not self.credential.exists():
                return
            epoch = self.epoch
            force, self.force = self.force, False
            refresh = protect(self.credential.read_bytes(), decrypt=True).decode()
        batches = self.store.batches()
        if not batches:
            with self.lock:
                self.save_state(status='pending', message='Nenhuma importação local para enviar. A base online existente foi preservada.')
            return
        signature = hashlib.sha256(json.dumps([self.version,
            [(b['id'], str(b['imported_at'])) for b in batches],
            self.store.processed_revision_signature()]).encode()).hexdigest()
        if signature == self.state.get('signature') and not force:
            return
        self.busy = True
        try:
            with self.lock:
                self.save_state(status='syncing', message='Conferindo a cópia online antes de enviar…')
            session = request_json('https://securetoken.googleapis.com/v1/token?key=' + API_KEY,
                                   {'grant_type': 'refresh_token', 'refresh_token': refresh})
            token = session['id_token']
            # Várias máquinas podem publicar: a cópia online só é substituída por outra
            # que não esteja atrás dela em nenhuma base, salvo decisão do administrador.
            previous = request_json(ROOT, token=token)
            local_coverage = self.store.data_coverage()
            if previous and not force:
                remote = self.remote_snapshot_info(token, previous)
                behind = behind_sources(local_coverage, remote['coverage']) if remote else []
                if behind:
                    with self.lock:
                        if epoch == self.epoch:
                            self.save_state(status='blocked', behind=behind,
                                            message=behind_message(behind, remote.get('machine', '')))
                    return
            with self.lock:
                self.save_state(status='syncing', behind=[],
                                message='Preparando e enviando os dados processados…')
            snapshot = build_snapshot(self.store, self.version)
            payload = gzip.compress(json.dumps(snapshot, ensure_ascii=False, default=str,
                                    separators=(',', ':')).encode(), mtime=0)
            content = base64.b64encode(payload).decode()
            if len(content) > 20_000_000:
                raise ValueError('Sincronização indisponível: cópia acima de 20 MB. Bases locais preservadas; nenhum upgrade pago será feito.')
            chunks = [content[i:i+400000] for i in range(0, len(content), 400000)]
            generation = 'gtb2-' + uuid.uuid4().hex
            writes = []
            for index, chunk in enumerate(chunks):
                writes.append({'update': {'name': DOCUMENT + '/chunks/' + generation + '-' + str(index),
                    'fields': {'generation': {'stringValue': generation},
                               'index': {'integerValue': str(index)}, 'content': {'stringValue': chunk}}}})
            timestamp = datetime.now(UTC).isoformat()
            fields = {'chunkCount': {'integerValue': str(len(chunks))},
                'chunkHashes': {'arrayValue': {'values': [{'stringValue': hashlib.sha256(chunk.encode()).hexdigest()} for chunk in chunks]}},
                'generation': {'stringValue': generation}, 'savedAt': {'stringValue': timestamp},
                'updatedBy': {'stringValue': self.state.get('email', '')}}
            metadata = {'update': {'name': DOCUMENT, 'fields': fields},
                'updateTransforms': [{'fieldPath': 'updatedAt', 'setToServerValue': 'REQUEST_TIME'}],
                'currentDocument': {'updateTime': previous['updateTime']} if previous else {'exists': False}}
            writes.append(metadata)
            if previous:
                old = previous['fields']
                old_generation = old['generation']['stringValue']
                old_count = int(old['chunkCount']['integerValue'])
                if old_count > 50:
                    raise ValueError('Cópia remota fora do limite esperado. Conferência manual necessária.')
                writes.extend({'delete': DOCUMENT + '/chunks/' + old_generation + '-' + str(i)} for i in range(old_count))
            commit_url = f'https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents:commit'
            # Até 8 MB, preservar a publicação em uma única transação. Acima disso,
            # gravar blocos invisíveis em lotes menores que o limite da API e trocar
            # o manifesto apenas depois de todos os blocos estarem íntegros.
            with self.lock:
                if epoch != self.epoch or not self.credential.exists():
                    return
                if len(content) <= 8_000_000:
                    request_json(commit_url, {'writes': writes}, token)
                else:
                    staged = []
                    try:
                        for start in range(0, len(chunks), 3):
                            batch = writes[start:min(start + 3, len(chunks))]
                            request_json(commit_url, {'writes': batch}, token)
                            staged.extend(entry['update']['name'] for entry in batch)
                        request_json(commit_url, {'writes': writes[len(chunks):]}, token)
                    except Exception:
                        # A geração anterior segue visível; retirar os blocos novos
                        # caso um envio parcial ou a troca do manifesto falhe.
                        for start in range(0, len(staged), 100):
                            try:
                                request_json(commit_url, {'writes': [{'delete': name} for name in staged[start:start + 100]]}, token)
                            except Exception:  # noqa: BLE001, S110 -- preserve the original sync error
                                pass
                        raise
                # Persistir o refresh token rotacionado, nunca a senha.
                self.credential.write_bytes(protect(session['refresh_token'].encode()))
                # A cópia recém-publicada passa a ser a referência, sem precisar baixá-la de novo.
                self.save_state(status='synced', signature=signature, lastSyncedAt=timestamp, behind=[],
                    remote={'generation': generation, 'machine': snapshot.get('machine', machine_name()),
                            'savedAt': timestamp, 'updatedBy': self.state.get('email', ''),
                            'coverage': snapshot.get('coverage', local_coverage)},
                    message=('Publicado por decisão do administrador, substituindo a cópia online. ' if force else '') +
                            'Dados sincronizados. A página online verifica atualizações a cada minuto.')
        finally:
            self.busy = False
