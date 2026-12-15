"""Materiais apreendidos registrados no CAD (drogas e armas) para cruzar com a planilha de depósitos."""

import json
from datetime import date

from gtb.cad.live import occurrence_key
from gtb.indicators.arms import arm_field, arm_quantity, arm_seized
from gtb.indicators.drugs import drug_field, drug_support_row, drug_type


class StoreSeizedMixin:
    def cad_seized_records(self, start_date: str, end_date: str, limit: int = 5000) -> list[dict]:
        first, last = date.fromisoformat(start_date), date.fromisoformat(end_date)
        if first > last:
            raise ValueError("Informe um intervalo válido com a data inicial anterior à final.")
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT source, raw_json, event_date, municipality, occurrence, category
                FROM record_versions WHERE is_current AND source IN ('drogas', 'armas')
                AND event_date BETWEEN ? AND ? ORDER BY event_date DESC, occurrence LIMIT ?""",
                              [first, last, limit]).fetchall()
        items = []
        for source, raw_json, event_date, municipality, occurrence, category in rows:
            row = json.loads(raw_json)
            if source == "drogas":
                if drug_support_row(row):
                    continue
                quantity = " ".join(part for part in (drug_field(row, "quantity"), drug_field(row, "unit")) if part)
                category, description, situation = "Drogas", drug_type(row), "Apreendida"
            else:
                if not arm_seized(row):
                    continue
                quantity = str(arm_quantity(row))
                description = " · ".join(part for part in (arm_field(row, "type") or category,
                                                          arm_field(row, "caliber")) if part)
                category, situation = "Armas", arm_field(row, "situation") or "Apreendida"
            items.append({"source": source, "occurrence": occurrence, "occurrence_key": occurrence_key(occurrence),
                          "date": event_date.isoformat(), "municipality": municipality, "category": category,
                          "description": description or "Não informado", "quantity": quantity,
                          "situation": situation})
        return items

    def esaj_occurrence_processes(self) -> list[tuple]:
        """Ocorrências com número de processo no campo "E-SAJ" (TCOs elaborados pela PM).

        Só sai o necessário para o acompanhamento: ocorrência, data, município, processo,
        tipificação, natureza e unidade. Nomes e demais dados da ocorrência não são lidos.
        """
        paths = ['$."E-SAJ"', '$."Tipificação Geral"', '$."Natureza Geral"', '$."Unidade"']
        with self.lock, self._connect() as db:
            return db.execute("""SELECT occurrence, event_date, municipality,
                json_extract_string(raw_json, ?), json_extract_string(raw_json, ?),
                json_extract_string(raw_json, ?), json_extract_string(raw_json, ?)
                FROM record_versions WHERE is_current AND source = 'ocorrencias'
                AND COALESCE(json_extract_string(raw_json, ?), '') <> ''
                ORDER BY event_date DESC""", [*paths, paths[0]]).fetchall()
