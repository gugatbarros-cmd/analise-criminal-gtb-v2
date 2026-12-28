"""Acompanhamento dos homicídios: cada ocorrência letal frente às vítimas contadas no MVI CAD.

Reúne a base geral de ocorrências, as pessoas do MVI CAD, as linhas retidas na importação e o
NEAC, e mostra por que um homicídio ainda não tem vítima contada. Contém nomes: só no GTB local.
"""

import hashlib
import json
import re
import uuid
from collections import defaultdict
from datetime import UTC, datetime
from datetime import date as calendar_date

from gtb.indicators.mvi_narrative import cad_attempted_mvi, narrative_values
from gtb.indicators.rules import key, meaningful, mvi_class, plain, victim_role
from gtb.ingestion.adapters.normalize import normalize, pick
from gtb.rural_location import occurrence_number

MANUAL_BATCH = "manual"
UNNAMED = "Vítima não identificada"
MVI_CATEGORIES = ("Homicídio doloso", "Feminicídio", "Latrocínio", "Lesão corporal seguida de morte")
# Da situação mais urgente à que só fica em observação; as três primeiras são pendências.
HOMICIDE_STATUSES = {
    "sem_vitima": "Homicídio sem vítima contada no MVI CAD",
    "neac_fora": "Óbito no NEAC sem vítima contada no MVI CAD",
    "conferir": "Vítima contada, mas há dado a conferir",
    "contado": "Contado no MVI CAD",
    "tentativa": "Tentativa sem óbito confirmado",
    "a_esclarecer": "Morte a esclarecer ou achado de cadáver",
    "descartado": "Descartado na conferência",
}
PENDING = ("sem_vitima", "neac_fora", "conferir")
_UNCLEAR = re.compile(r"cadaver|morte a esclarecer")
_ATTEMPT = re.compile(r"tentad|tentativa")


def _attempt(nature: str | None) -> bool:
    text = plain(nature or "")
    return cad_attempted_mvi(text) or bool(_ATTEMPT.search(text) and re.search(r"homicid|feminicid|latrocin", text))


def _number(occurrence: str | None) -> str:
    return occurrence_number(occurrence) or key(occurrence or "")


class StoreHomicideMixin:
    @staticmethod
    def _homicide_schema(db) -> None:
        db.execute("""CREATE TABLE IF NOT EXISTS homicide_dismissals (
            year INTEGER NOT NULL, occurrence VARCHAR NOT NULL, note VARCHAR NOT NULL,
            reviewer VARCHAR NOT NULL, reviewed_at TIMESTAMP NOT NULL, PRIMARY KEY (year, occurrence))""")

    def homicide_followup(self, year: int) -> dict:
        """Concilia as ocorrências letais do ano com as vítimas contadas no MVI CAD e com o NEAC."""
        with self.lock, self._connect() as db:
            people = db.execute("""SELECT v.natural_key, v.row_hash, v.occurrence, v.victim, v.event_date,
                v.municipality, v.nature, v.category, v.eligible, v.reason, v.raw_json, v.batch_id,
                r.decision, r.reviewer, r.reviewed_at, e.note, e.death_date
                FROM record_versions v
                LEFT JOIN mvi_cad_reviews r ON r.natural_key = v.natural_key AND r.row_hash = v.row_hash
                LEFT JOIN mvi_cad_review_evidence e ON e.natural_key = v.natural_key AND e.row_hash = v.row_hash
                WHERE v.source = 'mvi_cad' AND v.is_current AND v.year = ?
                ORDER BY v.natural_key""", [year]).fetchall()
            occurrences = db.execute("""SELECT occurrence, event_date, municipality, nature, raw_json
                FROM record_versions WHERE source = 'ocorrencias' AND is_current AND year = ?""", [year]).fetchall()
            held = db.execute("""SELECT q.reason, q.raw_json FROM quarantine q
                JOIN import_batches b ON b.id = q.batch_id
                WHERE b.source = 'mvi_cad' AND q.reason = 'Vítima sem identidade confiável'""").fetchall()
            dismissed = {row[0]: {"note": row[1], "reviewer": row[2], "reviewed_at": str(row[3])}
                         for row in db.execute("""SELECT occurrence, note, reviewer, reviewed_at
                             FROM homicide_dismissals WHERE year = ?""", [year]).fetchall()}
        confirmations = self.mvi_neac_confirmations()
        by_number = defaultdict(list)
        for row in people:
            by_number[_number(row[2])].append(row)
        general = {_number(row[0]): row for row in occurrences}
        unnamed = defaultdict(set)
        for _reason, raw in held:
            fields = json.loads(raw)
            if victim_role(pick(fields, "role")):
                unnamed[_number(pick(fields, "occurrence"))].add(
                    (pick(fields, "death"), pick(fields, "age"), pick(fields, "sex")))
        neac = self.neac_cad_confirmation(year)
        links, unlinked = defaultdict(list), []
        for item in neac["items"]:
            entry = {"victim": item["neac"]["victim"], "event_date": item["neac"]["event_date"],
                     "municipality": item["neac"]["municipality"], "status": item["status"], "label": item["label"]}
            numbers = ([_number(item["cad"]["occurrence"])] if item["cad"]
                       else [_number(candidate["occurrence"]) for candidate in item["candidates"]])
            numbers = [number for number in dict.fromkeys(numbers) if number in general or number in by_number]
            for number in numbers:
                links[number].append(entry)
            if not numbers:
                unlinked.append(entry)

        items = []
        for number in general.keys() | by_number.keys():
            base, rows = general.get(number), by_number.get(number, [])
            natures = [row[6] for row in rows] + ([base[3]] if base else [])
            homicide = any(mvi_class(nature or "") for nature in natures)
            attempted = any(_attempt(nature) for nature in natures)
            unclear = any(_UNCLEAR.search(plain(nature or "")) for nature in natures)
            counted = [row for row in rows if row[8]]
            if not (homicide or attempted or unclear or counted or links.get(number)):
                continue
            persons = []
            for row in rows:
                fields = json.loads(row[10])
                corroborated = confirmations.get(row[0])
                decision = row[12] or ({"confirmado": "confirmed", "descartado": "rejected"}[corroborated["decision"]]
                                       if corroborated else None)
                source = corroborated if corroborated and not row[12] else None
                persons.append({
                    "natural_key": row[0], "row_hash": row[1], "victim": row[3] or UNNAMED,
                    "role": pick(fields, "role"), "can_confirm": victim_role(pick(fields, "role")),
                    # "Outros" pode ser confirmado, mas não é tratado como vítima à espera de conferência.
                    "is_victim": victim_role(pick(fields, "role")) and not key(pick(fields, "role")).startswith("outr"),
                    "death": pick(fields, "death"), "age": pick(fields, "age"), "nature": row[6] or "",
                    "category": row[7] or "", "counted": bool(row[8]), "reason": row[9] or "",
                    "manual": row[11] == MANUAL_BATCH, "decision": decision,
                    "reviewer": source["reviewer"] if source else row[13],
                    "reviewed_at": source["reviewed_at"] if source else str(row[14]) if row[14] else None,
                    "note": (source["note"] if source else row[15]) or "",
                    "death_date": source["death_date"] if source else str(row[16]) if row[16] else None})
            persons.sort(key=lambda item: (not item["counted"], not item["is_victim"], item["victim"]))
            victims = [item for item in persons if item["is_victim"] and not item["counted"]]
            opened = [item for item in victims if not item["decision"]]
            missing = [entry for entry in links.get(number, []) if entry["status"] != "confirmado"]
            held_here = sorted(unnamed.get(number, ()))
            reasons = []
            if not counted:
                if not rows:
                    reasons.append("O arquivo do MVI CAD não trouxe nenhuma pessoa desta ocorrência.")
                elif not victims:
                    reasons.append("O MVI CAD não trouxe ninguém com envolvimento de vítima.")
                blank = sum(not item["death"] for item in opened)
                if blank:
                    reasons.append(f"Óbito em branco no CAD para {blank} vítima(s).")
                denied = sum(key(item["death"]) in {"n", "nao"} for item in opened)
                if denied:
                    reasons.append(f"O CAD informa que {denied} vítima(s) não morreram.")
                if any(key(item["death"]) in {"s", "sim"} for item in opened):
                    reasons.append("Óbito informado, mas a tipificação do despacho está fora da regra de MVI.")
            if held_here:
                dead = sum(key(death) in {"s", "sim"} for death, _age, _sex in held_here)
                reasons.append(f"{len(held_here)} vítima(s) sem nome retida(s) na importação"
                               f"{f', {dead} com óbito informado' if dead else ''}.")
            if missing:
                reasons.append("O NEAC registra óbito que pode ser deste caso: "
                               + ", ".join(entry["victim"] for entry in missing) + ".")
            blank_others = [item for item in opened if not item["death"] and mvi_class(item["nature"])]
            if counted and blank_others:
                reasons.append(f"Há outra(s) {len(blank_others)} vítima(s) sem informação de óbito.")
            confirmed = any(item["decision"] == "confirmed" for item in persons if item["counted"])
            if counted:
                # O NEAC com outro nome fica resolvido quando o analista reconfirma a vítima contada.
                status = ("conferir" if blank_others or (missing and not confirmed)
                          or (held_here and not confirmed) else "contado")
            elif number in dismissed or (victims and not opened and not held_here):
                status = "descartado"
            elif homicide:
                status = "sem_vitima"
            elif missing:
                status = "neac_fora"
            else:
                status = "tentativa" if attempted else "a_esclarecer"
            day = base[1] if base else rows[0][4]
            texts = [text for row in rows for text in narrative_values(json.loads(row[10]))]
            texts += narrative_values(json.loads(base[4])) if base else []
            unique = {key(text): text[:6000] for text in texts}
            items.append({"occurrence": number, "event_date": str(day),
                          "municipality": base[2] if base else rows[0][5],
                          "nature": base[3] if base else "", "cad_natures": sorted({row[6] for row in rows if row[6]}),
                          "status": status, "label": HOMICIDE_STATUSES[status], "homicide": homicide,
                          "counted": len(counted), "reconfirmed": sum(item["decision"] == "confirmed" for item in persons
                                                                      if item["counted"]),
                          "reasons": reasons, "people": persons, "unnamed": len(held_here),
                          "neac": links.get(number, []), "narratives": list(unique.values())[:6],
                          "dismissal": dismissed.get(number)})
        items.sort(key=lambda item: item["event_date"], reverse=True)
        items.sort(key=lambda item: list(HOMICIDE_STATUSES).index(item["status"]))
        months = {month: {"month": f"{year}-{month:02d}", "homicides": 0, "mvi_cad": 0, "mvi_neac": 0, "pending": 0}
                  for month in range(1, 13)}
        for item in items:
            row = months[int(item["event_date"][5:7])]
            row["homicides"] += item["homicide"]
            row["pending"] += item["status"] in PENDING
        with self.lock, self._connect() as db:
            for source, month, total in db.execute("""SELECT source, month(event_date), count(*) FROM record_versions
                    WHERE is_current AND eligible AND year = ? AND source IN ('mvi_cad', 'mvi_neac')
                    GROUP BY ALL""", [year]).fetchall():
                months[month][source] = total
        used = [row for row in months.values() if any(row[name] for name in ("homicides", "mvi_cad", "mvi_neac", "pending"))]
        return {"year": year, "items": items, "statuses": HOMICIDE_STATUSES, "pending_statuses": list(PENDING),
                "totals": {name: sum(item["status"] == name for item in items) for name in HOMICIDE_STATUSES},
                "pending": sum(item["status"] in PENDING for item in items),
                "homicides": sum(item["homicide"] for item in items),
                "homicides_counted": sum(item["homicide"] and item["counted"] > 0 for item in items),
                "mvi_cad": sum(row["mvi_cad"] for row in used), "mvi_neac": sum(row["mvi_neac"] for row in used),
                "outside_homicide": sum(item["counted"] for item in items if not item["homicide"]),
                "extra_victims": sum(max(0, item["counted"] - 1) for item in items if item["homicide"]),
                "reconfirmed": sum(item["reconfirmed"] for item in items),
                "months": used, "neac_unlinked": unlinked}

    def add_manual_mvi(self, year: int, occurrence: str, victim: str, category: str, note: str,
                       death_date: str | None, reviewer: str) -> dict:
        """Inclui no MVI CAD a vítima que o arquivo do CAD não trouxe ou trouxe sem nome."""
        note, victim = " ".join((note or "").split()), " ".join((victim or "").split())
        if category not in MVI_CATEGORIES:
            raise ValueError("Classificação MVI obrigatória")
        if not 12 <= len(note) <= 1000:
            raise ValueError("Informe a referência que confirma o óbito (de 12 a 1.000 caracteres)")
        if len(victim) > 200:
            raise ValueError("Nome da vítima acima de 200 caracteres")
        try:
            died = calendar_date.fromisoformat(death_date) if death_date else None
        except ValueError as error:
            raise ValueError("Data do óbito inválida") from error
        number = _number(occurrence)
        with self.lock, self._connect() as db:
            known = [row for row in db.execute("""SELECT occurrence, event_date, municipality, source, victim, batch_id,
                raw_json FROM record_versions WHERE source IN ('ocorrencias', 'mvi_cad') AND is_current AND year = ?
                AND occurrence LIKE ? ORDER BY source DESC""", [year, f"{number}%"]).fetchall()
                     if number and _number(row[0]) == number]
            if not known:
                raise ValueError("Ocorrência não encontrada nas bases do CAD deste ano")
            if died and died < known[0][1]:
                raise ValueError("Data do óbito anterior à data da ocorrência")
            named = meaningful(victim)
            for row in known:
                if row[3] == "mvi_cad" and named and key(row[4] or "") == key(victim) and (
                        row[5] == MANUAL_BATCH or victim_role(pick(json.loads(row[6]), "role"))):
                    raise ValueError("Esta pessoa já está na ocorrência; confirme o registro dela na lista")
            fields = {"Número da ocorrência": number, "Data da ocorrência": known[0][1].strftime("%d/%m/%Y"),
                      "Cidade ocorrência": known[0][2], "Nome da vítima": victim if named else UNNAMED,
                      "NIC": f"MANUAL-{uuid.uuid4().hex[:10]}", "Envolvimento": "VITIMA", "Óbito?": "S",
                      "Tipificação no despacho": category}
            record = normalize("mvi_cad", fields)
            raw = json.dumps(fields, ensure_ascii=False, sort_keys=True)
            row_hash, now = hashlib.sha256(raw.encode()).hexdigest(), datetime.now(UTC)
            db.execute("BEGIN TRANSACTION")
            try:
                db.execute("""INSERT INTO record_versions (source, natural_key, version, row_hash, valid_from,
                    is_current, batch_id, raw_json, event_date, year, municipality, occurrence, victim, nature,
                    category, eligible, reason) VALUES ('mvi_cad', ?, 1, ?, ?, true, ?, ?, ?, ?, ?, ?, ?, ?, ?, true, ?)""",
                           [record.natural_key, row_hash, now, MANUAL_BATCH, raw, record.event_date, record.year,
                            record.municipality, record.occurrence, record.victim, record.nature, category,
                            "Vítima incluída por conferência humana"])
                db.execute("INSERT INTO mvi_cad_reviews VALUES (?, ?, 'confirmed', ?, ?, ?)",
                           [record.natural_key, row_hash, category, reviewer, now])
                db.execute("INSERT INTO mvi_cad_review_evidence VALUES (?, ?, ?, ?)",
                           [record.natural_key, row_hash, note, died])
                db.execute("DELETE FROM homicide_dismissals WHERE year = ? AND occurrence = ?", [year, number])
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return {"natural_key": record.natural_key, "eligible": True, "category": category}

    def dismiss_homicide(self, year: int, occurrence: str, note: str, reviewer: str, undo: bool = False) -> dict:
        """Marca a ocorrência sem vítima contada como não sendo MVI (ou reabre)."""
        number, note = _number(occurrence), " ".join((note or "").split())
        if not number:
            raise ValueError("Ocorrência inválida")
        if not undo and not 12 <= len(note) <= 1000:
            raise ValueError("Informe o motivo do descarte (de 12 a 1.000 caracteres)")
        with self.lock, self._connect() as db:
            db.execute("DELETE FROM homicide_dismissals WHERE year = ? AND occurrence = ?", [year, number])
            if not undo:
                db.execute("INSERT INTO homicide_dismissals VALUES (?, ?, ?, ?, ?)",
                           [year, number, note, reviewer, datetime.now(UTC)])
        return {"occurrence": number, "dismissed": not undo}

    @staticmethod
    def _retire_manual_mvi(db) -> int:
        """Evita contar duas vezes: retira a inclusão manual quando o CAD passa a trazer a vítima."""
        manual = db.execute("""SELECT natural_key, occurrence, year, valid_from, victim FROM record_versions
            WHERE source = 'mvi_cad' AND is_current AND batch_id = ? ORDER BY valid_from""", [MANUAL_BATCH]).fetchall()
        retired, used = 0, set()
        for natural_key, occurrence, year, created, victim in manual:
            fresh = [row for row in db.execute("""SELECT natural_key, victim FROM record_versions
                WHERE source = 'mvi_cad' AND year = ? AND occurrence = ? AND batch_id <> ?
                GROUP BY natural_key, victim HAVING bool_or(is_current AND eligible)
                  AND min(valid_from) FILTER (WHERE eligible) > ?""",
                                               [year, occurrence, MANUAL_BATCH, created]).fetchall() if row[0] not in used]
            # Com nome nas duas pontas, só a mesma pessoa substitui; sem nome, vale a primeira vítima nova.
            match = next((row for row in fresh if key(row[1] or "") == key(victim or "")), None)
            if not match and not meaningful(victim):
                match = fresh[0] if fresh else None
            if match:
                used.add(match[0])
                db.execute("""UPDATE record_versions SET is_current = false, valid_to = ?
                    WHERE source = 'mvi_cad' AND natural_key = ?""", [datetime.now(UTC), natural_key])
                retired += 1
        return retired
