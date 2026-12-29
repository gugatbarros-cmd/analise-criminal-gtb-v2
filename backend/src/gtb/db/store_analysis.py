"""Resumo e análises calculadas sobre as bases importadas."""

import json
import re
from datetime import UTC, datetime
from datetime import date as calendar_date

from gtb.db.store_ai import REVIEWED_INSTRUMENT_SQL, linked_narratives
from gtb.db.store_records import occurrence_procedures
from gtb.indicators.arms import arm_field, arm_quantity, arm_restricted, arm_seized
from gtb.indicators.drugs import drug_field, drug_procedure, drug_weight_grams, wanted_procedures
from gtb.indicators.mvi_time import mvi_hour, time_band
from gtb.indicators.neac_cad import STATUSES as NEAC_CAD_STATUSES
from gtb.indicators.neac_cad import confirm_neac_in_cad
from gtb.indicators.rules import (
    WARRANT_EXECUTED,
    WARRANT_STATUSES,
    key,
    plain,
    victim_role,
    warrant_outcome,
)
from gtb.indicators.teams import team_complexity, team_field, team_group, team_officers
from gtb.indicators.vehicles import VEHICLE_COUNTED, VEHICLE_STATUSES, vehicle_outcome_json
from gtb.ingestion.adapters.normalize import SOURCES, declared_instrument, pick
from gtb.rural_location import occurrence_number


class StoreAnalysisMixin:
    def summary(self, year: int | None = None, municipality: str | None = None,
                bpm_only: bool = False) -> dict:
        clauses = ["is_current", "eligible"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        if bpm_only:
            cities = ("Palmeira dos Índios", "Belém", "Tanque d'Arca", "Maribondo", "Igaci",
                      "Quebrangulo", "Paulo Jacinto", "Mar Vermelho", "Estrela de Alagoas",
                      "Minador do Negrão", "Cacimbinhas")
            clauses.append("regexp_replace(strip_accents(lower(municipality)), "
                           "'[^a-z0-9]', '', 'g') IN (" + ",".join("?" for _ in cities) + ")")
            params.extend(key(city) for city in cities)
            # Total real: todas as naturezas contam, inclusive a fiscalização de medida protetiva.
            # A escolha de tipos fica na área de Ocorrências (contagem por natureza).
        with self.lock, self._connect() as db:
            latest_imports = dict(db.execute("SELECT source, max(imported_at) FROM import_batches "
                                             "GROUP BY source").fetchall())
            last_import_day = max((str(value)[:10] for value in latest_imports.values() if value),
                                  default=None)
            period_end = (last_import_day if year == calendar_date.today().year and
                          last_import_day and last_import_day.startswith(f"{year}-") else None)
            if period_end:
                clauses.append("event_date <= ?")
                params.append(period_end)
            where = " AND ".join(clauses)
            rows = db.execute(f"""SELECT source, category, indicators, year,
                month(event_date) AS month,
                count(*) AS total FROM record_versions WHERE {where}
                GROUP BY source, category, indicators, year, month
                ORDER BY year, month, source, category""",
                              params).fetchall()
            quarantine_count = db.execute("SELECT count(*) FROM quarantine").fetchone()[0]
            distributions = db.execute(f"""SELECT municipality, nature, year, month(event_date), count(*)
                FROM record_versions WHERE {where} AND source = 'ocorrencias'
                GROUP BY municipality, nature, year, month(event_date)""", params).fetchall()
            independent = db.execute(f"""SELECT source, raw_json FROM record_versions
                WHERE {where} AND source IN ('armas', 'drogas')""", params).fetchall()
            coverage = dict(db.execute("SELECT source, count(*) FROM record_versions "
                                       "WHERE is_current GROUP BY source").fetchall())
            general_raw = db.execute(f"SELECT raw_json FROM record_versions WHERE {where} "
                                     "AND source = 'ocorrencias'", params).fetchall()
        general_arms, general_drugs = 0, 0
        for (raw,) in general_raw:
            text = plain(' '.join(str(value) for column, value in json.loads(raw).items()
                                  if not column.startswith('__siopm')))
            general_arms += bool(re.search(r"arma|armas|revolver|pistola|faca|facao|garrucha|espingarda", text))
            general_drugs += bool(re.search(r"droga|entorpecente|maconha|cocaina|crack|ecstasy|lsd|pasta base", text))
        seized_units, drug_grams, weighted_records = 0, 0.0, 0
        for source, raw in independent:
            record = json.loads(raw)
            if source == "armas":
                if arm_seized(record):
                    seized_units += arm_quantity(record)
            else:
                grams = drug_weight_grams(record)
                if grams is not None:
                    drug_grams += grams
                    weighted_records += 1
        city_counts, nature_counts, month_counts = {}, {}, {}
        for city, nature, row_year, month, total in distributions:
            city_counts[city] = city_counts.get(city, 0) + total
            label = nature or "Não informada"
            nature_counts[label] = nature_counts.get(label, 0) + total
            period = f"{row_year:04d}-{month:02d}"
            month_counts[period] = month_counts.get(period, 0) + total
        def ranking(counts: dict, temporal: bool = False) -> list[dict]:
            ordered = sorted(counts.items(), key=(lambda item: item[0]) if temporal
                             else (lambda item: (-item[1], item[0])))
            return [{"name": name, "total": total} for name, total in ordered]
        by_source = {source: 0 for source in SOURCES}
        monthly: dict[str, dict[str, int]] = {}
        categories: dict[str, dict[str, int]] = {}
        for source, category, _indicators, row_year, month, total in rows:
            by_source[source] += total
            period = f"{row_year:04d}-{month:02d}"
            monthly.setdefault(period, {})[source] = monthly.setdefault(period, {}).get(source, 0) + total
            if category:
                categories.setdefault(source, {})[category] = categories.setdefault(source, {}).get(category, 0) + total
        return {"by_source": by_source, "monthly": monthly, "categories": categories,
                "period_end": period_end,
                "occurrences": by_source["ocorrencias"], "seized_arms": seized_units,
                "general_arm_occurrences": general_arms, "general_drug_occurrences": general_drugs,
                "drug_weight_grams": drug_grams, "weighted_drug_records": weighted_records,
                "source_coverage": {source: coverage.get(source, 0) for source in SOURCES},
                "last_imported_at": {source: str(latest_imports[source]) if source in latest_imports
                                     else None for source in SOURCES},
                "occurrence_charts": {"monthly": ranking(month_counts, True),
                                      "cities": ranking(city_counts), "natures": ranking(nature_counts)},
                "quarantined_rows": quarantine_count,
                "mvi_cad": by_source["mvi_cad"], "mvi_neac": by_source["mvi_neac"],
                "cvp": sum(total for source, _category, indicators, *_rest, total in rows
                           if source == "ocorrencias" and "CVP" in indicators),
                "tentativas": sum(total for source, _category, indicators, *_rest, total in rows
                                  if source == "ocorrencias" and
                                  "Tentativa de homicídio" in indicators),
                "tco": sum(total for source, _category, indicators, *_rest, total in rows
                           if source == "ocorrencias" and "TCO" in indicators),
                "mandados": sum(total for source, _category, indicators, *_rest, total in rows
                                if source == "ocorrencias" and "Mandados" in indicators),
                "visitas": sum(total for source, _category, indicators, *_rest, total in rows
                              if source == "ocorrencias" and "Visitas" in indicators),
                "sossego": sum(total for source, _category, indicators, *_rest, total in rows
                                if source == "ocorrencias" and "Sossego" in indicators),
                "veiculos": sum(total for source, _category, indicators, *_rest, total in rows
                                if source == "ocorrencias" and "Veiculos" in indicators),
                "veiculos_recuperados": sum(total for source, _category, indicators, *_rest, total in rows
                                            if source == "ocorrencias" and "Veiculo:recuperado" in indicators),
                "domestica": sum(total for source, _category, indicators, *_rest, total in rows
                                 if source == "ocorrencias" and "Doméstica" in indicators)}

    def tco_analysis(self, year: int | None = None,
                     municipality: str | None = None) -> dict:
        return self._occurrence_analysis("TCO", year, municipality)

    def crime_analysis(self, kind: str, year: int | None = None,
                       municipality: str | None = None) -> dict:
        if kind not in {"CVP", "Tentativa de homicídio"}:
            raise ValueError("Indicador criminal desconhecido")
        return self._occurrence_analysis(kind, year, municipality)

    def operational_analysis(self, kind: str, year: int | None = None,
                             municipality: str | None = None) -> dict:
        if kind not in {"Mandados", "Visitas", "Sossego", "Veiculos"}:
            raise ValueError("Ação operacional desconhecida")
        result = self._occurrence_analysis(kind, year, municipality)
        if kind == "Mandados":
            result.update(self._warrant_outcomes(year, municipality))
        if kind == "Veiculos":
            result.update(self._vehicle_outcomes(year, municipality))
        return result

    def _vehicle_outcomes(self, year: int | None, municipality: str | None) -> dict:
        """Desfecho dos veículos citados nos relatos; só recuperados e apreendidos entram no total."""
        clauses = ["source = 'ocorrencias'", "is_current", "eligible",
                   "len(list_filter(indicators, x -> starts_with(x, 'Veiculo:'))) > 0"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT year, month(event_date), raw_json FROM record_versions
                WHERE {' AND '.join(clauses)}""", params).fetchall()
        statuses = {status: 0 for status in VEHICLE_STATUSES}
        vehicles = {status: 0 for status in VEHICLE_COUNTED}
        reasons: dict[str, int] = {}
        types: dict[str, int] = {}
        months: dict[str, dict[str, int]] = {}
        for row_year, month, raw in rows:
            outcome = vehicle_outcome_json(raw)
            if not outcome:
                continue
            status, quantity = outcome["status"], outcome["quantity"]
            statuses[status] += 1
            if status not in VEHICLE_COUNTED:
                continue
            vehicles[status] += quantity
            types[outcome["type"]] = types.get(outcome["type"], 0) + quantity
            if status == "apreendido":
                reasons[outcome["kind"]] = reasons.get(outcome["kind"], 0) + quantity
            entry = months.setdefault(f"{row_year:04d}-{month:02d}", {"recuperado": 0, "apreendido": 0})
            entry[status] += quantity

        def ranked(values: dict[str, int]) -> list[dict]:
            return [{"name": name, "total": total}
                    for name, total in sorted(values.items(), key=lambda item: (-item[1], item[0]))]

        return {
            "outcomes": [{"status": status, "label": label, "total": statuses[status]}
                         for status, label in VEHICLE_STATUSES.items()],
            "vehicles": {"recovered": vehicles["recuperado"], "seized": vehicles["apreendido"],
                         "total": sum(vehicles.values())},
            "seizure_reasons": ranked(reasons), "vehicle_types": ranked(types),
            "vehicle_monthly": [{"period": period, "recovered": value["recuperado"], "seized": value["apreendido"]}
                                for period, value in sorted(months.items())],
        }

    def _warrant_outcomes(self, year: int | None, municipality: str | None) -> dict:
        """Desfecho de todos os mandados citados: cumpridos, não cumpridos, pendentes e descartados."""
        clauses = ["source = 'ocorrencias'", "is_current", "eligible",
                   "len(list_filter(indicators, x -> starts_with(x, 'Mandado:'))) > 0"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        with self.lock, self._connect() as db:
            rows = db.execute(f"SELECT raw_json FROM record_versions WHERE {' AND '.join(clauses)}",
                              params).fetchall()
        statuses = {status: 0 for status in WARRANT_STATUSES}
        kinds: dict[str, dict[str, int]] = {}
        for (raw,) in rows:
            outcome = warrant_outcome(json.loads(raw))
            if not outcome:
                continue
            statuses[outcome["status"]] += 1
            item = kinds.setdefault(outcome["kind"], {"executed": 0, "attempts": 0})
            if outcome["status"] in WARRANT_EXECUTED:
                item["executed"] += 1
            if outcome["status"] in WARRANT_EXECUTED | {"nao_localizado", "fuga"}:
                item["attempts"] += 1
        executed = sum(statuses[status] for status in WARRANT_EXECUTED)
        attempts = executed + statuses["nao_localizado"] + statuses["fuga"]
        return {
            "outcomes": [{"status": status, "label": label, "total": statuses[status]}
                         for status, label in WARRANT_STATUSES.items()],
            "kinds": sorted(({"name": name, "total": value["executed"], "attempts": value["attempts"]}
                             for name, value in kinds.items() if value["attempts"]),
                            key=lambda item: (-item["total"], item["name"])),
            "attempts": attempts,
            "success_rate": round(executed / attempts * 100, 1) if attempts else None,
        }

    def domestic_analysis(self, year: int | None = None,
                          municipality: str | None = None) -> dict:
        result = self._occurrence_analysis("Doméstica", year, municipality)
        result["reviews"] = {status: self._occurrence_analysis(
            f"Doméstica:{status}", year, municipality)["total"]
            for status in ("pending", "excluded", "outside")}
        return result

    def _occurrence_analysis(self, indicator: str, year: int | None,
                             municipality: str | None) -> dict:
        clauses = ["source = 'ocorrencias'", "is_current", "eligible",
                   "list_contains(indicators, ?)"]
        params: list[object] = [indicator]
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        where = " AND ".join(clauses)
        with self.lock, self._connect() as db:
            months = db.execute(f"""SELECT year, month(event_date), count(*)
                FROM record_versions WHERE {where}
                GROUP BY year, month(event_date) ORDER BY year, month(event_date)""",
                                params).fetchall()
            cities = db.execute(f"""SELECT municipality, count(*) AS total
                FROM record_versions WHERE {where}
                GROUP BY municipality ORDER BY total DESC, municipality LIMIT 10""",
                                params).fetchall()
            natures = db.execute(f"""SELECT coalesce(nullif(trim(nature), ''), 'Não informada'),
                count(*) AS total FROM record_versions WHERE {where}
                GROUP BY 1 ORDER BY total DESC, 1 LIMIT 10""", params).fetchall()
            instrument_rows = (db.execute(f"""SELECT raw_json, {REVIEWED_INSTRUMENT_SQL}
                FROM record_versions WHERE {where}""", params).fetchall()
                               if indicator == "Tentativa de homicídio" else [])
        result = {"total": sum(total for _year, _month, total in months),
                  "monthly": [{"period": f"{row_year:04d}-{month:02d}", "total": total}
                              for row_year, month, total in months],
                  "municipalities": [{"name": name, "total": total} for name, total in cities],
                  "natures": [{"name": name, "total": total} for name, total in natures]}
        if indicator == "Tentativa de homicídio":
            # Meio provável lido no relato (regras), salvo conferência humana do caso.
            instruments: dict[str, int] = {}
            for raw_json, reviewed in instrument_rows:
                group = declared_instrument(json.loads(raw_json), reviewed)
                instruments[group] = instruments.get(group, 0) + 1
            result["instruments"] = [{"name": name, "total": total} for name, total in
                                     sorted(instruments.items(), key=lambda item: (-item[1], item[0]))]
        return result

    def mvi_analysis(self, source: str, year: int | None = None,
                     municipality: str | None = None) -> dict:
        if source not in {"mvi_cad", "mvi_neac"}:
            raise ValueError("Fonte MVI desconhecida")
        clauses = ["source = ?", "is_current", "eligible"]
        params: list[object] = [source]
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        where = " AND ".join(clauses)
        with self.lock, self._connect() as db:
            years = db.execute(f"""SELECT year, count(*) FROM record_versions
                WHERE {where} GROUP BY year ORDER BY year""", params).fetchall()
            months = db.execute(f"""SELECT year, month(event_date), count(*)
                FROM record_versions WHERE {where}
                GROUP BY year, month(event_date) ORDER BY year, month(event_date)""",
                                params).fetchall()
            weekday_rows = db.execute(f"""SELECT dayofweek(event_date), count(*)
                FROM record_versions WHERE {where}
                GROUP BY dayofweek(event_date)""", params).fetchall()
            cities = db.execute(f"""SELECT municipality, count(*) AS total
                FROM record_versions WHERE {where}
                GROUP BY municipality ORDER BY total DESC, municipality LIMIT 10""",
                                params).fetchall()
            classifications = db.execute(f"""SELECT category, count(*) AS total
                FROM record_versions WHERE {where}
                GROUP BY category ORDER BY total DESC, category""", params).fetchall()
            instrument_rows = db.execute(f"""SELECT raw_json, municipality, category,
                {REVIEWED_INSTRUMENT_SQL}, occurrence FROM record_versions WHERE {where}""",
                                         params).fetchall()
            # O MVI CAD vem da grade de envolvidos, quase sempre sem relato: o meio é procurado
            # também no relato da ocorrência de mesmo número da base geral.
            linked = (linked_narratives(db, [row[4] for row in instrument_rows])
                      if source == "mvi_cad" else {})
        instruments: dict[str, int] = {}
        bands: dict[str, int] = {}
        city_bands: dict[str, dict[str, object]] = {}
        valid_hours = 0
        for raw_json, city, category, reviewed, occurrence in instrument_rows:
            raw = json.loads(raw_json)
            group = declared_instrument(raw, reviewed, linked.get(occurrence_number(occurrence)))
            instruments[group] = instruments.get(group, 0) + 1
            city_profile = city_bands.setdefault(city, {"total": 0, "valid": 0, "bands": {}})
            city_profile["total"] += 1
            hour = mvi_hour(raw)
            if hour is None:
                continue
            valid_hours += 1
            city_profile["valid"] += 1
            band = time_band(hour)
            bands[band] = bands.get(band, 0) + 1
            city_band = city_profile["bands"].setdefault(band, {"total": 0, "categories": {}})
            city_band["total"] += 1
            city_band["categories"][category] = city_band["categories"].get(category, 0) + 1
        city_time = []
        for city, profile in city_bands.items():
            ranked = sorted(profile["bands"].items(),
                            key=lambda item: (-item[1]["total"], item[0]))
            top_band, top = ranked[0] if ranked else (None, None)
            top_category = (min(top["categories"].items(),
                                key=lambda item: (-item[1], item[0]))[0]
                            if top else None)
            city_time.append({"municipality": city, "total": profile["total"],
                              "valid": profile["valid"], "top_band": top_band,
                              "top_band_total": top["total"] if top else 0,
                              "top_category": top_category})
        city_time.sort(key=lambda item: (-item["top_band_total"], item["municipality"]))
        weekday_counts = dict(weekday_rows)
        weekday_names = ("Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
                         "Quinta-feira", "Sexta-feira", "Sábado")
        return {"source": source, "total": sum(total for _year, total in years),
                "yearly": [{"year": row_year, "total": total} for row_year, total in years],
                "monthly": [{"period": f"{row_year:04d}-{month:02d}", "total": total}
                            for row_year, month, total in months],
                "weekdays": [{"name": name, "total": weekday_counts.get(day, 0)}
                             for day, name in enumerate(weekday_names)],
                "municipalities": [{"name": name, "total": total} for name, total in cities],
                "classifications": [{"name": name, "total": total}
                                    for name, total in classifications],
                "instruments": [{"name": name, "total": total} for name, total in
                                sorted(instruments.items(), key=lambda item: (-item[1], item[0]))],
                "time_coverage": {"valid": valid_hours, "total": len(instrument_rows)},
                "time_bands": [{"name": name, "total": total} for name, total in
                               sorted(bands.items(), key=lambda item: (-item[1], item[0]))],
                "city_time_bands": city_time}

    def mvi_comparison(self, year: int | None = None,
                       municipality: str | None = None) -> dict:
        """Aponta correspondências exatas potenciais sem fundir ou somar as fontes."""
        clauses = ["source IN ('mvi_cad', 'mvi_neac')", "is_current", "eligible"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT source, year, occurrence, victim, natural_key,
                event_date, municipality, category FROM record_versions
                WHERE {' AND '.join(clauses)}""", params).fetchall()
        groups: dict[tuple[int, str, str], dict[str, list[dict]]] = {}
        totals = {"mvi_cad": 0, "mvi_neac": 0}
        unmatched_identity = {"mvi_cad": 0, "mvi_neac": 0}
        for source, row_year, occurrence, victim, natural_key, date, city, category in rows:
            totals[source] += 1
            if not key(occurrence) or not key(victim):
                unmatched_identity[source] += 1
                continue
            identity = (row_year, key(occurrence), key(victim))
            groups.setdefault(identity, {"mvi_cad": [], "mvi_neac": []})[source].append({
                "natural_key": natural_key, "occurrence": occurrence,
                "victim": victim, "date": date.isoformat(),
                "municipality": city, "category": category,
            })
        counts = {"candidate_pairs": 0, "cad_only": unmatched_identity["mvi_cad"],
                  "neac_only": unmatched_identity["mvi_neac"], "ambiguous": 0}
        examples = []
        for identity, sources in sorted(groups.items()):
            cad, neac = sources["mvi_cad"], sources["mvi_neac"]
            if len(cad) > 1 or len(neac) > 1:
                counts["ambiguous"] += len(cad) + len(neac)
            elif cad and neac:
                counts["candidate_pairs"] += 1
                if len(examples) < 20:
                    examples.append({"cad": cad[0], "neac": neac[0],
                                     "same_date": cad[0]["date"] == neac[0]["date"],
                                     "same_municipality": key(cad[0]["municipality"]) ==
                                     key(neac[0]["municipality"])})
            elif cad:
                counts["cad_only"] += 1
            elif neac:
                counts["neac_only"] += 1
        return {"cad_total": totals["mvi_cad"], "neac_total": totals["mvi_neac"],
                **counts, "examples": examples}

    @staticmethod
    def _mvi_review_schema(db) -> None:
        # Confirmação humana dos MVI CAD sem par no NEAC. Não altera a contagem de MVI: é corroboração.
        db.execute("""CREATE TABLE IF NOT EXISTS mvi_neac_confirmations (
            cad_natural_key VARCHAR PRIMARY KEY, decision VARCHAR NOT NULL, note VARCHAR NOT NULL,
            reviewer VARCHAR NOT NULL, reviewed_at TIMESTAMP NOT NULL)""")
        db.execute("ALTER TABLE mvi_neac_confirmations ADD COLUMN IF NOT EXISTS death_date DATE")

    def mvi_neac_confirmations(self) -> dict[str, dict]:
        """Decisões do analista sobre os MVI CAD sem par no NEAC, por chave do caso no CAD."""
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT cad_natural_key, decision, note, reviewer, reviewed_at, death_date
                FROM mvi_neac_confirmations""").fetchall()
        return {natural_key: {"decision": decision, "note": note, "reviewer": reviewer,
                              "reviewed_at": str(reviewed_at),
                              "death_date": str(death_date) if death_date else None}
                for natural_key, decision, note, reviewer, reviewed_at, death_date in rows}

    def confirm_mvi_without_neac(self, cad_natural_key: str, decision: str | None, note: str,
                                 reviewer: str, death_date: str | None = None) -> dict:
        """Grava a conferência de um MVI CAD sem par no NEAC; ``None`` reabre o caso (volta a pendente)."""
        if decision is not None and decision not in {"confirmado", "descartado"}:
            raise ValueError("Decisão de confirmação inválida")
        note = " ".join((note or "").split())
        if len(note) > 1000:
            raise ValueError("Referência da confirmação acima de 1.000 caracteres")
        try:
            died = calendar_date.fromisoformat(death_date) if death_date else None
        except ValueError as error:
            raise ValueError("Data do óbito inválida") from error
        with self.lock, self._connect() as db:
            current = db.execute("""SELECT event_date FROM record_versions WHERE source = 'mvi_cad'
                AND natural_key = ? AND is_current AND eligible""", [cad_natural_key]).fetchone()
            if not current:
                raise ValueError("Caso de MVI CAD não encontrado ou fora da regra; atualize a lista")
            if died and died < current[0]:
                raise ValueError("Data do óbito anterior à data da ocorrência")
            db.execute("DELETE FROM mvi_neac_confirmations WHERE cad_natural_key = ?", [cad_natural_key])
            if decision is not None:
                db.execute("""INSERT INTO mvi_neac_confirmations
                    (cad_natural_key, decision, note, reviewer, reviewed_at, death_date)
                    VALUES (?, ?, ?, ?, ?, ?)""",
                           [cad_natural_key, decision, note, reviewer, datetime.now(UTC), died])
        return {"cad_natural_key": cad_natural_key, "decision": decision}

    def neac_cad_confirmation(self, year: int | None = None,
                              municipality: str | None = None) -> dict:
        """Procura no CAD (pessoas e ocorrências) cada vítima de MVI do NEAC. Só no GTB local."""
        city = ("Tanque d'Arca" if municipality and key(municipality) == "tanquedarca" else municipality)
        with self.lock, self._connect() as db:
            start = db.execute("""SELECT min(event_date) FROM record_versions
                WHERE source = 'mvi_cad' AND is_current""").fetchone()[0]
            clauses, params = ["source = 'mvi_neac'", "is_current", "eligible"], []
            if year:
                clauses.append("year = ?")
                params.append(year)
            if city:
                clauses.append("lower(municipality) = lower(?)")
                params.append(city)
            neac_rows = db.execute(f"""SELECT natural_key, victim, event_date, municipality, raw_json
                FROM record_versions WHERE {' AND '.join(clauses)}
                ORDER BY event_date DESC, natural_key""", params).fetchall()
            people = db.execute("""SELECT natural_key, occurrence, victim, event_date, municipality,
                nature, eligible, reason, raw_json FROM record_versions
                WHERE source = 'mvi_cad' AND is_current AND victim IS NOT NULL""").fetchall()
            occurrences = db.execute("""SELECT occurrence, event_date, municipality, nature
                FROM record_versions WHERE source = 'ocorrencias' AND is_current
                AND regexp_matches(lower(strip_accents(coalesce(nature, ''))),
                    'homicid|feminicid|latrocin|cadaver|morte a esclarecer')""").fetchall()
        neac = [{"natural_key": natural_key, "victim": victim, "event_date": day, "municipality": town,
                 "instrument": declared_instrument(json.loads(raw)) or ""}
                for natural_key, victim, day, town, raw in neac_rows if victim and day]
        before = [row for row in neac if start is None or row["event_date"] < start]
        checked = [row for row in neac if start is not None and row["event_date"] >= start]
        cad_people = [{"natural_key": natural_key, "occurrence": occurrence, "victim": victim,
                       "event_date": day, "municipality": town, "nature": nature, "eligible": bool(eligible),
                       "reason": reason or "", "is_victim": victim_role(pick(json.loads(raw), "role"))}
                      for natural_key, occurrence, victim, day, town, nature, eligible, reason, raw in people if day]
        # Na base geral o número vem colado à data ("1234567" + "06/11/2026"): o mesmo formato do MVI CAD.
        cad_occurrences = [{"occurrence": occurrence_number(occurrence), "event_date": day,
                            "municipality": town, "nature": nature}
                           for occurrence, day, town, nature in occurrences if day]
        results = confirm_neac_in_cad(checked, cad_people, cad_occurrences)
        counts = {status: 0 for status in NEAC_CAD_STATUSES}
        for item in results:
            counts[item["status"]] += 1
        # MVI CAD sem vítima correspondente no NEAC (o NEAC pode demorar a lançar os casos recentes).
        matched = {item["cad"]["natural_key"] for item in results if item["cad"]}
        seen, cad_only = set(), []
        for person in cad_people:
            identity = (key(person["occurrence"]), key(person["victim"]))
            if (not person["eligible"] or person["natural_key"] in matched or identity in seen
                    or (year and person["event_date"].year != year)
                    or (city and key(person["municipality"]) != key(city))):
                continue
            seen.add(identity)
            cad_only.append(person)
        cad_only.sort(key=lambda person: person["event_date"], reverse=True)
        possible = {candidate.get("natural_key"): item["neac"]["victim"]
                    for item in results for candidate in item["candidates"] if candidate.get("natural_key")}

        def day(value: calendar_date) -> str:
            return value.isoformat()
        items = [{"status": item["status"], "label": NEAC_CAD_STATUSES[item["status"]],
                  "neac": {**item["neac"], "event_date": day(item["neac"]["event_date"])},
                  "cad": None if not item["cad"] else {
                      field: item["cad"][field] for field in ("occurrence", "victim", "municipality", "nature",
                                                              "reason", "days_before", "same_city", "fuzzy_name")
                  } | {"event_date": day(item["cad"]["event_date"])},
                  "candidates": [{**{field: value for field, value in candidate.items() if field != "natural_key"},
                                  "event_date": day(candidate["event_date"])}
                                 for candidate in item["candidates"]]} for item in results]
        confirmations = self.mvi_neac_confirmations()
        cad_without_neac = [{"natural_key": person["natural_key"], "occurrence": person["occurrence"],
                             "victim": person["victim"], "event_date": day(person["event_date"]),
                             "municipality": person["municipality"], "nature": person["nature"],
                             "possible_neac": possible.get(person["natural_key"], ""),
                             "decision": decided["decision"] if (decided := confirmations.get(person["natural_key"])) else None,
                             "reviewer": decided["reviewer"] if decided else None,
                             "reviewed_at": decided["reviewed_at"] if decided else None}
                            for person in cad_only]
        return {"coverage_start": day(start) if start else None, "neac_total": len(neac),
                "checked": len(checked), "before_coverage": len(before), "counts": counts,
                "statuses": NEAC_CAD_STATUSES, "items": items,
                "cad_without_neac": cad_without_neac,
                "cad_pending": sum(1 for item in cad_without_neac if not item["decision"])}

    def arms_analysis(self, year: int | None = None,
                      municipality: str | None = None, month: int | None = None,
                      start_date: calendar_date | None = None,
                      end_date: calendar_date | None = None,
                      arm_type: str | None = None,
                      situation: str | None = None) -> dict:
        if start_date and end_date and start_date > end_date:
            raise ValueError("Data inicial posterior à data final")
        if month is not None and not 1 <= month <= 12:
            raise ValueError("Mês deve ficar entre 1 e 12")
        clauses = ["source = 'armas'", "is_current", "eligible"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        if month is not None:
            clauses.append("month(event_date) = ?")
            params.append(month)
        if start_date:
            clauses.append("event_date >= ?")
            params.append(start_date)
        if end_date:
            clauses.append("event_date <= ?")
            params.append(end_date)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT raw_json, event_date, municipality, category
                FROM record_versions WHERE {' AND '.join(clauses)}""", params).fetchall()
        total = seized = restricted = record_count = 0
        monthly: dict[str, int] = {}
        groups: dict[str, dict[str, int]] = {name: {} for name in
                                            ("municipalities", "types", "calibers", "situations")}
        for raw_json, event_date, city, category in rows:
            row = json.loads(raw_json)
            if arm_type and key(arm_type) != key(category or "Não informado"):
                continue
            if situation and key(situation) != key(arm_field(row, "situation") or "Não informado"):
                continue
            record_count += 1
            units = arm_quantity(row)
            total += units
            seized_item = arm_seized(row)
            if seized_item:
                seized += units
                month = event_date.strftime("%Y-%m")
                monthly[month] = monthly.get(month, 0) + units
            if arm_restricted(row):
                restricted += units
            values = (city, category or "Não informado", arm_field(row, "caliber") or "Não informado",
                      arm_field(row, "situation") or "Não informado")
            for group, value in zip(groups.values(), values):
                group[value] = group.get(value, 0) + units
        return {"total": total, "seized": seized, "restricted": restricted,
                "records": record_count,
                "available_types": sorted(groups["types"]),
                "available_situations": sorted(groups["situations"]),
                "monthly": [{"period": period, "total": value}
                            for period, value in sorted(monthly.items())],
                **{name: [{"name": value, "total": count} for value, count in
                          sorted(group.items(), key=lambda item: (-item[1], item[0]))[:10]]
                   for name, group in groups.items()}}

    def drugs_analysis(self, year: int | None = None,
                       municipality: str | None = None, month: int | None = None,
                       start_date: calendar_date | None = None,
                       end_date: calendar_date | None = None,
                       drug_type: str | None = None,
                       procedures: list[str] | None = None) -> dict:
        wanted = wanted_procedures(procedures)
        if start_date and end_date and start_date > end_date:
            raise ValueError("Data inicial posterior à data final")
        if month is not None and not 1 <= month <= 12:
            raise ValueError("Mês deve ficar entre 1 e 12")
        clauses = ["source = 'drogas'", "is_current", "eligible"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        if month is not None:
            clauses.append("month(event_date) = ?")
            params.append(month)
        if start_date:
            clauses.append("event_date >= ?")
            params.append(start_date)
        if end_date:
            clauses.append("event_date <= ?")
            params.append(end_date)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT raw_json, event_date, municipality, category
                FROM record_versions WHERE {' AND '.join(clauses)}""", params).fetchall()
            index = occurrence_procedures(db)
        monthly: dict[str, int] = {}
        groups: dict[str, dict[str, int]] = {name: {} for name in
                                            ("types", "municipalities", "locations")}
        weights: dict[str, float] = {}
        total_weight = 0.0
        weighted_records = 0
        record_count = 0
        procedures_seen: dict[str, int] = {}
        available_procedures: set[str] = set()
        for raw_json, event_date, city, category in rows:
            if drug_type and key(drug_type) != key(category or "Não informado"):
                continue
            row = json.loads(raw_json)
            procedure = drug_procedure(row, index)
            available_procedures.add(procedure)
            if wanted and key(procedure) not in wanted:
                continue
            record_count += 1
            procedures_seen[procedure] = procedures_seen.get(procedure, 0) + 1
            month = event_date.strftime("%Y-%m")
            monthly[month] = monthly.get(month, 0) + 1
            location = drug_field(row, "location") or "Não informado"
            for group, value in zip(groups.values(), (category or "Não informado", city, location)):
                group[value] = group.get(value, 0) + 1
            weight = drug_weight_grams(row)
            if weight is not None:
                weighted_records += 1
                total_weight += weight
                label = category or "Não informado"
                weights[label] = weights.get(label, 0) + weight
        return {"total": record_count, "total_weight_grams": round(total_weight, 3),
                "weighted_records": weighted_records,
                "available_types": sorted(groups["types"]),
                "available_procedures": sorted(available_procedures),
                "linked_occurrences": bool(index),
                "procedures": [{"name": name, "total": count} for name, count in
                               sorted(procedures_seen.items(), key=lambda item: (-item[1], item[0]))],
                "monthly": [{"period": period, "total": count}
                            for period, count in sorted(monthly.items())],
                **{name: [{"name": value, "total": count} for value, count in
                          sorted(group.items(), key=lambda item: (-item[1], item[0]))[:10]]
                   for name, group in groups.items()},
                "weights_by_type": [{"name": name, "grams": round(grams, 3)}
                                    for name, grams in sorted(weights.items(),
                                                              key=lambda item: (-item[1], item[0]))]}

    def teams_analysis(self, year: int | None = None,
                       municipality: str | None = None,
                       month: int | None = None,
                       start_date: calendar_date | None = None,
                       end_date: calendar_date | None = None,
                       team_name: str | None = None,
                       officer_registration: str | None = None,
                       nature_filter: str | None = None) -> dict:
        if start_date and end_date and start_date > end_date:
            raise ValueError("Data inicial posterior à data final")
        if month is not None and not 1 <= month <= 12:
            raise ValueError("Mês deve ficar entre 1 e 12")
        clauses = ["source = 'guarnicoes'", "is_current", "eligible"]
        params: list[object] = []
        if year:
            clauses.append("year = ?")
            params.append(year)
        if municipality:
            clauses.append("lower(municipality) = lower(?)")
            params.append("Tanque d'Arca" if key(municipality) == "tanquedarca" else municipality)
        if month is not None:
            clauses.append("month(event_date) = ?")
            params.append(month)
        if start_date:
            clauses.append("event_date >= ?")
            params.append(start_date)
        if end_date:
            clauses.append("event_date <= ?")
            params.append(end_date)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT natural_key, raw_json, occurrence, nature, category
                FROM record_versions WHERE {' AND '.join(clauses)}""", params).fetchall()
        available_teams = sorted({row[4] for row in rows if row[4]})
        available_natures = sorted({row[3] for row in rows if row[3]})
        available_officers = sorted({officer["registration"]
            for row in rows for officer in team_officers(team_field(json.loads(row[1]),
                                                           "officers"))})
        team_scores: dict[str, dict[str, int]] = {}
        officer_scores: dict[str, dict] = {}
        officer_occurrences: set[tuple[str, str]] = set()
        natures: dict[str, int] = {}
        roster = extra = unlisted = points = 0
        for natural_key, raw_json, occurrence, nature, team in rows:
            if team_name and key(team_name) != key(team or "Não informado"):
                continue
            if nature_filter and key(nature_filter) != key(nature or "Não informada"):
                continue
            row = json.loads(raw_json)
            members = team_officers(team_field(row, "officers"))
            if officer_registration and not any(
                    key(member["registration"]) == key(officer_registration)
                    for member in members):
                continue
            score, _level = team_complexity(nature, pick(row, "solution"))
            group = team_group(team)
            if group == "roster":
                roster += 1
                points += score
                item = team_scores.setdefault(team, {"occurrences": 0, "points": 0})
                item["occurrences"] += 1
                item["points"] += score
                label = nature or "Não informada"
                natures[label] = natures.get(label, 0) + 1
            elif group == "extra":
                extra += 1
            else:
                unlisted += 1
            for officer in members:
                registration = officer["registration"]
                occurrence_key = occurrence or natural_key
                if (registration, occurrence_key) in officer_occurrences:
                    continue
                officer_occurrences.add((registration, occurrence_key))
                item = officer_scores.setdefault(registration, {"name": officer["name"],
                    "registration": registration, "occurrences": 0, "points": 0})
                item["occurrences"] += 1
                item["points"] += score
        return {"roster_occurrences": roster, "weighted_points": points,
                "available_teams": available_teams,
                "available_natures": available_natures,
                "available_officers": available_officers,
                "teams": len(team_scores), "officers": len(officer_scores),
                "extra_occurrences": extra, "unlisted_occurrences": unlisted,
                "ranking": [{"name": name, **item} for name, item in
                            sorted(team_scores.items(), key=lambda pair:
                                   (-pair[1]["points"], -pair[1]["occurrences"], pair[0]))],
                "officer_ranking": sorted(officer_scores.values(), key=lambda item:
                                          (-item["points"], -item["occurrences"], item["name"])),
                "natures": [{"name": name, "total": total} for name, total in
                            sorted(natures.items(), key=lambda item: (-item[1], item[0]))[:10]]}
