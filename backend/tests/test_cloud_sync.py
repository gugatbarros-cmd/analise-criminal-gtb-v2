import gzip
import json

import pytest
from test_imports import cad, csv_bytes

from gtb.db.store import Store
from gtb.sync import cloud
from gtb.sync.snapshot import build_consistent_snapshot, build_snapshot


def test_snapshot_keeps_all_pages_and_exact_indicator_totals(tmp_path):
    store = Store(tmp_path / 'test.duckdb')
    csv = 'Número da ocorrência,Data,Cidade,Natureza\n' + ''.join(
        f'SYNTH-{i},05/01/2026,Igaci,Roubo consumado\n' for i in range(105))
    store.import_file('ocorrencias', 'synthetic.csv', csv.encode())
    snapshot = build_snapshot(store, 'test-version')
    assert len(snapshot['records']['ocorrencias']) == 105
    assert snapshot['views']['2026|*']['summary'] == store.summary(2026, bpm_only=True)
    assert snapshot['views']['2026|igaci']['tco'] == store.tco_analysis(2026, 'Igaci')
    assert snapshot['auditLocalOnly'] is True
    assert snapshot['audit'] == {}
    assert 'password' not in json.dumps(snapshot, default=str)


def test_snapshot_mvi_details_keep_nic_and_omit_unused_personal_columns(tmp_path):
    store = Store(tmp_path / 'test.duckdb')
    row = cad(**{'CPF': '11122233344', 'RG': 'RG-SECRET', 'E-mail': 'secret@example.test',
                 'Telefone': '999999999', 'Descrição física': 'Cabelo azul',
                 'Relato': 'Disparo com arma de fogo'})
    store.import_file('mvi_cad', 'cad.csv', csv_bytes([row]))
    snapshot = build_snapshot(store, 'test-version')
    detail = next(iter(snapshot['details']['mvi_cad'].values()))['current']
    fields = detail['fields']
    assert fields['Nº NIC'] == 'NIC-111'
    assert len(fields) <= 19
    encoded = json.dumps(fields, ensure_ascii=False)
    assert all(secret not in encoded for secret in ('11122233344', 'RG-SECRET',
                                                   'secret@example.test', '999999999', 'Cabelo azul'))
    assert 'Disparo com arma de fogo' in encoded


class SyntheticStore:
    def __init__(self):
        self.batch = 'synthetic-batch-1'
        self.revision = 'synthetic-no-reviews'

    def batches(self):
        return [{'id': self.batch, 'imported_at': '2026-10-29'}]

    def processed_revision_signature(self):
        return self.revision

    def data_coverage(self):
        return self.coverage


SyntheticStore.coverage = {'ocorrencias': {'records': 10, 'last_event': '2026-12-20', 'last_import': None}}


def configured(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(cloud, 'protect', lambda value, decrypt=False: value)
    monkeypatch.setattr(cloud, 'build_snapshot', lambda store, version: {
        'version': version, 'records': {'ocorrencias': [{'occurrence': store.batch}]}})
    sync = cloud.CloudSync(SyntheticStore(), tmp_path, 'test-version')
    sync.credential.write_bytes(b'synthetic-refresh')
    sync.state['email'] = 'synthetic@example.test'
    def request(url, payload=None, token=None, method=None):
        calls.append((url, payload, token))
        if 'securetoken' in url:
            return {'id_token': 'synthetic-id', 'refresh_token': 'synthetic-rotated'}
        if url.endswith(':commit'):
            return {}
        return None
    monkeypatch.setattr(cloud, 'request_json', request)
    return sync, calls


def test_sync_is_atomic_authenticated_and_repeated_only_after_change(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    sync.sync_once()
    commit = next(call for call in calls if call[0].endswith(':commit'))
    assert commit[2] == 'synthetic-id'
    writes = commit[1]['writes']
    assert len(writes) == 2
    assert writes[-1]['update']['name'].endswith('/sharedBases/gtb2-online')
    assert writes[-1]['currentDocument'] == {'exists': False}
    assert writes[-1]['updateTransforms'][0]['setToServerValue'] == 'REQUEST_TIME'
    content = writes[0]['update']['fields']['content']['stringValue']
    import base64
    assert json.loads(gzip.decompress(base64.b64decode(content)))['records']['ocorrencias'][0]['occurrence'] == 'synthetic-batch-1'
    assert sync.state['status'] == 'synced'
    assert sync.credential.read_bytes() == b'synthetic-rotated'
    previous = len(calls)
    sync.sync_once()
    assert len(calls) == previous  # nenhuma leitura periódica sem mudança local
    sync.store.batch = 'synthetic-batch-2'
    sync.sync_once()
    assert len([call for call in calls if call[0].endswith(':commit')]) == 2
    sync.store.revision = 'synthetic-confirmed-review'
    sync.sync_once()
    assert len([call for call in calls if call[0].endswith(':commit')]) == 3


def test_large_snapshot_stages_chunks_before_switching_manifest(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    monkeypatch.setattr(cloud.gzip, 'compress', lambda *args, **kwargs: b'x' * 6_000_001)
    sync.sync_once()
    commits = [call[1]['writes'] for call in calls if call[0].endswith(':commit')]
    assert len(commits) == 8
    assert all(len(batch) <= 3 for batch in commits[:-1])
    assert all('update' in write and '/chunks/' in write['update']['name'] for batch in commits[:-1] for write in batch), [
        (index, offset, write.get('update', {}).get('name', list(write)))
        for index, batch in enumerate(commits[:-1]) for offset, write in enumerate(batch)
        if 'update' not in write or '/chunks/' not in write['update']['name']]
    assert commits[-1][0]['update']['name'] == cloud.DOCUMENT
    assert commits[-1][0]['update']['fields']['chunkCount']['integerValue'] == '21'
    assert sync.state['status'] == 'synced'


def test_failure_preserves_pending_data_and_disconnect_stops_remote_calls(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    normal = cloud.request_json
    def fail(url, *args, **kwargs):
        if url.endswith(':commit'):
            raise ValueError('Cota gratuita indisponível')
        return normal(url, *args, **kwargs)
    monkeypatch.setattr(cloud, 'request_json', fail)
    with pytest.raises(ValueError, match='Cota gratuita'):
        sync.sync_once()
    assert not sync.state.get('signature')
    assert not sync.busy
    sync.disconnect()
    previous = len(calls)
    sync.sync_once()
    assert len(calls) == previous
    assert not sync.credential.exists()


def test_dpapi_round_trip_on_windows():
    import sys
    if sys.platform != 'win32':
        pytest.skip('DPAPI disponível apenas no Windows')
    protected = cloud.protect(b'synthetic-credential-only')
    assert protected != b'synthetic-credential-only'
    assert cloud.protect(protected, decrypt=True) == b'synthetic-credential-only'


def test_export_uses_copy_and_releases_origin_before_analysis(tmp_path, monkeypatch):
    import gtb.sync.snapshot as module
    store = Store(tmp_path / 'origin.duckdb')
    def inspect(copy, version):
        assert copy.path != store.path
        assert copy.path.exists()
        assert not store.lock._is_owned()
        assert version == 'synthetic'
        return {'version': version}
    monkeypatch.setattr(module, 'build_snapshot', inspect)
    assert build_consistent_snapshot(store, 'synthetic') == {'version': 'synthetic'}
    assert not list(tmp_path.glob('gtb-online-*'))


def test_replacement_uses_precondition_and_deletes_previous_chunks_atomically(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    normal = cloud.request_json
    def existing(url, *args, **kwargs):
        if url == cloud.ROOT:
            return {'updateTime': '2026-10-29T12:00:00Z', 'fields': {
                'generation': {'stringValue': 'gtb2-synthetic-old'},
                'chunkCount': {'integerValue': '2'}}}
        return normal(url, *args, **kwargs)
    monkeypatch.setattr(cloud, 'request_json', existing)
    sync.sync_once()
    writes = next(call for call in calls if call[0].endswith(':commit'))[1]['writes']
    assert writes[1]['currentDocument'] == {'updateTime': '2026-10-29T12:00:00Z'}
    assert writes[2:] == [{'delete': cloud.DOCUMENT + '/chunks/gtb2-synthetic-old-0'},
                          {'delete': cloud.DOCUMENT + '/chunks/gtb2-synthetic-old-1'}]


def test_refresh_transport_uses_documented_form_encoding(monkeypatch):
    from io import BytesIO
    def transport(request, timeout):
        assert request.get_header('Content-type') == 'application/x-www-form-urlencoded'
        assert request.data == b'grant_type=refresh_token&refresh_token=synthetic%2Bvalue'
        return BytesIO(b'{"id_token":"synthetic"}')
    monkeypatch.setattr(cloud, 'urlopen', transport)
    result = cloud.request_json('https://securetoken.googleapis.com/v1/token?key=synthetic',
        {'grant_type': 'refresh_token', 'refresh_token': 'synthetic+value'})
    assert result['id_token'] == 'synthetic'


def remote_copy(monkeypatch, coverage, machine='PC-SINTETICO-A', reads=None):
    """Cópia online sintética publicada por outra máquina, com a ficha das bases."""
    import base64
    content = base64.b64encode(gzip.compress(json.dumps(
        {'machine': machine, 'syncedAt': '2026-12-22T10:00:00+00:00', 'coverage': coverage}).encode())).decode()
    import hashlib
    normal = cloud.request_json
    def existing(url, *args, **kwargs):
        if url == cloud.ROOT:
            return {'updateTime': '2026-12-22T10:00:00Z', 'fields': {
                'generation': {'stringValue': 'gtb2-synthetic-remote'},
                'chunkCount': {'integerValue': '1'},
                'chunkHashes': {'arrayValue': {'values': [{'stringValue': hashlib.sha256(content.encode()).hexdigest()}]}}}}
        if url == cloud.ROOT + '/chunks/gtb2-synthetic-remote-0':
            if reads is not None:
                reads.append(url)
            return {'fields': {'content': {'stringValue': content}}}
        return normal(url, *args, **kwargs)
    monkeypatch.setattr(cloud, 'request_json', existing)


def test_older_machine_does_not_replace_newer_online_copy_until_admin_decides(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    reads = []
    remote_copy(monkeypatch, {'ocorrencias': {'records': 12, 'last_event': '2026-12-22', 'last_import': None}},
                reads=reads)
    sync.sync_once()
    assert not [call for call in calls if call[0].endswith(':commit')]
    assert sync.state['status'] == 'blocked'
    assert sync.state['behind'][0]['label'] == 'Ocorrências'
    assert 'PC-SINTETICO-A' in sync.state['message'] and '22/12/2026' in sync.state['message']
    assert not sync.state.get('signature')
    sync.sync_once()  # nova conferência usa a ficha guardada, sem baixar a cópia outra vez
    assert len(reads) == 1
    sync.start = lambda: None  # sem a rotina em segundo plano: o teste chama o envio diretamente
    sync.publish_anyway()
    sync.sync_once()
    assert len([call for call in calls if call[0].endswith(':commit')]) == 1
    assert sync.state['status'] == 'synced'
    assert sync.state['behind'] == []
    assert 'decisão do administrador' in sync.state['message']


def test_machine_up_to_date_publishes_over_older_copy(tmp_path, monkeypatch):
    sync, calls = configured(tmp_path, monkeypatch)
    remote_copy(monkeypatch, {'ocorrencias': {'records': 8, 'last_event': '2026-12-19', 'last_import': None}})
    sync.sync_once()
    assert len([call for call in calls if call[0].endswith(':commit')]) == 1
    assert sync.state['status'] == 'synced'
    assert sync.state['remote']['coverage'] == SyntheticStore.coverage


def test_comparison_reads_copies_published_before_the_coverage_field():
    old = {'records': {'ocorrencias': [{'event_date': '2026-12-01'}, {'event_date': '2026-12-03'}], 'armas': []}}
    remote = cloud.coverage_from_snapshot(old)
    assert remote == {'ocorrencias': {'records': 2, 'last_event': '2026-12-03', 'last_import': None}}
    local = {'ocorrencias': {'records': 2, 'last_event': '2026-12-02'}}
    assert [item['source'] for item in cloud.behind_sources(local, remote)] == ['ocorrencias']
    assert cloud.behind_sources({'ocorrencias': {'records': 5, 'last_event': '2026-12-03'}}, remote) == []


def test_snapshot_carries_machine_and_coverage_of_each_source(tmp_path, monkeypatch):
    monkeypatch.setenv('COMPUTERNAME', 'PC-SINTETICO-B')
    store = Store(tmp_path / 'test.duckdb')
    store.import_file('ocorrencias', 'synthetic.csv', csv_bytes([
        {'Número da ocorrência': 'SYN-1', 'Data': '05/01/2026', 'Cidade': 'Igaci', 'Natureza': 'Roubo consumado'},
        {'Número da ocorrência': 'SYN-2', 'Data': '07/02/2026', 'Cidade': 'Igaci', 'Natureza': 'Furto'}]))
    snapshot = build_snapshot(store, 'test-version')
    assert snapshot['machine'] == 'PC-SINTETICO-B'
    assert snapshot['coverage']['ocorrencias']['records'] == 2
    assert snapshot['coverage']['ocorrencias']['last_event'] == '2026-02-07'
    assert snapshot['coverage']['ocorrencias']['last_import']
