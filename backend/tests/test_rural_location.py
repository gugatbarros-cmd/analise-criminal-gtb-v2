"""Localidade das ocorrências em zona rural, com registros sintéticos."""

import pytest

from gtb.rural_location import (
    occurrence_number,
    occurrence_places,
    refine_neighborhood,
    rural_place,
    unify_spellings,
)


@pytest.mark.parametrize("row,expected", [
    ({"Bairro": "ZONA RURAL", "Endereço": "SITIO RIACHO FUNDO, S/N"}, "Sítio Riacho Fundo"),
    ({"Bairro": "ZONA RURAL", "Endereço": "POV. LAGOA DO MANGUE 12"}, "Povoado Lagoa do Mangue"),
    ({"Bairro": "ZONA RURAL", "Endereço": "ST BOA ESPERANÇA"}, "Sítio Boa Esperança"),
    ({"Bairro": "ZONA RURAL", "Endereço": "POVOADO PEDRA BRANCASN"}, "Povoado Pedra Branca"),
    ({"Bairro": "ZONA RURAL", "Endereço": "SITIO BAIXA VERDE 2"}, "Sítio Baixa Verde II"),
    ({"Bairro": "ZONA RURAL", "Endereço": "DISTRITO DE SERRA AZUL"}, "Distrito Serra Azul"),
    ({"Bairro": "ZONA RURAL", "Endereço": "CHÃ DO MONTE ALTO"}, "Chã do Monte Alto"),
    ({"Bairro": "ZONA RURAL", "Endereço": "ZONA RURAL", "Complemento": "FAZENDA TRÊS IRMÃOS"},
     "Fazenda Três Irmãos"),
    ({"Bairro": "ZONA RURAL", "Endereço": "ZONA RURAL",
      "Texto do Despachante": "Vítima socorrida no povoado Olho D'Água Seco quando retornava."},
     "Povoado Olho D'água Seco"),
    ({"Bairro": "ZONA RURAL", "Endereço": "RODOVIA AL-999, KM 4"}, "Rodovia AL-999"),
    ({"Bairro": "ZONA RURAL", "Endereço": "RUA PROJETADA 10"}, ""),
    ({"Bairro": "ZONA RURAL", "Endereço": "ZONA RURAL DE CIDADE FICTICIA"}, ""),
])
def test_rural_place_reads_address_then_texts(row, expected):
    assert rural_place(row) == expected


def test_place_in_address_wins_over_road_and_text():
    row = {"Bairro": "ZONA RURAL", "Endereço": "BR-999, POVOADO CAJUEIRO",
           "Relatos": "Fato ocorrido no sítio Outro Lugar."}
    assert rural_place(row) == "Povoado Cajueiro"


def test_only_rural_neighborhoods_change():
    row = {"Bairro": "CENTRO", "Endereço": "SITIO QUALQUER"}
    assert refine_neighborhood("CENTRO", row) == "CENTRO"
    rural = {"Bairro": "Zona Rural", "Endereço": "SITIO QUALQUER"}
    assert refine_neighborhood("Zona Rural", rural) == "Zona Rural – Sítio Qualquer"
    assert refine_neighborhood("ZONA RURAL", {"Bairro": "ZONA RURAL"}) == "ZONA RURAL"


def test_seizure_borrows_place_from_occurrence_with_number_joined_to_date():
    assert occurrence_number("123456706/11/2026 10:00") == "1234567"
    places = occurrence_places([("123456706/11/2026 10:00",
                                 {"Bairro": "ZONA RURAL", "Endereço": "SITIO MARACUJÁ"})])
    drug = {"Bairro": "ZONA RURAL", "Boletim": "1234567", "Obs": "maconha"}
    assert refine_neighborhood("ZONA RURAL", drug, places) == "Zona Rural – Sítio Maracujá"
    other = {"Bairro": "ZONA RURAL", "Boletim": "7654321"}
    assert refine_neighborhood("ZONA RURAL", other, places) == "ZONA RURAL"


def test_spellings_of_same_place_are_unified_by_municipality():
    entries = [
        ("Cidade A", "Zona Rural – Povoado Lagoa do Félix"),
        ("Cidade A", "Zona Rural – Povoado Lagoa do Félix"),
        ("Cidade A", "Zona Rural – Povoado Lagoa do Felix"),
        ("Cidade A", "Zona Rural – Lagoa de Félix"),
        ("Cidade B", "Zona Rural – Lagoa do Felix"),
        ("Cidade A", "CENTRO"),
    ]
    assert unify_spellings(entries) == [
        "Zona Rural – Povoado Lagoa do Félix", "Zona Rural – Povoado Lagoa do Félix",
        "Zona Rural – Povoado Lagoa do Félix", "Zona Rural – Povoado Lagoa do Félix",
        "Zona Rural – Lagoa do Felix", "CENTRO",
    ]
