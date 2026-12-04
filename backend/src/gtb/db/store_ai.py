"""Classificações da IA local e conferência humana do meio empregado nos relatos."""

import json
from datetime import UTC, datetime

from gtb.indicators.mvi_narrative import infer_narrative_instrument, narrative_values
from gtb.ingestion.adapters.normalize import structured_instrument

AI_SOURCES = ("mvi_cad", "mvi_neac")
INSTRUMENTS = ("Arma de fogo", "Arma branca", "Outros meios", "Não identificado")
# Subconsulta para as leituras de indicadores: a decisão humana vale só para a versão revisada.
REVIEWED_INSTRUMENT_SQL = """(SELECT o.instrument FROM narrative_instrument_overrides o
    WHERE o.source = record_versions.source AND o.natural_key = record_versions.natural_key
      AND o.row_hash = record_versions.row_hash)"""


class StoreAiMixin:
    @staticmethod
    def _ai_schema(db) -> None:
        db.execute("""CREATE TABLE IF NOT EXISTS ai_settings (
            name VARCHAR PRIMARY KEY, value VARCHAR NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_narrative_classifications (
            source VARCHAR NOT NULL, natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            model VARCHAR NOT NULL, prompt_version VARCHAR NOT NULL,
            rule_instrument VARCHAR NOT NULL, ai_instrument VARCHAR NOT NULL,
            confidence DOUBLE NOT NULL, evidence VARCHAR NOT NULL,
            evidence_found BOOLEAN NOT NULL, classified_at TIMESTAMP NOT NULL,
            PRIMARY KEY (source, natural_key, row_hash))""")
        db.execute("""CREATE TABLE IF NOT EXISTS narrative_instrument_overrides (
            source VARCHAR NOT NULL, natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            instrument VARCHAR NOT NULL, reviewer VARCHAR NOT NULL,
            reviewed_at TIMESTAMP NOT NULL, PRIMARY KEY (source, natural_key, row_hash))""")

    def ai_setting(self, name: str) -> str | None:
        with self.lock, self._connect() as db:
            row = db.execute("SELECT value FROM ai_settings WHERE name = ?", [name]).fetchone()
        return row[0] if row else None

    def save_ai_setting(self, name: str, value: str) -> None:
        with self.lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO ai_settings VALUES (?, ?)", [name, value])

    def ai_narrative_candidates(self, model: str, prompt_version: str) -> list[dict]:
        """Relatos MVI elegíveis, sem meio em coluna própria e ainda não lidos por este modelo."""
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT v.source, v.natural_key, v.row_hash, v.raw_json
                FROM record_versions v LEFT JOIN ai_narrative_classifications c
                  ON v.source = c.source AND v.natural_key = c.natural_key
                 AND v.row_hash = c.row_hash AND c.model = ? AND c.prompt_version = ?
                WHERE v.is_current AND v.eligible AND v.source IN ('mvi_cad', 'mvi_neac')
                  AND c.natural_key IS NULL
                ORDER BY v.event_date DESC, v.source, v.natural_key""",
                              [model, prompt_version]).fetchall()
        candidates = []
        for source, natural_key, row_hash, raw in rows:
            fields = json.loads(raw)
            if structured_instrument(fields):
                continue
            text = "\n\n".join(narrative_values(fields)).strip()
            if len(text) < 20:
                continue
            candidates.append({"source": source, "natural_key": natural_key, "row_hash": row_hash,
                               "text": text, "rule_instrument": infer_narrative_instrument(fields)})
        return candidates

    def save_ai_classification(self, candidate: dict, model: str, prompt_version: str,
                               result) -> bool:
        with self.lock, self._connect() as db:
            db.execute("""INSERT OR REPLACE INTO ai_narrative_classifications
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                       [candidate["source"], candidate["natural_key"], candidate["row_hash"],
                        model, prompt_version, candidate["rule_instrument"], result.instrument,
                        result.confidence, result.evidence, result.evidence_found,
                        datetime.now(UTC)])
        return result.instrument == candidate["rule_instrument"]

    def ai_narrative_summary(self) -> dict:
        with self.lock, self._connect() as db:
            row = db.execute("""SELECT count(*),
                count(*) FILTER (WHERE c.ai_instrument = c.rule_instrument),
                count(*) FILTER (WHERE c.ai_instrument <> c.rule_instrument AND o.natural_key IS NULL),
                count(*) FILTER (WHERE c.ai_instrument <> c.rule_instrument AND o.natural_key IS NOT NULL)
                FROM ai_narrative_classifications c
                JOIN record_versions v ON v.source = c.source AND v.natural_key = c.natural_key
                 AND v.row_hash = c.row_hash AND v.is_current AND v.eligible
                LEFT JOIN narrative_instrument_overrides o ON o.source = c.source
                 AND o.natural_key = c.natural_key AND o.row_hash = c.row_hash""").fetchone()
        return {"classified": row[0], "agreements": row[1], "pending": row[2], "reviewed": row[3]}

    def ai_narrative_reviews(self, page: int = 1, size: int = 10, status: str = "pending") -> dict:
        if page < 1 or not 1 <= size <= 50 or status not in {"pending", "reviewed", "all"}:
            raise ValueError("Filtro de conferência inválido")
        filters = {"pending": "AND o.natural_key IS NULL", "reviewed": "AND o.natural_key IS NOT NULL",
                   "all": ""}[status]
        base = f"""FROM ai_narrative_classifications c
            JOIN record_versions v ON v.source = c.source AND v.natural_key = c.natural_key
             AND v.row_hash = c.row_hash AND v.is_current AND v.eligible
            LEFT JOIN narrative_instrument_overrides o ON o.source = c.source
             AND o.natural_key = c.natural_key AND o.row_hash = c.row_hash
            WHERE c.ai_instrument <> c.rule_instrument {filters}"""
        with self.lock, self._connect() as db:
            total = db.execute(f"SELECT count(*) {base}").fetchone()[0]
            rows = db.execute(f"""SELECT c.source, c.natural_key, c.row_hash, v.occurrence,
                v.event_date, v.municipality, v.category, c.rule_instrument, c.ai_instrument,
                c.confidence, c.evidence, c.evidence_found, c.model, o.instrument, o.reviewer,
                o.reviewed_at, v.raw_json {base}
                ORDER BY c.evidence_found DESC, c.confidence DESC, v.event_date DESC, c.natural_key
                LIMIT ? OFFSET ?""", [size, (page - 1) * size]).fetchall()
        items = []
        for (source, natural_key, row_hash, occurrence, day, city, category, rule, ai, confidence,
             evidence, found, model, decided, reviewer, reviewed_at, raw) in rows:
            items.append({"source": source, "natural_key": natural_key, "row_hash": row_hash,
                          "occurrence": occurrence, "event_date": str(day), "municipality": city,
                          "category": category, "rule_instrument": rule, "ai_instrument": ai,
                          "confidence": round(confidence, 2), "evidence": evidence,
                          "evidence_found": found, "model": model, "decision": decided,
                          "reviewer": reviewer,
                          "reviewed_at": str(reviewed_at) if reviewed_at else None,
                          "narratives": [value[:20000] for value in narrative_values(json.loads(raw))]})
        return {"items": items, "total": total, "page": page, "size": size}

    def review_narrative_instrument(self, source: str, natural_key: str, row_hash: str,
                                    instrument: str | None, reviewer: str) -> dict:
        """Grava o meio conferido; ``None`` reabre o caso e volta a valer a regra automática."""
        if source not in AI_SOURCES:
            raise ValueError("Fonte sem conferência de relato")
        if instrument is not None and instrument not in INSTRUMENTS:
            raise ValueError("Meio empregado desconhecido")
        with self.lock, self._connect() as db:
            current = db.execute("""SELECT 1 FROM record_versions WHERE source = ?
                AND natural_key = ? AND row_hash = ? AND is_current""",
                                 [source, natural_key, row_hash]).fetchone()
            if not current:
                raise ValueError("Caso alterado após a leitura; atualize a lista")
            db.execute("""DELETE FROM narrative_instrument_overrides
                WHERE source = ? AND natural_key = ? AND row_hash = ?""",
                       [source, natural_key, row_hash])
            if instrument is not None:
                db.execute("INSERT INTO narrative_instrument_overrides VALUES (?, ?, ?, ?, ?, ?)",
                           [source, natural_key, row_hash, instrument, reviewer, datetime.now(UTC)])
        return {"source": source, "natural_key": natural_key, "instrument": instrument}
