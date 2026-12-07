"""Localidade de ocorrências registradas apenas como "Zona Rural".

O CAD costuma gravar o bairro como ZONA RURAL e deixar o povoado, sítio ou fazenda no
endereço, no complemento ou no relato. Esta leitura procura esse lugar nos próprios campos
do registro, sem serviços externos e sem alterar os dados originais nem as chaves dos registros.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

from gtb.indicators.rules import key as _key


@lru_cache(maxsize=4096)
def key(value: str) -> str:
    """Nome de coluna normalizado; os cabeçalhos se repetem em todas as linhas."""
    return _key(value)

RURAL = re.compile(r'^\s*(?:ZONA|ZN\.?|Z\.)\s*RURAL\b|^\s*RURAL\s*$', re.IGNORECASE)

# Campos de endereço, na ordem de confiança; depois os textos livres.
ADDRESS_FIELDS = ('endereco ocorrencia', 'endereco da ocorrencia', 'endereco do fato', 'local do fato',
                  'endereco', 'logradouro', 'complemento', 'ponto de referencia', 'estabelecimento',
                  'local da apreensao', 'localidade')
TEXT_FIELDS = ('texto do complemento do quimera', 'texto do despachante', 'texto para divulgacao',
               'narrativa do envolvido', 'relatos', 'relato', 'historico', 'observacao', 'obs')

LETTER = r'A-ZÀ-ÖØ-Ý'
KINDS = {
    'POVOADO': 'Povoado', 'POV': 'Povoado', 'SITIO': 'Sítio', 'ST': 'Sítio', 'FAZENDA': 'Fazenda',
    'FAZ': 'Fazenda', 'ASSENTAMENTO': 'Assentamento', 'ASSENT': 'Assentamento',
    'COMUNIDADE': 'Comunidade', 'VILA': 'Vila', 'DISTRITO': 'Distrito', 'ALDEIA': 'Aldeia',
    'AGROVILA': 'Agrovila', 'COLONIA': 'Colônia', 'CHACARA': 'Chácara', 'GRANJA': 'Granja',
}
# "ST" só vale como abreviação de sítio no endereço, onde não se confunde com outras siglas.
KIND_WORD = (r'POVOADO|POV\.?|S[IÍ]TIO|FAZENDA|FAZ\.|ASSENTAMENTO|ASSENT\.?|COMUNIDADE|VILA|DISTRITO'
             r'|ALDEIA|AGROVILA|COL[OÔ]NIA|CH[AÁ]CARA|GRANJA')
NAME_WORD = rf'(?:[{LETTER}][{LETTER}\'’]+|D[AEO]S?|[{LETTER}]|\d{{1,3}})'
# Palavras que encerram o nome do lugar no meio de uma frase.
STOP = {
    'NO', 'NA', 'NOS', 'NAS', 'EM', 'PROXIMO', 'PROXIMA', 'PERTO', 'ONDE', 'QUANDO', 'QUE', 'APOS',
    'ZONA', 'RURAL', 'MUNICIPIO', 'CIDADE', 'S', 'SN', 'N', 'NUMERO', 'CASA', 'KM', 'ENTRE',
    'POR', 'PARA', 'COM', 'SEM', 'AO', 'A', 'O', 'E', 'OU', 'VIZINHO', 'VIZINHA', 'REFERENCIA',
    'ESTRADA', 'RODOVIA', 'RUA', 'AVENIDA', 'AV', 'BR', 'AL', 'JUNTO', 'LADO', 'FRENTE', 'ATRAS',
    'SENTIDO', 'ACESSO', 'ZR', 'APROXIMADAMENTE', 'CERCA', 'DIA', 'HORAS', 'H', 'VITIMA', 'AUTOR',
}
STREET_START = re.compile(r'^(?:RUA|R\.|AV\.?|AVENIDA|TRAVESSA|TV\.?|TRAV\.?|PRA[CÇ]A|PC\.?|CONJ(?:UNTO)?\.?|CJ\.?'
                          r'|LOTEAMENTO|LOT\.?|LARGO|ALAMEDA|BECO|VIELA|QUADRA|QD\.?|RESIDENCIAL|CONDOM[IÍ]NIO'
                          r'|ZONA|Z\.?R\.?|S/?N|SEM\b|N[AÃ]O\b|NAO\b|INFORMADO|IGNORADO|\d)', re.IGNORECASE)
ROAD = re.compile(r'\b(AL|BR)\s*[-–]?\s*(\d{3})\b')
LOWER_WORDS = {'DE', 'DA', 'DO', 'DAS', 'DOS', 'E'}
ROMAN = {'1': 'I', '2': 'II', '3': 'III', '4': 'IV', '5': 'V'}


def is_rural(neighborhood: object) -> bool:
    return bool(RURAL.search(str(neighborhood or '')))


def _plain(text: str) -> str:
    return unicodedata.normalize('NFD', text).encode('ascii', 'ignore').decode().upper()


def _title(words: list[str]) -> str:
    def one(index: int, word: str) -> str:
        plain = _plain(word)
        if re.fullmatch(r'[IVX]{2,4}', plain):
            return plain
        if index and index == len(words) - 1 and plain in ROMAN:
            return ROMAN[plain]
        return word.lower() if plain in LOWER_WORDS and index else word.capitalize()
    return ' '.join(one(index, word) for index, word in enumerate(words))


def _clean_name(raw: str) -> str:
    words = []
    for word in re.findall(NAME_WORD, raw.upper()):
        plain = _plain(word).strip('\'’')
        if len(plain) > 5 and plain.endswith('SN'):
            # "Lagoa do FélixSN": o "sem número" grudado no nome.
            word, plain = word[:-2], plain[:-2]
        if plain.isdigit() and plain not in ROMAN:
            break  # número da casa ou do quilômetro, não parte do nome
        if plain in STOP or (len(plain) == 1 and not words):
            break
        words.append(word)
        if len(words) == 6:
            break
    while words and _plain(words[-1]) in LOWER_WORDS | {'A', 'O'}:
        words.pop()
    while words and _plain(words[0]) in LOWER_WORDS:
        words.pop(0)
    if not words or sum(len(_plain(word)) for word in words) < 3 or all(word.isdigit() for word in words):
        return ''
    return _title(words)


def _kind_pattern(kind_word: str) -> re.Pattern:
    return re.compile(rf'(?<![{LETTER}])({kind_word})(?![{LETTER}])\s*(?:[-:,]\s*)?'
                      rf'((?:{NAME_WORD})(?:\s+(?:{NAME_WORD}))*)', re.IGNORECASE)


KIND_IN_ADDRESS = _kind_pattern(KIND_WORD + r'|ST\.?')
KIND_IN_TEXT = _kind_pattern(KIND_WORD)


def _kind_place(text: str, allow_st: bool) -> str:
    pattern = KIND_IN_ADDRESS if allow_st else KIND_IN_TEXT
    for match in pattern.finditer(text):
        kind = KINDS.get(_plain(match.group(1)).rstrip('.'))
        name = _clean_name(match.group(2))
        if kind and name:
            # "Povoado Povoado X" e grafias quebradas como "POV OADO" não viram nome.
            if _plain(name.split()[0]) in {'POVOADO', 'OADO', 'SITIO', 'FAZENDA'}:
                continue
            return f'{kind} {name}'
    return ''


def _bare_address(text: str) -> str:
    """Endereço que já é o nome do lugar, como "Chã de Belém" ou "Serra do Bernardino"."""
    first = re.split(r'[,;/(]| - | – ', text, maxsplit=1)[0].strip()
    if not first or STREET_START.search(first) or ROAD.search(_plain(first)):
        return ''
    if re.search(r'\d', first):
        return ''
    name = _clean_name(first)
    return name if name and len(name.split()) <= 6 else ''


def _road(text: str) -> str:
    match = ROAD.search(_plain(text))
    return f'Rodovia {match.group(1)}-{match.group(2)}' if match else ''


def rural_place(row: dict) -> str:
    """Lugar mais específico encontrado no registro; vazio quando não há indicação."""
    columns = {key(str(name)): str(value or '').strip() for name, value in row.items()
               if str(name).strip() and value is not None}
    addresses = [columns[key(name)] for name in ADDRESS_FIELDS if columns.get(key(name))]
    texts = [columns[key(name)] for name in TEXT_FIELDS if columns.get(key(name))]
    for value in addresses:
        found = _kind_place(value, allow_st=True)
        if found:
            return found
    for value in addresses[:2]:
        found = _bare_address(value)
        if found:
            return found
    for value in texts:
        found = _kind_place(value, allow_st=False)
        if found:
            return found
    for value in addresses + texts:
        found = _road(value)
        if found:
            return found
    return ''


def refine_neighborhood(neighborhood: str, row: dict, places: dict[str, str] | None = None,
                        occurrence: object = '') -> str:
    """Acrescenta a localidade ao bairro "Zona Rural"; outros bairros ficam como estão."""
    if not is_rural(neighborhood):
        return neighborhood
    place = rural_place(row) or (linked_place(places, row, occurrence) if places else '')
    return f'Zona Rural – {place}' if place else neighborhood


def occurrence_number(value: object) -> str:
    """Número da ocorrência; na base geral ele vem colado à data ("1234567" + "06/11/2026")."""
    text = str(value or '').strip()
    joined = re.match(r'^(\d+?)\d{2}/\d{2}/\d{4}', text)
    return joined.group(1) if joined else re.sub(r'\D', '', text)


def occurrence_places(records) -> dict[str, str]:
    """Localidade rural de cada ocorrência, para drogas, armas e MVI do mesmo número."""
    places: dict[str, str] = {}
    for occurrence, row in records:
        number = occurrence_number(occurrence)
        if not number or number in places:
            continue
        bairro = row.get('Bairro')
        if bairro is None:
            bairro = next((str(value) for name, value in row.items() if key(str(name)) == 'bairro'), '')
        if is_rural(bairro):
            place = rural_place(row)
            if place:
                places[number] = place
    return places


def linked_place(places: dict[str, str], row: dict, occurrence: object = '') -> str:
    candidates = [occurrence] + [value for name, value in row.items()
                                 if key(str(name)) in {'ocorrencia', 'nocorrencia', 'numerodaocorrencia',
                                                       'boletim', 'numeroocorrencia'}]
    for value in candidates:
        number = occurrence_number(value)
        if number and number in places:
            return places[number]
    return ''


def _place_key(place: str) -> str:
    words = _plain(place).split()
    if words and (words[0] in {_plain(kind) for kind in KINDS.values()}):
        words = words[1:]
    return ' '.join(word for word in words if word not in LOWER_WORDS)


def unify_spellings(entries: list[tuple[str, str]]) -> list[str]:
    """Une grafias do mesmo lugar no município (acentos, com ou sem "Povoado").

    Recebe pares (município, bairro já refinado) e devolve os bairros na mesma ordem,
    usando a forma mais frequente; entre formas igualmente frequentes, a que informa o tipo.
    """
    prefix = 'Zona Rural – '
    counts: dict[tuple[str, str], dict[str, int]] = {}
    for city, neighborhood in entries:
        if neighborhood.startswith(prefix):
            place = neighborhood[len(prefix):]
            forms = counts.setdefault((key(city), _place_key(place)), {})
            forms[place] = forms.get(place, 0) + 1
    best = {group: max(forms, key=lambda form: (
        forms[form], _place_key(form) != _plain(form), sum(ord(char) > 127 for char in form)))
        for group, forms in counts.items()}
    result = []
    for city, neighborhood in entries:
        if neighborhood.startswith(prefix):
            place = neighborhood[len(prefix):]
            neighborhood = prefix + best[(key(city), _place_key(place))]
        result.append(neighborhood)
    return result
