import json

from fastapi.testclient import TestClient
from test_imports import cad, csv_bytes

from gtb.api import main
from gtb.db.store import Store
from gtb.insights import insights_dataset, narrative_tags, record_hour


def test_insights_keep_hour_tags_and_location_without_personal_data(tmp_path):
    store = Store(tmp_path / 'gtb.duckdb')
    case = cad(**{'Data da ocorrência': '05/01/2026 22:15', 'Nome da vítima': 'PESSOA-SINTETICA-SECRETA',
                  'Relato': 'Dois elementos numa motocicleta efetuaram disparos de arma de fogo na via publica',
                  'Bairro ocorrência': 'Centro Sintético', 'Endereço ocorrência': 'Rua Fictícia, 123'})
    store.import_file('mvi_cad', 'cad.csv', csv_bytes([case]))
    data = insights_dataset(store)
    encoded = json.dumps(data, ensure_ascii=False)
    assert 'PESSOA-SINTETICA-SECRETA' not in encoded and 'efetuaram' not in encoded and '123' not in encoded
    row = next(item for item in data['rows'] if item['source'] == 'mvi_cad')
    assert row['hour'] == 22 and row['neighborhood'] == 'Centro Sintético' and row['street'] == 'Rua Fictícia'
    assert {'Arma de fogo', 'Motocicleta', 'Dois ou mais autores', 'Via pública'} <= set(row['tags'])


def test_hour_is_never_imputed_from_date_only():
    assert record_hour({'Data da ocorrência': '05/01/2026'}) is None
    assert record_hour({'Dt Hora Registro Ocorrência': '01/01/2026 às 12:30:00'}) == 12
    assert narrative_tags('armas', {'Relato': 'moto'}) == []


def test_goals_and_followups_are_local_and_validated(tmp_path, monkeypatch):
    monkeypatch.setattr(main, 'store', Store(tmp_path / 'gtb.duckdb'))
    client = TestClient(main.app)
    headers = {'Authorization': 'Bearer sintetico'}
    saved = client.post('/insights/goals', headers=headers,
                        json={'indicator': 'cvp', 'year': 2026, 'change_percent': -10})
    assert saved.status_code == 200 and saved.json()['items'][0]['change_percent'] == -10
    assert client.post('/insights/goals', headers=headers,
                       json={'indicator': 'inexistente', 'year': 2026, 'change_percent': 5}).status_code == 400
    client.post('/insights/goals', headers=headers, json={'indicator': 'cvp', 'year': 2026, 'change_percent': None})
    assert client.get('/insights/goals', headers=headers).json()['items'] == []
    result = client.post('/seized/followups/ITEM-SYN-1', headers=headers,
                         json={'status': 'oficio_enviado', 'note': 'Ofício fictício 12/2026'})
    assert result.json()['items']['ITEM-SYN-1']['status'] == 'oficio_enviado'
    assert client.post('/seized/followups/ITEM-SYN-1', headers=headers,
                       json={'status': 'desconhecido'}).status_code == 400
    assert 'goals' in client.get('/insights/dataset', headers=headers).json()
