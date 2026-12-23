"""Classificações da IA local e conferência humana do meio empregado nos relatos."""

import json
from datetime import UTC, datetime

from gtb.indicators.dynamics import MOTIVES, record_rule_motive
from gtb.indicators.mvi_narrative import narrative_fields, narrative_values, probable_instrument
from gtb.ingestion.adapters.normalize import structured_instrument
from gtb.rural_location import occurrence_number

# O meio é lido nas MVI e também nas tentativas de homicídio da base de ocorrências.
AI_SOURCES = ("mvi_cad", "mvi_neac", "ocorrencias")
# Número da ocorrência na base geral, que vem colado à data ("1234567" + "06/11/2026").
OCCURRENCE_NUMBER_SQL = r"""coalesce(nullif(regexp_extract(occurrence, '^(\d+?)\d{2}/\d{2}/\d{4}', 1), ''),
    regexp_replace(coalesce(occurrence, ''), '\D', '', 'g'))"""
SIMILAR_SOURCES = ("ocorrencias", "mvi_cad", "mvi_neac")
EMBEDDING_CHARS = 2000


def embedding_text(nature: str | None, narrative: str) -> str:
    """Natureza e começo do relato: é o que descreve o modo de agir."""
    prefix = f"Natureza: {nature.strip()}. " if nature and nature.strip() else ""
    return (prefix + " ".join(narrative.split()))[:EMBEDDING_CHARS]


def similar_item(row) -> dict:
    source, natural_key, occurrence, day, city, nature, category, raw, similarity = row
    narratives = narrative_values(json.loads(raw))
    return {"source": source, "natural_key": natural_key, "occurrence": occurrence,
            "event_date": str(day), "municipality": city, "nature": nature or "",
            "category": category or "",
            "similarity": round(float(similarity), 3) if similarity is not None else None,
            "narratives": [value[:20000] for value in narratives]}
# Motivação vale para mortes violentas e tentativas de homicídio.
MOTIVE_SCOPE_SQL = """(v.source IN ('mvi_cad', 'mvi_neac')
    OR (v.source = 'ocorrencias' AND list_contains(v.indicators, 'Tentativa de homicídio')))"""
INSTRUMENTS = ("Arma de fogo", "Arma branca", "Outros meios", "Não identificado")
# Subconsulta para as leituras de indicadores: a decisão humana vale só para a versão revisada.
REVIEWED_INSTRUMENT_SQL = """(SELECT o.instrument FROM narrative_instrument_overrides o
    WHERE o.source = record_versions.source AND o.natural_key = record_versions.natural_key
      AND o.row_hash = record_versions.row_hash)"""


def linked_narratives(db, occurrences) -> dict[str, dict[str, str]]:
    """Relatos da base de ocorrências pelo número, para o MVI CAD que não traz relato próprio."""
    numbers = sorted({number for number in map(occurrence_number, occurrences) if number})
    if not numbers:
        return {}
    rows = db.execute(f"""SELECT {OCCURRENCE_NUMBER_SQL}, raw_json FROM record_versions
        WHERE source = 'ocorrencias' AND is_current AND list_contains(?, {OCCURRENCE_NUMBER_SQL})""",
                      [numbers]).fetchall()
    found: dict[str, dict[str, str]] = {}
    for number, raw in rows:
        fields = narrative_fields(json.loads(raw))
        if fields:
            found.setdefault(number, fields)
    return found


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
        db.execute("""CREATE TABLE IF NOT EXISTS ai_narrative_embeddings (
            source VARCHAR NOT NULL, natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            model VARCHAR NOT NULL, version VARCHAR NOT NULL, vector FLOAT[] NOT NULL,
            embedded_at TIMESTAMP NOT NULL, PRIMARY KEY (source, natural_key, model))""")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_motive_classifications (
            source VARCHAR NOT NULL, natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            model VARCHAR NOT NULL, prompt_version VARCHAR NOT NULL,
            rule_motive VARCHAR NOT NULL, ai_motive VARCHAR NOT NULL, authors VARCHAR NOT NULL,
            motorcycle BOOLEAN NOT NULL, confidence DOUBLE NOT NULL, evidence VARCHAR NOT NULL,
            evidence_found BOOLEAN NOT NULL, classified_at TIMESTAMP NOT NULL,
            PRIMARY KEY (source, natural_key, row_hash))""")
        db.execute("""CREATE TABLE IF NOT EXISTS motive_overrides (
            source VARCHAR NOT NULL, natural_key VARCHAR NOT NULL, row_hash VARCHAR NOT NULL,
            motive VARCHAR NOT NULL, reviewer VARCHAR NOT NULL,
            reviewed_at TIMESTAMP NOT NULL, PRIMARY KEY (source, natural_key, row_hash))""")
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
        """MVI e tentativas de homicídio elegíveis, sem meio em coluna própria e ainda não lidos."""
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT v.source, v.natural_key, v.row_hash, v.occurrence, v.raw_json
                FROM record_versions v LEFT JOIN ai_narrative_classifications c
                  ON v.source = c.source AND v.natural_key = c.natural_key
                 AND v.row_hash = c.row_hash AND c.model = ? AND c.prompt_version = ?
                WHERE v.is_current AND v.eligible AND {MOTIVE_SCOPE_SQL}
                  AND c.natural_key IS NULL
                ORDER BY v.event_date DESC, v.source, v.natural_key""",
                              [model, prompt_version]).fetchall()
            linked = linked_narratives(db, [row[3] for row in rows if row[0] == "mvi_cad"])
        candidates = []
        for source, natural_key, row_hash, occurrence, raw in rows:
            fields = json.loads(raw)
            if structured_instrument(fields):
                continue
            extra = linked.get(occurrence_number(occurrence)) if source == "mvi_cad" else None
            text = "\n\n".join([*narrative_values(fields), *narrative_values(extra or {})]).strip()
            if len(text) < 20:
                continue
            candidates.append({"source": source, "natural_key": natural_key, "row_hash": row_hash,
                               "text": text, "rule_instrument": probable_instrument(fields, extra)})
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
            linked = linked_narratives(db, [row[3] for row in rows if row[0] == "mvi_cad"])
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
                          "narratives": [value[:20000] for value in [
                              *narrative_values(json.loads(raw)),
                              *(narrative_values(linked.get(occurrence_number(occurrence), {}))
                                if source == "mvi_cad" else [])]]})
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

    def ai_unidentified_cases(self, page: int = 1, size: int = 10, source: str = "all") -> dict:
        """Casos ainda contados como 'Não identificado' para o analista informar o meio à mão.

        Reúne MVI e tentativas sem meio em coluna própria, sem conferência humana e que a
        regra não resolveu, incluindo os que a IA leu e também não identificou e os que
        nunca foram lidos (Ollama ausente). As divergências da IA ficam na outra fila, não
        aqui. A decisão usa o mesmo override de ``review_narrative_instrument``.
        """
        if page < 1 or not 1 <= size <= 50 or source not in {"all", *AI_SOURCES}:
            raise ValueError("Filtro de não identificados inválido")
        scope = "" if source == "all" else "AND v.source = ?"
        params = [source] if source != "all" else []
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT v.source, v.natural_key, v.row_hash, v.occurrence,
                v.event_date, v.municipality, v.category, c.ai_instrument, c.model, v.raw_json
                FROM record_versions v
                LEFT JOIN narrative_instrument_overrides o ON o.source = v.source
                 AND o.natural_key = v.natural_key AND o.row_hash = v.row_hash
                LEFT JOIN ai_narrative_classifications c ON c.source = v.source
                 AND c.natural_key = v.natural_key AND c.row_hash = v.row_hash
                WHERE v.is_current AND v.eligible AND {MOTIVE_SCOPE_SQL}
                  AND o.natural_key IS NULL
                  AND (c.natural_key IS NULL OR c.ai_instrument = 'Não identificado') {scope}
                ORDER BY v.event_date DESC, v.source, v.natural_key""", params).fetchall()
            linked = linked_narratives(db, [row[3] for row in rows if row[0] == "mvi_cad"])
        cases = []
        for (src, natural_key, row_hash, occurrence, day, city, category, ai, model, raw) in rows:
            fields = json.loads(raw)
            if structured_instrument(fields):
                continue
            extra = linked.get(occurrence_number(occurrence)) if src == "mvi_cad" else None
            if probable_instrument(fields, extra) != "Não identificado":
                continue
            cases.append({"source": src, "natural_key": natural_key, "row_hash": row_hash,
                          "occurrence": occurrence, "event_date": str(day), "municipality": city,
                          "category": category, "ai_instrument": ai, "ai_read": ai is not None,
                          "model": model,
                          "narratives": [value[:20000] for value in [
                              *narrative_values(fields),
                              *(narrative_values(extra) if extra else [])]]})
        start = (page - 1) * size
        return {"items": cases[start:start + size], "total": len(cases), "page": page, "size": size}

    # ------------------------------------------------- Motivação provável

    def ai_motive_candidates(self, model: str, prompt_version: str) -> list[dict]:
        """MVI e tentativas de homicídio com relato, ainda não lidos por este modelo."""
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT v.source, v.natural_key, v.row_hash, v.raw_json
                FROM record_versions v LEFT JOIN ai_motive_classifications c
                  ON v.source = c.source AND v.natural_key = c.natural_key
                 AND v.row_hash = c.row_hash AND c.model = ? AND c.prompt_version = ?
                WHERE v.is_current AND v.eligible AND c.natural_key IS NULL AND {MOTIVE_SCOPE_SQL}
                ORDER BY v.event_date DESC, v.source, v.natural_key""",
                              [model, prompt_version]).fetchall()
        candidates = []
        for source, natural_key, row_hash, raw in rows:
            fields = json.loads(raw)
            text = "\n\n".join(narrative_values(fields)).strip()
            if len(text) < 40:
                continue
            candidates.append({"source": source, "natural_key": natural_key, "row_hash": row_hash,
                               "text": text, "rule_motive": record_rule_motive(fields)})
        return candidates

    def save_ai_motive(self, candidate: dict, model: str, prompt_version: str, reading) -> None:
        with self.lock, self._connect() as db:
            db.execute("""INSERT OR REPLACE INTO ai_motive_classifications
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                       [candidate["source"], candidate["natural_key"], candidate["row_hash"],
                        model, prompt_version, candidate["rule_motive"], reading.motive,
                        reading.authors, reading.motorcycle, reading.confidence, reading.evidence,
                        reading.evidence_found, datetime.now(UTC)])

    def motive_lookup(self) -> dict[tuple[str, str, str], tuple]:
        """(fonte, chave, hash) → (motivo IA, confiança, trecho comprovado, decisão humana)."""
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT coalesce(c.source, o.source), coalesce(c.natural_key, o.natural_key),
                coalesce(c.row_hash, o.row_hash), c.ai_motive, c.confidence, c.evidence_found, o.motive
                FROM ai_motive_classifications c FULL OUTER JOIN motive_overrides o
                  ON c.source = o.source AND c.natural_key = o.natural_key AND c.row_hash = o.row_hash""").fetchall()
        return {(source, natural_key, row_hash): (ai, confidence, found, reviewed)
                for source, natural_key, row_hash, ai, confidence, found, reviewed in rows}

    def ai_motive_summary(self) -> dict:
        with self.lock, self._connect() as db:
            row = db.execute("""SELECT count(*),
                count(*) FILTER (WHERE c.ai_motive <> 'Não identificada' AND c.evidence_found),
                count(*) FILTER (WHERE c.ai_motive <> c.rule_motive AND o.natural_key IS NULL),
                count(*) FILTER (WHERE o.natural_key IS NOT NULL)
                FROM ai_motive_classifications c
                JOIN record_versions v ON v.source = c.source AND v.natural_key = c.natural_key
                 AND v.row_hash = c.row_hash AND v.is_current AND v.eligible
                LEFT JOIN motive_overrides o ON o.source = c.source
                 AND o.natural_key = c.natural_key AND o.row_hash = c.row_hash""").fetchone()
            scope = db.execute(f"""SELECT count(*) FROM record_versions v
                WHERE v.is_current AND v.eligible AND {MOTIVE_SCOPE_SQL}""").fetchone()[0]
        return {"classified": row[0], "identified": row[1], "pending": row[2], "reviewed": row[3],
                "scope": scope}

    def ai_motive_reviews(self, page: int = 1, size: int = 10, status: str = "pending") -> dict:
        """Leituras que divergem da regra: o analista confirma a motivação."""
        if page < 1 or not 1 <= size <= 50 or status not in {"pending", "reviewed", "all"}:
            raise ValueError("Filtro de conferência inválido")
        filters = {"pending": "AND o.natural_key IS NULL", "reviewed": "AND o.natural_key IS NOT NULL",
                   "all": ""}[status]
        base = f"""FROM ai_motive_classifications c
            JOIN record_versions v ON v.source = c.source AND v.natural_key = c.natural_key
             AND v.row_hash = c.row_hash AND v.is_current AND v.eligible
            LEFT JOIN motive_overrides o ON o.source = c.source
             AND o.natural_key = c.natural_key AND o.row_hash = c.row_hash
            WHERE c.ai_motive <> c.rule_motive {filters}"""
        with self.lock, self._connect() as db:
            total = db.execute(f"SELECT count(*) {base}").fetchone()[0]
            rows = db.execute(f"""SELECT c.source, c.natural_key, c.row_hash, v.occurrence,
                v.event_date, v.municipality, coalesce(v.category, v.nature), c.rule_motive,
                c.ai_motive, c.authors, c.motorcycle, c.confidence, c.evidence, c.evidence_found,
                c.model, o.motive, o.reviewer, v.raw_json {base}
                ORDER BY c.evidence_found DESC, c.confidence DESC, v.event_date DESC, c.natural_key
                LIMIT ? OFFSET ?""", [size, (page - 1) * size]).fetchall()
        items = [{"source": source, "natural_key": natural_key, "row_hash": row_hash,
                  "occurrence": occurrence, "event_date": str(day), "municipality": city,
                  "category": category, "rule_motive": rule, "ai_motive": ai, "authors": authors,
                  "motorcycle": motorcycle, "confidence": round(confidence, 2), "evidence": evidence,
                  "evidence_found": found, "model": model, "decision": decided, "reviewer": reviewer,
                  "narratives": [value[:20000] for value in narrative_values(json.loads(raw))]}
                 for (source, natural_key, row_hash, occurrence, day, city, category, rule, ai,
                      authors, motorcycle, confidence, evidence, found, model, decided, reviewer,
                      raw) in rows]
        return {"items": items, "total": total, "page": page, "size": size}

    def review_motive(self, source: str, natural_key: str, row_hash: str, motive: str | None,
                      reviewer: str) -> dict:
        """Grava a motivação conferida; ``None`` reabre e volta a valer a leitura automática."""
        if motive is not None and motive not in MOTIVES:
            raise ValueError("Motivação desconhecida")
        with self.lock, self._connect() as db:
            current = db.execute("""SELECT 1 FROM record_versions WHERE source = ?
                AND natural_key = ? AND row_hash = ? AND is_current""",
                                 [source, natural_key, row_hash]).fetchone()
            if not current:
                raise ValueError("Caso alterado após a leitura; atualize a lista")
            db.execute("DELETE FROM motive_overrides WHERE source = ? AND natural_key = ? AND row_hash = ?",
                       [source, natural_key, row_hash])
            if motive is not None:
                db.execute("INSERT INTO motive_overrides VALUES (?, ?, ?, ?, ?, ?)",
                           [source, natural_key, row_hash, motive, reviewer, datetime.now(UTC)])
        return {"source": source, "natural_key": natural_key, "motive": motive}

    # ------------------------------------------------- Casos parecidos (embeddings)

    def ai_embedding_candidates(self, model: str, version: str) -> list[dict]:
        """Relatos elegíveis ainda sem vetor deste modelo para a versão atual do registro."""
        with self.lock, self._connect() as db:
            # Vetores de versões antigas dos registros deixam de valer.
            db.execute("""DELETE FROM ai_narrative_embeddings e WHERE NOT EXISTS (
                SELECT 1 FROM record_versions v WHERE v.source = e.source
                AND v.natural_key = e.natural_key AND v.row_hash = e.row_hash AND v.is_current)""")
            rows = db.execute("""SELECT v.source, v.natural_key, v.row_hash, v.nature, v.raw_json
                FROM record_versions v LEFT JOIN ai_narrative_embeddings e
                  ON v.source = e.source AND v.natural_key = e.natural_key
                 AND v.row_hash = e.row_hash AND e.model = ? AND e.version = ?
                WHERE v.is_current AND v.eligible AND e.natural_key IS NULL
                  AND v.source IN ('ocorrencias', 'mvi_cad', 'mvi_neac')
                ORDER BY v.event_date DESC, v.source, v.natural_key""", [model, version]).fetchall()
        candidates = []
        for source, natural_key, row_hash, nature, raw in rows:
            text = "\n".join(narrative_values(json.loads(raw))).strip()
            if len(text) < 30:
                continue
            candidates.append({"source": source, "natural_key": natural_key, "row_hash": row_hash,
                               "text": embedding_text(nature, text)})
        return candidates

    def save_embeddings(self, items: list[dict], vectors: list[list[float]], model: str,
                        version: str) -> None:
        now = datetime.now(UTC)
        with self.lock, self._connect() as db:
            db.executemany("INSERT OR REPLACE INTO ai_narrative_embeddings VALUES (?, ?, ?, ?, ?, ?, ?)",
                           [[item["source"], item["natural_key"], item["row_hash"], model, version,
                             vector, now] for item, vector in zip(items, vectors, strict=True)])

    def ai_embedding_summary(self, model: str | None) -> dict:
        with self.lock, self._connect() as db:
            indexed = db.execute("""SELECT count(*) FROM ai_narrative_embeddings e
                JOIN record_versions v ON v.source = e.source AND v.natural_key = e.natural_key
                 AND v.row_hash = e.row_hash AND v.is_current AND v.eligible
                WHERE e.model = ?""", [model or ""]).fetchone()[0]
        return {"indexed": indexed}

    def record_embedding(self, source: str, natural_key: str, model: str) -> list[float] | None:
        with self.lock, self._connect() as db:
            row = db.execute("""SELECT e.vector FROM ai_narrative_embeddings e
                JOIN record_versions v ON v.source = e.source AND v.natural_key = e.natural_key
                 AND v.row_hash = e.row_hash AND v.is_current
                WHERE e.source = ? AND e.natural_key = ? AND e.model = ?""",
                             [source, natural_key, model]).fetchone()
        return list(row[0]) if row else None

    def similar_cases(self, vector: list[float], model: str, *, source: str | None = None,
                      city: str | None = None, start: str | None = None, end: str | None = None,
                      exclude: tuple[str, str] | None = None, limit: int = 10) -> list[dict]:
        """Registros cujo relato mais se parece com o vetor, do mais ao menos parecido."""
        if not 1 <= limit <= 50:
            raise ValueError("Quantidade de resultados inválida")
        if source and source not in SIMILAR_SOURCES:
            raise ValueError("Fonte sem busca por semelhança")
        clauses, params = ["e.model = ?"], [vector, model]
        if source:
            clauses.append("v.source = ?")
            params.append(source)
        if city:
            clauses.append("lower(v.municipality) = lower(?)")
            params.append(city)
        if start:
            clauses.append("v.event_date >= ?")
            params.append(start)
        if end:
            clauses.append("v.event_date <= ?")
            params.append(end)
        if exclude:
            clauses.append("NOT (v.source = ? AND v.natural_key = ?)")
            params.extend(exclude)
        with self.lock, self._connect() as db:
            rows = db.execute(f"""SELECT v.source, v.natural_key, v.occurrence, v.event_date,
                v.municipality, v.nature, v.category, v.raw_json,
                list_cosine_similarity(e.vector, ?::FLOAT[]) AS similarity
                FROM ai_narrative_embeddings e JOIN record_versions v
                  ON v.source = e.source AND v.natural_key = e.natural_key
                 AND v.row_hash = e.row_hash AND v.is_current AND v.eligible
                WHERE {' AND '.join(clauses)}
                ORDER BY similarity DESC, v.event_date DESC LIMIT ?""", [*params, limit]).fetchall()
        return [similar_item(row) for row in rows]

    def similar_series(self, model: str, reference_end: str | None = None, days: int = 90,
                       threshold: float = 0.8, gap_days: int = 30, minimum: int = 3) -> list[dict]:
        """CVP com relatos muito parecidos, no mesmo município e em até 30 dias entre si."""
        if not 7 <= days <= 365 or not 0.5 <= threshold <= 0.99 or not 2 <= minimum <= 20:
            raise ValueError("Parâmetros de série inválidos")
        with self.lock, self._connect() as db:
            end = reference_end or str(db.execute("""SELECT max(event_date) FROM record_versions
                WHERE source = 'ocorrencias' AND is_current""").fetchone()[0] or "")
            if not end:
                return []
            pairs = db.execute("""WITH recent AS (
                    SELECT v.natural_key, v.event_date, v.municipality, e.vector
                    FROM ai_narrative_embeddings e JOIN record_versions v
                      ON v.source = e.source AND v.natural_key = e.natural_key
                     AND v.row_hash = e.row_hash AND v.is_current AND v.eligible
                    WHERE e.model = ? AND v.source = 'ocorrencias'
                      AND list_contains(v.indicators, 'CVP')
                      AND v.event_date BETWEEN CAST(? AS DATE) - ? * INTERVAL 1 DAY AND CAST(? AS DATE))
                SELECT a.natural_key, b.natural_key, list_cosine_similarity(a.vector, b.vector)
                FROM recent a JOIN recent b ON a.natural_key < b.natural_key
                 AND lower(a.municipality) = lower(b.municipality)
                 AND abs(datediff('day', a.event_date, b.event_date)) <= ?
                WHERE list_cosine_similarity(a.vector, b.vector) >= ?""",
                               [model, end, days, end, gap_days, threshold]).fetchall()
        parent: dict[str, str] = {}

        def find(item: str) -> str:
            while parent.setdefault(item, item) != item:
                parent[item] = parent[parent[item]]
                item = parent[item]
            return item

        best: dict[str, float] = {}
        for first, second, similarity in pairs:
            parent[find(first)] = find(second)
            best[first] = max(best.get(first, 0), similarity)
            best[second] = max(best.get(second, 0), similarity)
        groups: dict[str, list[str]] = {}
        for item in list(parent):
            groups.setdefault(find(item), []).append(item)
        clusters = [keys for keys in groups.values() if len(keys) >= minimum]
        if not clusters:
            return []
        with self.lock, self._connect() as db:
            wanted = [key for keys in clusters for key in keys]
            rows = db.execute("""SELECT source, natural_key, occurrence, event_date, municipality,
                nature, category, raw_json, NULL FROM record_versions
                WHERE source = 'ocorrencias' AND is_current AND list_contains(?, natural_key)""",
                              [wanted]).fetchall()
        details = {row[1]: similar_item(row) | {"similarity": round(best.get(row[1], 0), 3)}
                   for row in rows}
        series = []
        for keys in clusters:
            cases = sorted((details[key] for key in keys if key in details),
                           key=lambda case: case["event_date"])
            if len(cases) < minimum:
                continue
            series.append({"municipality": cases[0]["municipality"], "cases": cases,
                           "start": cases[0]["event_date"], "end": cases[-1]["event_date"],
                           "natures": sorted({case["nature"] for case in cases if case["nature"]})})
        return sorted(series, key=lambda item: (len(item["cases"]), item["end"]), reverse=True)
