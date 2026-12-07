"""Checagem de óbitos de MVI e tentativas na Pesquisa de Pessoas Integrado do CAD (aba IML).

A consulta usa a sessão CAD já autenticada pelo usuário. Para cada vítima, pesquisa o nome
completo, abre a aba PERICIA OFICIAL (IML), lê a lista de entradas e o detalhe das entradas
com o mesmo nome e data compatível. A conclusão é sempre uma pista para revisão humana:
nada altera a classificação do MVI automaticamente.
"""

from __future__ import annotations

import re
import time
from datetime import date, timedelta
from difflib import SequenceMatcher

from playwright.sync_api import Error as PlaywrightError

from gtb.indicators.rules import key, plain

SEARCH_PATH = "/app/cad/cad_cntr_busca_pessoas_envolvidas/"
CTRL_FRAME = "cad_ctrl_busca_pessoas_envolvidas"
TABS_FRAME = "cad_aba_busca_pessoas_envolvidas"
IML_FRAME = "cad_grid_tb_ope_iml_entrada_env"
IML_TAB_FUNCTION = "nm_gp_aba6"

# Classe CSS da coluna no CAD -> campo da checagem.
IML_FIELDS = {
    "imlenv_cod_obito": "cod_obito", "mort_dsc_tipomorte": "tipo_morte",
    "imlenv_cod_tipentrada": "tipo_entrada", "imlenv_num_aviocor": "bo_pm",
    "imlenv_num_bosispol": "bo_pc", "vit_nom_vitima": "nome", "vit_nom_apelido": "apelido",
    "vit_num_rg": "rg", "vit_num_cpf": "cpf", "vit_nom_mae": "mae", "vit_nom_pai": "pai",
    "imlenv_dat_entrada": "data_entrada", "imlenv_hor_entrada": "hora_entrada",
    "imlenv_ano_idade": "idade", "imlenv_dat_obito": "data_obito",
    "imlenv_hor_obito": "hora_obito", "imlenv_obs_meitransporte": "obs_transporte",
}
DATE_FIELDS = ("data_entrada", "data_obito")
# Janela entre a ocorrência e o óbito: tentativas podem evoluir para morte semanas depois.
WINDOW_DAYS = {"mvi": 30, "tentativa": 180}
STATUSES = ("obito_confirmado", "tentativa_com_obito", "lesao_registrada", "sem_registro_iml",
            "ambiguo", "erro")
PAGE_LIMIT = 20  # 50 linhas por página: até 1.000 entradas por nome.

READ_GRID = r"""() => {
  const text = value => String(value || '').replace(/\s+/g, ' ').trim();
  const normalized = text(document.body?.innerText).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const detail = !!document.querySelector('[class*="_det_label"]');
  const rows = [...document.querySelectorAll('tr')].filter(row => /scGridField(Odd|Even)/.test(row.className)
    && row.querySelector('[class*="_grid_line"]'));
  const items = rows.map((row, index) => {
    const item = {row: index};
    for (const cell of row.querySelectorAll('[class*="_grid_line"]')) {
      const match = cell.className.match(/css_(\w+?)_grid_line/);
      if (match) item[match[1]] = text(cell.textContent);
    }
    item.detail = !!row.querySelector('[onclick*="detalhe"]');
    return item;
  });
  return {ready: document.readyState === 'complete' && !/PROCESSANDO/.test(normalized.slice(0, 4000)) || items.length > 0,
    detail, empty: /REGISTROS NAO ENCONTRADOS/.test(normalized), items, marked: !!window.__gtbIml};
}"""

READ_DETAIL = r"""() => {
  const text = value => String(value || '').replace(/\s+/g, ' ').trim();
  const out = {};
  for (const label of document.querySelectorAll('[class*="_det_label"]')) {
    const match = label.className.match(/css_(\w+?)_det_label/);
    if (!match) continue;
    const cell = label.closest('td') || label;
    const value = document.querySelector(`.css_${match[1]}_det_line`) || cell.nextElementSibling;
    out[match[1]] = text(value?.textContent);
  }
  return out;
}"""

FILL_SEARCH = r"""(name) => {
  const field = document.querySelector('#id_sc_field_attr_nome');
  if (!field) return {ok: false, reason: 'O campo Nome Completo não apareceu na pesquisa integrada.'};
  for (const id of ['nome', 'apelido', 'nome_mae', 'nome_pai', 'rg', 'cpf']) {
    const input = document.querySelector('#id_sc_field_attr_' + id);
    if (input) { input.value = ''; input.dispatchEvent(new Event('change', {bubbles: true})); }
  }
  const and = [...document.querySelectorAll('input[name="attr_condicao"]')].find(item => item.value === 'AND');
  if (and) and.checked = true;
  field.value = name;
  field.dispatchEvent(new Event('input', {bubbles: true}));
  field.dispatchEvent(new Event('change', {bubbles: true}));
  window.__gtbIml = true;
  const button = document.querySelector('#sub_form_b');
  if (!button) return {ok: false, reason: 'O botão Pesquisar não apareceu na pesquisa integrada.'};
  setTimeout(() => button.click(), 0);
  return {ok: true};
}"""


def iso_date(value: str | None) -> str | None:
    match = re.match(r"\s*(\d{2})/(\d{2})/(\d{4})", value or "")
    if not match:
        return None
    try:
        return date(int(match[3]), int(match[2]), int(match[1])).isoformat()
    except ValueError:
        return None


def to_int(value: object) -> int | None:
    match = re.search(r"\d{1,3}", str(value or ""))
    return int(match[0]) if match else None


def normalize_entry(raw: dict) -> dict:
    """Converte a linha ou o detalhe do IML para os campos da checagem."""
    entry = {IML_FIELDS[name]: str(value or "").strip() for name, value in raw.items()
             if name in IML_FIELDS}
    for field in DATE_FIELDS:
        if field in entry:
            entry[field] = iso_date(entry[field]) or ""
    if "idade" in entry:
        age = to_int(entry["idade"])
        entry["idade"] = age if age is not None else ""
    return entry


def iml_count(panel_text: str, name: str | None = None) -> int | None:
    """Total do IML no quadro REGISTROS ENCONTRADOS; o CAD omite as bases sem resultado.

    Com ``name``, só aceita o quadro se a pesquisa mais recente listada for desse nome,
    para não ler o resultado da vítima anterior.
    """
    text = plain(panel_text)
    if "registros encontrados" not in text:
        return None
    if name is not None:
        recent = re.search(r"ultimas pesquisas:.*?nome:\s*(.*?)\s*apelido:", text, re.DOTALL)
        if not recent or key(recent[1]) != key(name):
            return None
    match = re.search(r"pericia\s*\(?\s*iml\s*\)?\s*:\s*\((\d+)\)", text)
    return int(match[1]) if match else 0


def unaccented(name: str) -> str:
    return " ".join(plain(name).upper().split())


def row_key(item: dict) -> str:
    """Assinatura de uma linha da lista do IML para perceber a troca de página."""
    return "|".join(str(item.get(name, "")) for name in ("imlenv_cod_obito", "vit_nom_vitima", "imlenv_dat_entrada"))


def similar_name(victim: str, other: str) -> bool:
    """Mesmo nome exato ou, com o mesmo primeiro nome, todas as palavras do outro na ordem."""
    first, second = plain(victim).split(), plain(other).split()
    if not first or not second:
        return False
    if key(victim) == key(other):
        return True
    shorter, longer = (first, second) if len(first) <= len(second) else (second, first)
    # Exige o mesmo primeiro nome: "Ravi Sintético" não é "Caio Ravi Sintético".
    if len(shorter) < 2 or shorter[0] != longer[0]:
        return False
    position = 0
    for word in longer:
        if position < len(shorter) and word == shorter[position]:
            position += 1
    return position == len(shorter)


def name_score(first: str, second: str) -> float:
    """Semelhança de grafia (0 a 1), tolerante a letra trocada e a palavras em outra ordem."""
    a, b = plain(first), plain(second)
    if not a or not b:
        return 0.0
    ordered = SequenceMatcher(None, a, b).ratio()
    shuffled = SequenceMatcher(None, " ".join(sorted(a.split())), " ".join(sorted(b.split()))).ratio()
    return max(ordered, shuffled)


def same_person_name(first: str, second: str) -> bool:
    """Nome compatível na pesquisa do IML: igual, com palavras a mais ou com erro de digitação."""
    return similar_name(first, second) or name_score(first, second) >= 0.9


def candidate_names(candidate: dict) -> list[str]:
    """Nome do MVI CAD e grafias alternativas vindas do NEAC (nome aproximado)."""
    names = [candidate["victim"], *candidate.get("alt_names", [])]
    return [name for index, name in enumerate(names) if name and key(name) not in {key(item) for item in names[:index]}]


def matches_candidate(candidate: dict, name: str) -> bool:
    return any(same_person_name(option, name) for option in candidate_names(candidate))


def window(candidate: dict) -> tuple[date, date]:
    event = date.fromisoformat(str(candidate["event_date"]))
    return event - timedelta(days=1), event + timedelta(days=WINDOW_DAYS[candidate["kind"]])


def wants_detail(candidate: dict, entry: dict) -> bool:
    """Só abre o detalhe de entradas com nome compatível e entrada dentro da janela."""
    if not matches_candidate(candidate, entry.get("nome", "")):
        return False
    start, end = window(candidate)
    entered = entry.get("data_entrada")
    if not entered:
        return True
    return start <= date.fromisoformat(entered) <= end + timedelta(days=2)


def is_death(entry: dict) -> bool:
    entry_type = plain(entry.get("tipo_entrada"))
    return "cadaver" in entry_type or (bool(entry.get("data_obito")) and "lesao" not in entry_type)


def assess(candidate: dict, entries: list[dict], count: int | None = None,
           truncated: bool = False) -> dict:
    """Conclui a checagem de uma vítima a partir das entradas do IML com nome compatível."""
    start, end = window(candidate)
    event = date.fromisoformat(str(candidate["event_date"]))
    age = to_int(candidate.get("age"))
    relevant, exact_deaths, similar_deaths, injuries, excluded = [], [], [], [], []
    for entry in entries:
        if not matches_candidate(candidate, entry.get("nome", "")):
            continue
        reference = entry.get("data_obito") or entry.get("data_entrada")
        when = date.fromisoformat(reference) if reference else None
        iml_age = to_int(entry.get("idade"))
        age_match = None if age is None or iml_age is None else abs(age - iml_age) <= 1
        notes = []
        if when is None:
            notes.append("sem data no IML")
        elif not start <= when <= end:
            notes.append("data fora da janela da ocorrência")
        if age_match is False:
            notes.append(f"idade divergente ({iml_age} no IML, {age} no CAD)")
        item = {**entry, "exact_name": any(key(name) == key(entry.get("nome", "")) for name in candidate_names(candidate)),
                "age_match": age_match, "days_after": (when - event).days if when else None,
                "death": is_death(entry), "notes": notes}
        if notes:
            excluded.append(item)
            continue
        relevant.append(item)
        if item["death"]:
            (exact_deaths if item["exact_name"] else similar_deaths).append(item)
        else:
            injuries.append(item)
    distinct = {entry.get("cod_obito") or id(entry) for entry in exact_deaths}
    status, confidence, match = "sem_registro_iml", "", None
    if len(distinct) > 1:
        status, summary = "ambiguo", "Mais de uma entrada de cadáver com o mesmo nome no período; confira mãe, CPF e laudo."
    elif exact_deaths:
        match = exact_deaths[0]
        status = "obito_confirmado" if candidate["kind"] == "mvi" else "tentativa_com_obito"
        close = match["days_after"] is not None and match["days_after"] <= 3
        confidence = "alta" if match["age_match"] or (match["age_match"] is None and close) else "media"
        died = match.get("data_obito") or match.get("data_entrada")
        summary = (f"IML {match.get('cod_obito') or 's/ código'}: óbito em {br_date(died)}"
                   f"{' (' + match['tipo_morte'] + ')' if match.get('tipo_morte') else ''}"
                   f"{', idade ' + str(match['idade']) if match.get('idade') != '' and match.get('idade') is not None else ''}.")
        if candidate["kind"] == "tentativa":
            summary = "Tentativa com óbito registrado no IML. " + summary + " Avaliar inclusão no MVI."
    elif similar_deaths:
        status, match = "ambiguo", similar_deaths[0]
        summary = (f"Cadáver com nome semelhante no IML ({match.get('nome')}, "
                   f"{br_date(match.get('data_obito') or match.get('data_entrada'))}); confira a identidade.")
    elif injuries:
        status, match = "lesao_registrada", injuries[0]
        summary = (f"Somente exame de lesão no IML ({br_date(match.get('data_entrada'))}); sem entrada de cadáver no período."
                   if candidate["kind"] == "tentativa" else
                   "O IML registra exame de lesão, mas não entrada de cadáver para este MVI. Confira o registro.")
    else:
        summary = ("Nenhuma entrada no IML com este nome no período." if candidate["kind"] == "tentativa"
                   else "MVI sem entrada de cadáver no IML com este nome no período. Confira grafia, mãe e CPF.")
    if truncated and status in {"sem_registro_iml", "lesao_registrada"}:
        status, summary = "ambiguo", summary + " A lista do IML tinha mais páginas do que o limite lido."
    if excluded and status == "sem_registro_iml":
        summary += f" {len(excluded)} homônimo(s) descartado(s) por data ou idade."
    return {"status": status, "confidence": confidence, "summary": summary, "match": match,
            "entries": relevant + excluded, "iml_count": count, "truncated": truncated}


def br_date(value: str | None) -> str:
    return "/".join(reversed(value.split("-"))) if value else "data não informada"


class ImlPageDriver:
    """Conduz a tela Pesquisa de Pessoas Integrado em uma aba autenticada do CAD."""

    def __init__(self, page, origin: str, check_stop=lambda: None, pause_ms: int = 800):
        self.page = page
        self.origin = origin
        self.check_stop = check_stop
        self.pause_ms = pause_ms

    def _frame(self, fragment: str, fresh: bool = False, timeout: float = 45, accept=None):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            self.check_stop()
            if self.page.is_closed():
                raise ValueError("A janela do CAD foi fechada.")
            for frame in self.page.frames:
                if fragment not in frame.url or not frame.url.startswith(self.origin + "/"):
                    continue
                try:
                    if fresh and frame.evaluate("() => !!window.__gtbIml"):
                        continue
                    if accept is None or accept(frame):
                        return frame
                except PlaywrightError:  # quadro recarregando; tenta de novo.
                    continue
            self.page.wait_for_timeout(250)
        raise TimeoutError("A pesquisa integrada do CAD não respondeu a tempo.")

    def open(self) -> None:
        self.page.goto(self.origin + SEARCH_PATH, wait_until="load", timeout=45000)
        if not self.page.url.startswith(self.origin + SEARCH_PATH):
            raise ValueError("A Pesquisa de Pessoas Integrado não abriu no CAD.")
        self._frame(CTRL_FRAME, accept=lambda frame: frame.locator("#id_sc_field_attr_nome").count() == 1)

    def _grid(self, timeout: float = 60, fresh: bool = True, page_key: str | None = None) -> tuple[object, dict]:
        """Espera a lista do IML pronta; ``page_key`` exige essa primeira linha (troca por AJAX)."""
        found = {}

        def ready(frame):
            state = frame.evaluate(READ_GRID)
            if not state["ready"] or state["detail"] or not (state["items"] or state["empty"]):
                return False
            if page_key is not None and row_key(state["items"][0] if state["items"] else {}) != page_key:
                return False
            found["state"] = state
            return True
        frame = self._frame(IML_FRAME, fresh=fresh, timeout=timeout, accept=ready)
        return frame, found["state"]

    def _next_page(self, frame, start: int, current_key: str) -> tuple[object, dict]:
        frame.evaluate("start => nm_gp_submit_rec(start)", start)
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            frame, state = self._grid(fresh=False)
            if state["items"] and row_key(state["items"][0]) != current_key:
                return frame, state
            self.page.wait_for_timeout(300)
        raise TimeoutError("A lista do IML não avançou de página.")

    def _goto_page(self, frame, start: int, first_key: str) -> object:
        """Volta à página da linha desejada; o detalhe do CAD pode retornar à primeira página."""
        frame, state = self._grid(fresh=False)
        if state["items"] and row_key(state["items"][0]) == first_key:
            return frame
        frame.evaluate("start => nm_gp_submit_rec(start)", start)
        frame, _ = self._grid(fresh=False, page_key=first_key)
        return frame

    def _search(self, name: str) -> int:
        ctrl = self._frame(CTRL_FRAME, accept=lambda frame: frame.locator("#id_sc_field_attr_nome").count() == 1)
        result = ctrl.evaluate(FILL_SEARCH, name)
        if not result.get("ok"):
            raise ValueError(result.get("reason", "A pesquisa integrada não aceitou o nome."))
        panel = self._frame(CTRL_FRAME, fresh=True, timeout=90, accept=lambda frame: iml_count(
            frame.evaluate("() => document.body?.innerText || ''"), name) is not None)
        return iml_count(panel.evaluate("() => document.body.innerText"), name) or 0

    def lookup(self, candidate: dict) -> tuple[list[dict], int | None, bool]:
        """Pesquisa o nome e devolve as entradas do IML com nome compatível, com detalhe."""
        entries, total, truncated = [], 0, False
        for name in candidate_names(candidate):
            found, count, cut = self._lookup_name(candidate, name)
            entries += [entry for entry in found if entry not in entries]
            total, truncated = total + (count or 0), truncated or cut
            # A grafia do NEAC só é pesquisada quando o nome do CAD não trouxe cadáver compatível.
            if any(is_death(entry) for entry in entries):
                break
        return entries, total, truncated

    def _lookup_name(self, candidate: dict, name: str) -> tuple[list[dict], int | None, bool]:
        count = self._search(name)
        plain_name = unaccented(name)
        if not count and plain_name != " ".join(name.upper().split()):
            # O IML costuma registrar nomes sem acento; a pesquisa do CAD distingue acentos.
            count = self._search(plain_name)
        if not count:
            return [], count, False
        tabs = self._frame(TABS_FRAME, accept=lambda frame: frame.evaluate(
            f"() => typeof {IML_TAB_FUNCTION} === 'function'"))
        for frame in self.page.frames:
            if IML_FRAME in frame.url:
                try:
                    frame.evaluate("() => { window.__gtbIml = true }")
                except PlaywrightError:  # quadro antigo já descartado pelo CAD.
                    continue
        tabs.evaluate(f"() => {{ {IML_TAB_FUNCTION}() }}")
        frame, state = self._grid()
        # 1) Lê todas as páginas (até o limite) só com os dados da lista.
        wanted, read, pages = [], 0, 0
        while True:
            pages += 1
            start, first_key = read + 1, row_key(state["items"][0]) if state["items"] else ""
            for item in state["items"]:
                entry = normalize_entry(item)
                read += 1
                if wants_detail(candidate, entry):
                    wanted.append((start, first_key, item, entry))
            if read >= count or pages >= PAGE_LIMIT or not state["items"]:
                break
            frame, state = self._next_page(frame, read + 1, first_key)
        # 2) Abre o detalhe só das entradas com nome e data compatíveis.
        entries = []
        for start, first_key, item, entry in wanted:
            if item.get("detail"):
                frame = self._goto_page(frame, start, first_key)
                entry.update({name: value for name, value in self._detail(frame, item["row"]).items()
                              if value not in ("", None) or name not in entry})
                frame, _ = self._grid()
            entries.append(entry)
        self.page.wait_for_timeout(self.pause_ms)
        return entries, count, read < count

    def _detail(self, frame, row: int) -> dict:
        frame.evaluate("""row => { window.__gtbIml = true;
          const rows = [...document.querySelectorAll('tr')].filter(item => /scGridField(Odd|Even)/.test(item.className)
            && item.querySelector('[class*="_grid_line"]'));
          rows[row].querySelector('[onclick*="detalhe"]').click(); }""", row)
        detail_frame = self._frame(IML_FRAME, fresh=True, accept=lambda item: item.evaluate(
            "() => !!document.querySelector('[class*=\"_det_label\"]')"))
        values = normalize_entry(detail_frame.evaluate(READ_DETAIL))
        detail_frame.evaluate("() => { window.__gtbIml = true; document.F3.submit() }")
        return values
