"""Leituras pessoais (vínculos e risco doméstico): só no GTB local, para administradores."""

import json
from datetime import date

from gtb.indicators.links import domestic_risk, prior_contacts, recurring_places
from gtb.indicators.rules import plain


class StoreLinksMixin:
    def _occurrence_rows(self, where: str = "", params: list | None = None) -> list[dict]:
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT occurrence, event_date, municipality, nature, indicators, raw_json
                FROM record_versions WHERE source = 'ocorrencias' AND is_current {where}
                ORDER BY event_date""", params or []).fetchall()
        return [{"occurrence": occurrence or "", "date": day, "city": city or "", "nature": nature or "",
                 "indicators": list(indicators or []), "fields": json.loads(raw)}
                for occurrence, day, city, nature, indicators, raw in rows]

    def _reference_day(self) -> date:
        with self.lock, self._connect() as db:
            day = db.execute("""SELECT max(event_date) FROM record_versions
                WHERE source = 'ocorrencias' AND is_current""").fetchone()[0]
        return day or date.today()

    def domestic_risk_cases(self, municipality: str | None = None) -> dict:
        records = []
        for row in self._occurrence_rows():
            nature = plain(row["nature"])
            protective = "medida protetiva" in nature and "descumprimento" not in nature
            if not protective and "Doméstica" not in row["indicators"]:
                continue
            if municipality and plain(row["city"]) != plain(municipality):
                continue
            records.append({**row, "protective": protective})
        return domestic_risk(records, self._reference_day())

    def link_analysis(self, municipality: str | None = None) -> dict:
        occurrences = self._occurrence_rows()
        reference = self._reference_day()
        with self.lock, self._connect() as db:
            victims = db.execute("""SELECT source, natural_key, victim, event_date, municipality, category
                FROM record_versions WHERE source IN ('mvi_neac', 'mvi_cad') AND is_current AND eligible
                  AND event_date >= ?""", [min((item["date"] for item in occurrences), default=reference)]).fetchall()
        victim_rows = [{"source": source, "natural_key": natural_key, "victim": victim or "", "date": day,
                        "city": city or "", "category": category or ""}
                       for source, natural_key, victim, day, city, category in victims]
        if municipality:
            wanted = plain(municipality)
            victim_rows = [item for item in victim_rows if plain(item["city"]) == wanted]
            occurrences = [item for item in occurrences if plain(item["city"]) == wanted]
        return {"reference": str(reference), "prior_contacts": prior_contacts(victim_rows, occurrences),
                "places": recurring_places(occurrences, reference)[:150],
                "coverage": {"occurrences_from": str(occurrences[0]["date"]) if occurrences else None,
                             "victims": len(victim_rows)}}
