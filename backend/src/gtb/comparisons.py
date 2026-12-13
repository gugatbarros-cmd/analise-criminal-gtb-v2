"""Fatos diários sem identificadores pessoais para comparações autenticadas."""
import json

from gtb.indicators.arms import arm_quantity, arm_seized
from gtb.indicators.drugs import drug_weight_grams
from gtb.indicators.rules import key
from gtb.indicators.teams import canonical_team, team_complexity, team_field, team_group
from gtb.ingestion.adapters.normalize import pick
from gtb.insights import incident_neighborhood
from gtb.map_location import incident_location
from gtb.rural_location import occurrence_number

LOCATED_SOURCES = {'mvi_cad', 'mvi_neac', 'ocorrencias'}
# Drogas, armas e MVI sem coordenada própria usam o local da ocorrência de mesmo número.
LINKED_SOURCES = {'drogas', 'armas', 'mvi_cad', 'mvi_neac'}
NUMBER_KEYS = {'ocorrencia', 'nocorrencia', 'numerodaocorrencia', 'numeroocorrencia', 'boletim'}


def _numbers(occurrence: str, fields: dict) -> list[str]:
    values = [occurrence] + [value for name, value in fields.items() if key(str(name)) in NUMBER_KEYS]
    return [number for number in (occurrence_number(value) for value in values) if number]


def comparison_dataset(store) -> dict:
    with store.lock, store._connect() as db:
        records = db.execute("""SELECT v.natural_key,v.source,v.event_date,v.municipality,v.nature,v.category,
            v.eligible,v.indicators,v.raw_json,m.latitude,m.longitude
            FROM record_versions v LEFT JOIN map_location_overrides m
              ON v.source = m.source AND v.natural_key = m.natural_key AND v.row_hash = m.row_hash
            WHERE v.is_current ORDER BY v.source,v.event_date,v.natural_key""").fetchall()
        numbers = dict(db.execute("""SELECT natural_key, occurrence FROM record_versions
            WHERE is_current AND source IN ('drogas','armas','mvi_cad','mvi_neac','ocorrencias')""").fetchall())
        timestamps = [db.execute('SELECT max(imported_at) FROM import_batches').fetchone()[0],
                      db.execute('SELECT max(reviewed_at) FROM mvi_cad_reviews').fetchone()[0],
                      db.execute('SELECT max(reviewed_at) FROM map_location_overrides').fetchone()[0]]
        updated = max((value for value in timestamps if value), default=None)
    groups = {}
    parsed = [(natural, source, day, city, nature, category, eligible, indicators,
               json.loads(raw) if source in {'armas', 'drogas', 'guarnicoes', 'mvi_cad', 'mvi_neac', 'ocorrencias'} else {},
               manual_lat, manual_lon)
              for natural, source, day, city, nature, category, eligible, indicators, raw, manual_lat, manual_lon in records]
    # Local de cada ocorrência da base geral, pelo número, para as bases que não trazem coordenada.
    places: dict[str, dict] = {}
    own: dict[str, dict] = {}  # local já lido de cada ocorrência, reaproveitado abaixo
    for natural, source, _day, _city, _nature, _category, _eligible, _indicators, fields, manual_lat, manual_lon in parsed:
        if source != 'ocorrencias':
            continue
        place = incident_location(source, fields)
        own[natural] = place
        if manual_lat is not None and manual_lon is not None:
            place = {**place, 'latitude': manual_lat, 'longitude': manual_lon}
        if place['latitude'] is None and not place['street']:
            continue
        place = {**place, 'neighborhood': incident_neighborhood(source, fields)}
        for number in _numbers(numbers.get(natural, ''), fields):
            places.setdefault(number, place)
    for natural, source, day, city, nature, category, eligible, indicators, fields, manual_lat, manual_lon in parsed:
        group = team_group(canonical_team(team_field(fields, 'team'))) if source == 'guarnicoes' else ''
        location = None
        if source in LOCATED_SOURCES and eligible:
            location = dict(own[natural]) if natural in own else incident_location(source, fields)
        if eligible and source in LINKED_SOURCES and (location is None or location['latitude'] is None):
            linked = next((places[number] for number in _numbers(numbers.get(natural, ''), fields) if number in places), None)
            if linked:
                own = location or {}
                location = {'address': own.get('address') or linked['address'], 'street': own.get('street') or linked['street'],
                            'latitude': linked['latitude'], 'longitude': linked['longitude'], 'linked': True}
        if location:
            if manual_lat is not None and manual_lon is not None:
                location['latitude'], location['longitude'] = manual_lat, manual_lon
                location.pop('linked', None)
            # A cópia autenticada do mapa mostra a rua, sem número de imóvel.
            location['address'] = location['street']
            # Bairro do fato: referência local para aproximar pontos sem coordenada.
            location['neighborhood'] = incident_neighborhood(source, fields) or (
                places.get(next(iter(_numbers(numbers.get(natural, ''), fields)), ''), {}).get('neighborhood', '')
                if location.get('linked') else '')
        identity = (source, day.isoformat(), city, nature or '', category or '', eligible, tuple(sorted(indicators)), group,
                    *(location.values() if location else ()))
        fact = groups.setdefault(identity, {
            'source': source, 'date': day.isoformat(), 'city': city,
            'nature': nature or '', 'category': category or '', 'eligible': eligible,
            'indicators': sorted(indicators), 'teamGroup': group,
            'records': 0, 'units': 0, 'grams': 0, 'weighted': 0, 'points': 0,
        })
        if location:
            fact.update(location)
        fact['records'] += 1
        if source == 'armas' and arm_seized(fields):
            fact['units'] += arm_quantity(fields)
        if source == 'drogas':
            grams = drug_weight_grams(fields)
            if grams is not None:
                fact['grams'] += grams
                fact['weighted'] += 1
        if source == 'guarnicoes':
            fact['points'] += team_complexity(nature or '', pick(fields, 'solution'))[0]
    return {'rows': list(groups.values()), 'updatedAt': str(updated) if updated else None}
