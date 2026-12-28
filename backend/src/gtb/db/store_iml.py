"""Cruzamento MVI CAD × IML (pesquisa integrada do CAD) × NEAC, com resultados locais."""

import json
from datetime import UTC, date, datetime, timedelta

import duckdb

from gtb.cad.iml_check import STATUSES, WINDOW_DAYS, name_score, similar_name, to_int
from gtb.db.store_ai import linked_narratives, occurrence_number
from gtb.indicators.mvi_narrative import (
    NARRATIVE_HEADER,
    cad_attempted_mvi,
    cad_narrative_death_signal,
    narrative_values,
)
from gtb.indicators.rules import key, meaningful, plain, victim_role
from gtb.ingestion.adapters.normalize import pick

# Conclusões do cruzamento das três fontes, da mais à menos urgente para revisão.
VERDICTS = {
    "tentativa_evoluiu": "Tentativa evoluiu para óbito — avaliar inclusão no MVI",
    "mvi_fora_neac": "Óbito confirmado no IML, mas ausente no NEAC",
    "mvi_sem_iml": "MVI CAD sem óbito localizado no IML",
    "mvi_nao_confirmado": "MVI CAD sem confirmação no IML nem no NEAC",
    "ambiguo": "Identidade incerta — conferir mãe, CPF e laudo",
    "confirmado_manual": "Óbito confirmado na conferência manual",
    "confirmado": "Confirmado no CAD, IML e NEAC",
    "confirmado_neac": "Confirmado no NEAC; IML pendente de checagem",
    "tentativa_sem_obito": "Tentativa sem óbito registrado",
    "pendente": "Aguardando checagem no IML",
}
# Conclusões que a confirmação manual resolve; as demais já têm óbito apontado pelo NEAC ou por evolução.
MANUAL_RESOLVES = {"mvi_fora_neac", "mvi_sem_iml", "mvi_nao_confirmado", "ambiguo", "pendente",
                   "tentativa_sem_obito"}
CASE_HIGHLIGHTS = (("Envolvimento", "role"), ("Óbito informado no CAD", "death"), ("Sexo", "sex"),
                   ("Endereço", "address"), ("Bairro", "neighborhood"),
                   ("Tipificação no despacho", "dispatch"), ("Meio informado", "instrument"),
                   ("Solução da ocorrência", "solution"))


class StoreImlMixin:
    @staticmethod
    def _iml_schema(db: duckdb.DuckDBPyConnection) -> None:
        db.execute("""CREATE TABLE IF NOT EXISTS cad_iml_checks (
            natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            checked_at TIMESTAMP NOT NULL, checked_by VARCHAR NOT NULL,
            kind VARCHAR NOT NULL, status VARCHAR NOT NULL, confidence VARCHAR NOT NULL,
            summary VARCHAR NOT NULL, match_json VARCHAR, entries_json VARCHAR NOT NULL,
            iml_count INTEGER, truncated BOOLEAN NOT NULL,
            PRIMARY KEY (natural_key, row_hash))""")

    def iml_candidates(self, start_date: str, end_date: str) -> list[dict]:
        """Vítimas de MVI e de tentativas no MVI CAD do período, uma por ocorrência e nome."""
        first, last = date.fromisoformat(start_date), date.fromisoformat(end_date)
        with self.lock, self._connect() as db:
            self._iml_schema(db)
            rows = db.execute("""SELECT v.natural_key, v.row_hash, v.occurrence, v.victim, v.event_date,
                v.municipality, v.nature, v.category, v.eligible, v.raw_json, r.decision
                FROM record_versions v LEFT JOIN mvi_cad_reviews r
                  ON v.natural_key = r.natural_key AND v.row_hash = r.row_hash
                WHERE v.source = 'mvi_cad' AND v.is_current AND v.event_date BETWEEN ? AND ?
                ORDER BY v.event_date DESC, v.natural_key""", [first, last]).fetchall()
        seen, items = set(), []
        for natural_key, row_hash, occurrence, victim, day, city, nature, category, eligible, raw, decision in rows:
            fields = json.loads(raw)
            if not meaningful(victim) or not victim_role(pick(fields, "role")):
                continue
            # A tentativa confirmada pelo analista entra no MVI, mas segue como evolução nesta checagem.
            attempted = cad_attempted_mvi(nature or "")
            kind = ("tentativa" if attempted and (not eligible or decision == "confirmed")
                    else "mvi" if eligible else None)
            if not kind or (key(occurrence), key(victim)) in seen:
                continue
            seen.add((key(occurrence), key(victim)))
            items.append({"natural_key": natural_key, "row_hash": row_hash, "occurrence": occurrence,
                          "victim": victim, "event_date": str(day), "municipality": city,
                          "nature": nature, "category": category, "kind": kind,
                          "age": to_int(pick(fields, "age"))})
        if items:
            # Grafia do NEAC como alternativa de pesquisa no IML quando o nome difere.
            neac = self._neac_rows(first - timedelta(days=2), last + timedelta(days=WINDOW_DAYS["tentativa"]))
            for item in items:
                match = self.neac_match(item, neac)
                if match and key(match["victim"]) != key(item["victim"]):
                    item["alt_names"] = [match["victim"]]
        return items

    def iml_pending(self, start_date: str, end_date: str, today: date | None = None) -> list[dict]:
        """Vítimas a consultar: nunca checadas, com erro, ou sem óbito ainda dentro da janela.

        Tentativas sem óbito voltam a ser consultadas a cada 3 dias por até 180 dias, porque
        podem evoluir para morte; MVI sem cadáver no IML, diariamente por 30 dias, porque o
        registro do IML pode atrasar. Óbito confirmado e identidade incerta não se repetem.
        """
        today = today or date.today()
        with self.lock, self._connect() as db:
            self._iml_schema(db)
            checks = {(row[0], row[1]): (row[2], row[3]) for row in db.execute(
                "SELECT natural_key, row_hash, status, checked_at FROM cad_iml_checks").fetchall()}
        pending = []
        for candidate in self.iml_candidates(start_date, end_date):
            check = checks.get((candidate["natural_key"], candidate["row_hash"]))
            if check is None or check[0] == "erro":
                pending.append(candidate)
                continue
            status, checked_at = check
            if status not in {"sem_registro_iml", "lesao_registrada"}:
                continue
            event = date.fromisoformat(candidate["event_date"])
            every = 3 if candidate["kind"] == "tentativa" else 1
            if today <= event + timedelta(days=WINDOW_DAYS[candidate["kind"]]) and (today - checked_at.date()).days >= every:
                pending.append(candidate)
        return pending

    def save_iml_check(self, candidate: dict, result: dict, user: str) -> None:
        if result["status"] not in STATUSES:
            raise ValueError("Resultado de checagem IML desconhecido")
        with self.lock, self._connect() as db:
            self._iml_schema(db)
            db.execute("DELETE FROM cad_iml_checks WHERE natural_key = ? AND row_hash = ?",
                       [candidate["natural_key"], candidate["row_hash"]])
            db.execute("INSERT INTO cad_iml_checks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       [candidate["natural_key"], candidate["row_hash"], datetime.now(UTC), user,
                        candidate["kind"], result["status"], result.get("confidence") or "",
                        result["summary"][:1000],
                        json.dumps(result.get("match"), ensure_ascii=False) if result.get("match") else None,
                        json.dumps(result.get("entries", [])[:20], ensure_ascii=False),
                        result.get("iml_count"), bool(result.get("truncated"))])

    def _neac_rows(self, first: date, last: date) -> list[dict]:
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT natural_key, occurrence, victim, event_date, municipality,
                category, raw_json FROM record_versions WHERE source = 'mvi_neac' AND is_current
                AND eligible AND event_date BETWEEN ? AND ?""", [first, last]).fetchall()
        return [{"natural_key": natural_key, "occurrence": occurrence, "victim": victim,
                 "event_date": str(day), "municipality": city, "category": category,
                 "age": to_int(pick(json.loads(raw), "age"))}
                for natural_key, occurrence, victim, day, city, category, raw in rows if victim]

    @staticmethod
    def neac_match(candidate: dict, neac: list[dict]) -> dict | None:
        """NEAC usa a data do óbito: aceita do dia anterior à ocorrência até a janela do tipo."""
        event = date.fromisoformat(candidate["event_date"])
        end = event + timedelta(days=WINDOW_DAYS[candidate["kind"]])
        best = None
        for row in neac:
            day = date.fromisoformat(row["event_date"])
            if not event - timedelta(days=2) <= day <= end:
                continue
            ages = candidate.get("age"), row.get("age")
            if None not in ages and abs(ages[0] - ages[1]) > 1:
                continue
            same_city = key(candidate["municipality"]) == key(row["municipality"])
            fuzzy = False
            if not similar_name(candidate["victim"], row["victim"]):
                # Erro de digitação no CAD ou no NEAC: só no mesmo município, com idade igual
                # quando as duas fontes a informam, e grafia muito próxima ou mesmos dois
                # primeiros nomes com a data a até dois dias.
                words = plain(candidate["victim"]).split()[:2], plain(row["victim"]).split()[:2]
                close = name_score(candidate["victim"], row["victim"]) >= 0.9 or (
                    len(words[0]) == 2 and words[0] == words[1] and None not in ages and abs((day - event).days) <= 2)
                if not same_city or not close:
                    continue
                fuzzy = True
            score = (not fuzzy, key(candidate["victim"]) == key(row["victim"]), same_city, -abs((day - event).days))
            if best is None or score > best[0]:
                best = (score, {**row, "exact_name": score[1], "same_city": same_city, "fuzzy_name": fuzzy,
                                "days_after": (day - event).days})
        return best[1] if best else None

    @staticmethod
    def iml_verdict(kind: str, status: str | None, neac: dict | None) -> str:
        death_iml = status in {"obito_confirmado", "tentativa_com_obito"}
        if status == "erro":
            status = None  # consulta falhou: segue pendente e volta à fila na próxima checagem.
        if kind == "tentativa":
            if death_iml or neac:
                return "tentativa_evoluiu"
            return "ambiguo" if status == "ambiguo" else "pendente" if status is None else "tentativa_sem_obito"
        if status is None:
            return "confirmado_neac" if neac else "pendente"
        if status == "ambiguo":
            return "ambiguo"
        if death_iml:
            return "confirmado" if neac else "mvi_fora_neac"
        return "mvi_sem_iml" if neac else "mvi_nao_confirmado"

    def iml_case_detail(self, natural_key: str) -> dict:
        """Relatos e dados de uma vítima para a conferência manual do óbito. Só no GTB local."""
        with self.lock, self._connect() as db:
            row = db.execute("""SELECT row_hash, occurrence, event_date, reason, raw_json
                FROM record_versions WHERE source = 'mvi_cad' AND natural_key = ? AND is_current""",
                             [natural_key]).fetchone()
            if not row:
                raise ValueError("Caso não encontrado; atualize a lista")
            row_hash, occurrence, day, reason, raw = row
            linked = linked_narratives(db, [occurrence]).get(occurrence_number(occurrence) or "", {})
            others = db.execute("""SELECT victim, raw_json FROM record_versions WHERE source = 'mvi_cad'
                AND is_current AND occurrence = ? AND year(event_date) = ? AND natural_key <> ?
                ORDER BY natural_key LIMIT 30""", [occurrence, day.year, natural_key]).fetchall() if occurrence else []
        fields = json.loads(raw)
        candidate = next((item for item in self.iml_candidates(str(day), str(day))
                          if item["natural_key"] == natural_key), None)
        neac_fields = {}
        if candidate:
            neac = self.neac_match(candidate, self._neac_rows(
                day - timedelta(days=2), day + timedelta(days=WINDOW_DAYS[candidate["kind"]])))
            if neac:
                with self.lock, self._connect() as db:
                    found = db.execute("""SELECT raw_json FROM record_versions WHERE source = 'mvi_neac'
                        AND natural_key = ? AND is_current""", [neac["natural_key"]]).fetchone()
                neac_fields = json.loads(found[0]) if found else {}
        narratives, seen = [], set()
        for source, values in (("MVI CAD", narrative_values(fields)),
                               ("Ocorrências do CAD (mesmo número)", narrative_values(linked)),
                               ("NEAC", narrative_values(neac_fields))):
            for text in values:
                if key(text) in seen:
                    continue
                seen.add(key(text))
                narratives.append({"source": source, "text": text[:20000],
                                   "death_signal": cad_narrative_death_signal({"relato": text})})
        people = []
        for name, other in others:
            other = json.loads(other)
            people.append({"name": name or "", "role": pick(other, "role"), "age": to_int(pick(other, "age")),
                           "death": pick(other, "death")})
        return {"natural_key": natural_key, "row_hash": row_hash, "reason": reason or "",
                "narratives": narratives, "people": people,
                "highlights": [{"label": label, "value": value} for label, name in CASE_HIGHLIGHTS
                               if (value := str(pick(fields, name) or "").strip())],
                "fields": [{"label": column, "value": str(value).strip()[:500]}
                           for column, value in fields.items()
                           if str(value or "").strip() and not NARRATIVE_HEADER.search(plain(column))]}

    def iml_check_results(self, start_date: str, end_date: str) -> dict:
        """Cruza cada vítima do MVI CAD com a última checagem IML e com o NEAC."""
        candidates = self.iml_candidates(start_date, end_date)
        first, last = date.fromisoformat(start_date), date.fromisoformat(end_date)
        neac = self._neac_rows(first - timedelta(days=2), last + timedelta(days=WINDOW_DAYS["tentativa"]))
        with self.lock, self._connect() as db:
            checks = {(row[0], row[1]): row for row in db.execute("""SELECT natural_key, row_hash,
                checked_at, checked_by, status, confidence, summary, match_json, entries_json,
                iml_count, truncated FROM cad_iml_checks""").fetchall()}
            reviews = {(row[0], row[1]): {"decision": row[2], "category": row[3], "reviewer": row[4],
                                          "reviewed_at": str(row[5]), "note": row[6] or "",
                                          "death_date": str(row[7]) if row[7] else None, "origin": "revisao"}
                       for row in db.execute("""SELECT r.natural_key, r.row_hash, r.decision, r.category,
                r.reviewer, r.reviewed_at, e.note, e.death_date FROM mvi_cad_reviews r
                LEFT JOIN mvi_cad_review_evidence e
                  ON r.natural_key = e.natural_key AND r.row_hash = e.row_hash""").fetchall()}
        corroborations = self.mvi_neac_confirmations()
        items, matched_neac = [], set()
        for candidate in candidates:
            check = checks.get((candidate["natural_key"], candidate["row_hash"]))
            neac_row = self.neac_match(candidate, neac)
            if neac_row and candidate["kind"] == "mvi":
                matched_neac.add(neac_row["natural_key"])
            status = check[4] if check else None
            verdict = self.iml_verdict(candidate["kind"], status, neac_row)
            manual = reviews.get((candidate["natural_key"], candidate["row_hash"]))
            corroborated = corroborations.get(candidate["natural_key"])
            if candidate["kind"] == "mvi" and corroborated:
                manual = {**corroborated, "category": candidate["category"], "origin": "corroboracao",
                          "decision": "confirmed" if corroborated["decision"] == "confirmado" else "rejected"}
            if manual and manual["decision"] == "confirmed" and verdict in MANUAL_RESOLVES:
                verdict = "confirmado_manual"
            items.append({**candidate, "verdict": verdict, "verdict_label": VERDICTS[verdict],
                          "review": manual["decision"] if manual else None, "manual": manual,
                          "neac": neac_row,
                          "iml": None if not check else {
                              "checked_at": str(check[2]), "checked_by": check[3], "status": status,
                              "confidence": check[5], "summary": check[6],
                              "match": json.loads(check[7]) if check[7] else None,
                              "entries": json.loads(check[8]), "count": check[9],
                              "truncated": check[10]}})
        for item in items:
            if item["kind"] == "tentativa" and item["neac"]:
                matched_neac.add(item["neac"]["natural_key"])
        neac_only = [row for row in neac if first <= date.fromisoformat(row["event_date"]) <= last
                     and row["natural_key"] not in matched_neac]
        order = list(VERDICTS)
        items.sort(key=lambda item: item["event_date"], reverse=True)
        items.sort(key=lambda item: order.index(item["verdict"]))
        totals = {name: sum(item["verdict"] == name for item in items) for name in VERDICTS}
        return {"items": items, "neac_only": sorted(neac_only, key=lambda row: row["event_date"], reverse=True),
                "totals": totals, "checked": sum(bool(item["iml"]) for item in items),
                "total": len(items), "verdict_labels": VERDICTS}
