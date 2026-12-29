"""Metas do comando e acompanhamento de providências, gravados só no banco local."""

from datetime import UTC, datetime

GOAL_INDICATORS = ("ocorrencias", "mvi-cad", "mvi-neac", "cvp", "tentativas", "tco", "domestica",
                   "mandados", "veiculos", "visitas", "sossego", "armas", "drogas")
FOLLOWUP_STATUSES = ("pendente", "oficio_enviado", "restituido", "destinado", "nao_aplicavel")


class StorePlanningMixin:
    @staticmethod
    def _planning_schema(db) -> None:
        db.execute("""CREATE TABLE IF NOT EXISTS indicator_goals (
            indicator VARCHAR NOT NULL, year INTEGER NOT NULL, city VARCHAR NOT NULL,
            change_percent DOUBLE NOT NULL, updated_by VARCHAR NOT NULL,
            updated_at TIMESTAMP NOT NULL, PRIMARY KEY (indicator, year, city))""")
        db.execute("""CREATE TABLE IF NOT EXISTS seized_followups (
            item_id VARCHAR PRIMARY KEY, status VARCHAR NOT NULL, note VARCHAR NOT NULL,
            updated_by VARCHAR NOT NULL, updated_at TIMESTAMP NOT NULL)""")

    def goals(self) -> list[dict]:
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT indicator, year, city, change_percent, updated_by, updated_at
                FROM indicator_goals ORDER BY year DESC, indicator, city""").fetchall()
        return [{"indicator": indicator, "year": year, "city": city, "change_percent": change,
                 "updated_by": user, "updated_at": str(updated)}
                for indicator, year, city, change, user, updated in rows]

    def save_goal(self, indicator: str, year: int, city: str, change_percent: float | None,
                  user: str) -> None:
        if indicator not in GOAL_INDICATORS:
            raise ValueError("Indicador sem meta disponível")
        if not 2000 <= year <= 2100:
            raise ValueError("Ano da meta inválido")
        city = city.strip()[:80]
        with self.lock, self._connect() as db:
            if change_percent is None:
                db.execute("DELETE FROM indicator_goals WHERE indicator = ? AND year = ? AND city = ?",
                           [indicator, year, city])
                return
            if not -100 <= change_percent <= 1000:
                raise ValueError("A meta deve ficar entre -100% e +1000%")
            db.execute("""INSERT OR REPLACE INTO indicator_goals VALUES (?, ?, ?, ?, ?, ?)""",
                       [indicator, year, city, float(change_percent), user[:80], datetime.now(UTC)])

    def seized_followups(self) -> dict[str, dict]:
        with self.lock, self._connect() as db:
            rows = db.execute("""SELECT item_id, status, note, updated_by, updated_at
                FROM seized_followups""").fetchall()
        return {item: {"status": status, "note": note, "updated_by": user, "updated_at": str(updated)}
                for item, status, note, user, updated in rows}

    def save_seized_followup(self, item_id: str, status: str, note: str, user: str) -> None:
        item_id = item_id.strip()[:80]
        if not item_id:
            raise ValueError("Item sem identificador")
        if status not in FOLLOWUP_STATUSES:
            raise ValueError("Situação de acompanhamento desconhecida")
        with self.lock, self._connect() as db:
            if status == "pendente" and not note.strip():
                db.execute("DELETE FROM seized_followups WHERE item_id = ?", [item_id])
                return
            db.execute("INSERT OR REPLACE INTO seized_followups VALUES (?, ?, ?, ?, ?)",
                       [item_id, status, note.strip()[:300], user[:80], datetime.now(UTC)])
