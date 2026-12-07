"""Verifica os controles de Drogas usando uma grade sintética do mesmo formato do CAD."""

import pytest
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

from gtb.cad.automation import ACTIONS, CadImportManager
from gtb.db.store import Store


@pytest.mark.parametrize("label,action", [
    ("Pesquisa Avançada", "advancedSearch"),
    ("Pesquisar", "search"),
    ("Filtrar", "filter"),
])
def test_drugs_search_accepts_available_cad_control(tmp_path, label, action):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content(f'<button aria-label="{label}" onclick="window.clicked=true">Buscar</button>')

            class CadPage:
                url = "https://analisacad.seguranca.al.gov.br/app/cad/cad_grid_droga_boletim/"

                def is_closed(self):
                    return False

                def wait_for_function(self, *args, **kwargs):
                    return page.wait_for_function(*args, **kwargs)

            manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
            assert manager._wait_control(CadPage(), ("Filtrar", "Pesquisa Avançada", "Pesquisar")) == label
            assert page.evaluate(f"({ACTIONS})('{action}')") == {"ok": True}
            page.wait_for_function("window.clicked === true")
        finally:
            browser.close()


def test_cad_follows_columns_in_result_popup_and_frame(tmp_path):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            context = browser.new_context()
            origin = "https://analisacad.seguranca.al.gov.br"
            def serve(route):
                path = route.request.url.split("/")[-1]
                html = ("<button onclick=\"window.open('/resultados','_blank')\">Pesquisar</button>"
                        if path == "consulta" else
                        "<iframe src='/controles'></iframe>" if path == "resultados" else
                        "<button onclick=\"window.clicked=true\">Colunas</button>")
                route.fulfill(status=200, content_type="text/html", body=html)
            context.route(f"{origin}/**", serve)
            page = context.new_page()
            page.goto(f"{origin}/consulta")
            with page.expect_popup() as popup_info:
                page.get_by_role("button", name="Pesquisar").click()
            popup = popup_info.value
            manager = CadImportManager(Store(tmp_path / "gtb.duckdb"), tmp_path)
            assert manager._wait_control(page, "Colunas", timeout=5000) == "Colunas"
            assert manager._cad_control_page is popup
            assert manager._cad_control_frame is not popup.main_frame
            manager._action(page, "columnMenu", "Abrindo colunas")
            popup.frame_locator("iframe").locator("body").wait_for()
            assert manager._cad_control_frame.evaluate("window.clicked") is True
        finally:
            browser.close()


@pytest.mark.parametrize("label", ["Unidade Despacho", "Unidade Despacho:",
                                    "Unidade de Despacho:", "Unidade / Despacho",
                                    "Unidade Despacho da ocorrência"])
@pytest.mark.parametrize("preselected", [False, True])
def test_dispatch_unit_moves_only_tenth_bpm_from_labeled_row(label, preselected):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content("""
                <table><tr><td>Unidade</td><td><select id="other">
                  <option>9º BPM</option><option>10º BPM</option>
                </select></td></tr><tr><td>__LABEL__</td><td>
                  <select multiple id="source" style="display:inline-block;width:160px;height:100px">
                    <option>9º BPM</option><option>10º BPM</option><option>11º BPM</option>
                  </select>
                  <a id="Bbpassfld_righ" title="Campo Mover para a direita"
                     style="display:inline-block;width:30px;height:30px">&gt;</a>
                  <select multiple id="target" style="display:inline-block;width:160px;height:100px">__TARGET__</select>
                </td></tr></table>
                <script>
                  document.querySelector('#Bbpassfld_righ').onclick = () => {
                    const source = document.querySelector('#source');
                    const target = document.querySelector('#target');
                    for (const option of [...source.selectedOptions]) target.add(option);
                  };
                </script>
            """.replace("__LABEL__", label).replace(
                "__TARGET__", "<option>10º BPM</option>" if preselected else ""))
            assert page.evaluate(f"({ACTIONS})('dispatchUnit', {{grade:'drugs'}})") == {"ok": True}
            assert page.locator("#target option").all_text_contents() == ["10º BPM"]
            assert page.locator("#source option").all_text_contents() == (
                ["9º BPM", "10º BPM", "11º BPM"] if preselected else ["9º BPM", "11º BPM"])
            assert page.locator("#other").input_value() == "9º BPM"
        finally:
            browser.close()


def test_dispatch_unit_uses_named_field_when_label_is_on_another_row():
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content("""
                <table>
                  <tr><td>Unidade de Despacho:</td></tr>
                  <tr><td><select id="unidade_despacho">
                    <option>9º BPM</option><option>10º BPM</option>
                  </select></td></tr>
                  <tr><td>Unidade</td><td><select id="unidade">
                    <option>9º BPM</option><option>10º BPM</option>
                  </select></td></tr>
                </table>
            """)
            assert page.evaluate(f"({ACTIONS})('dispatchUnit', {{grade:'armas'}})") == {"ok": True}
            assert page.locator("#unidade_despacho").input_value() == "10º BPM"
            assert page.locator("#unidade").input_value() == "9º BPM"
        finally:
            browser.close()


@pytest.mark.parametrize("preselected", [False, True])
def test_drugs_titular_uses_the_two_lists_shown_by_cad(preselected):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content(f"""
                <table><tr><td>Titular ou Apoio na ocorrência?</td><td>
                  <select multiple id="source" style="display:inline-block;width:160px;height:100px">
                    <option>Titular</option><option>Apoio</option>
                  </select>
                  <a title="Campo Mover para a direita" style="display:inline-block;width:30px;height:30px">&gt;</a>
                  <select multiple id="target" style="display:inline-block;width:160px;height:100px">
                    {'<option>Titular</option>' if preselected else ''}
                  </select>
                </td></tr></table>
                <script>
                  document.querySelector('a').onclick = () => {{
                    const source = document.querySelector('#source');
                    const target = document.querySelector('#target');
                    for (const option of [...source.selectedOptions]) target.add(option);
                  }};
                </script>
            """)
            assert page.evaluate(f"({ACTIONS})('titular')") == {"ok": True}
            assert page.locator("#target option").all_text_contents() == ["Titular"]
        finally:
            browser.close()


@pytest.mark.parametrize("with_seconds", [False, True])
def test_date_range_accepts_cad_fields_with_optional_seconds(with_seconds):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            suffixes = ["dia", "mes", "ano", "hor", "min"] + (["seg"] if with_seconds else [])
            inputs = "".join(
                f'<input type="text" name="ocor_dt_ocor{end}_{suffix}" maxlength="{4 if suffix == "ano" else 2}">'
                for end in ("", "_input_2") for suffix in suffixes
            )
            page.set_content(
                '<table><tr><td>Data da Ocorrência</td><td>'
                '<select><option selected>Intervalo</option></select>' + inputs + '</td></tr></table>'
            )
            result = page.evaluate(
                f"({ACTIONS})('dateRangeValues', {{startDate:'2026-11-01',endDate:'2026-11-06'}})"
            )
            assert result == {"ok": True}
            values = page.locator("input").evaluate_all("fields => fields.map(field => field.value)")
            start = ["01", "11", "2026", "00", "00"] + (["00"] if with_seconds else [])
            end = ["06", "11", "2026", "23", "59"] + (["59"] if with_seconds else [])
            assert values == start + end
        finally:
            browser.close()


@pytest.mark.parametrize("grade", ["drugs", "drogas", "armas"])
def test_cad_columns_target_the_official_available_and_selected_lists(grade):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content("""
                <button onclick="window.applied = true">Aplicar</button>
                <ul class="sc_ui_fldsel_available" style="display:inline-block;width:220px;height:180px">
                  <li>Identificador</li><li>Data que incluiu o registro</li>
                </ul>
                <ul class="sc_ui_fldsel_selected" style="display:inline-block;width:220px;height:180px">
                  <li>Boletim</li>
                </ul>
            """)
            inventory = page.evaluate(f"({ACTIONS})('columnInventory', {{grade:'{grade}'}})")
            assert inventory["ok"] and inventory["count"] == 2
            assert inventory["from"]["x"] < inventory["to"]["x"]
            page.locator(".sc_ui_fldsel_available li").first.evaluate("element => element.remove()")
            assert page.evaluate(f"({ACTIONS})('columns', {{grade:'{grade}'}})")["ok"] is False
            page.locator(".sc_ui_fldsel_available li").first.evaluate("element => element.remove()")
            assert page.evaluate(f"({ACTIONS})('columnInventory', {{grade:'{grade}'}})")["count"] == 0
            assert page.evaluate(f"({ACTIONS})('columns', {{grade:'{grade}'}})")["ok"]
            page.wait_for_function("window.applied === true")
        finally:
            browser.close()


def _browser(playwright):
    for channel in ("chrome", "msedge"):
        try:
            return playwright.chromium.launch(channel=channel, headless=True)
        except PlaywrightError:
            continue
    pytest.skip("Chrome ou Edge necessário para testar os controles CAD")


def test_mvi_columns_accept_both_cad_column_layouts():
    with sync_playwright() as playwright:
        browser = _browser(playwright)
        try:
            page = browser.new_page()
            page.set_content("""
                <ul class="sc_ui_fldsel_available" style="width:200px"><li>Sexo</li></ul>
                <ul class="sc_ui_fldsel_selected" style="width:200px"><li>Nome</li></ul>""")
            assert page.evaluate(f"({ACTIONS})('columnInventory', {{grade:'mvi_cad'}})")["count"] == 1
        finally:
            browser.close()


DUAL_LIST = """
<select multiple id="source" style="display:inline-block;width:160px;height:100px">
  <option>9º BPM</option><option>__TENTH__</option><option>11º BPM</option>
</select>
<a id="Bbpassfld_righ_unidade" title="Campo Mover para a direita"
   style="display:inline-block;width:30px;height:30px">&gt;</a>
<select multiple id="target" style="display:inline-block;width:160px;height:100px"></select>
<script>
  document.querySelector('#Bbpassfld_righ_unidade').onclick = () => {
    const source = document.querySelector('#source');
    for (const option of [...source.selectedOptions]) document.querySelector('#target').add(option);
  };
</script>"""


@pytest.mark.parametrize("layout", ["single", "dual", "outer_label", "checkbox", "multiple"])
@pytest.mark.parametrize("tenth", ["10º BPM", "10° BPM", "10 BPM - Palmeira"])
def test_mvi_unit_selects_only_tenth_bpm_in_people_search(layout, tenth):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            options = f"<option value=''>Selecione</option><option>9º BPM</option><option>{tenth}</option>"
            body = {
                "single": f"<tr><td>Unidade:</td><td><select id='u'>{options}</select></td></tr>",
                "multiple": f"<tr><td>Unidade</td><td><select id='u' multiple size='4'>{options}</select></td></tr>",
                "dual": f"<tr><td>Unidade</td><td>{DUAL_LIST.replace('__TENTH__', tenth)}</td></tr>",
                "outer_label": ("<tr><td>Unidade</td><td><table><tr><td>"
                                + DUAL_LIST.replace("__TENTH__", tenth) + "</td></tr></table></td></tr>"),
                "checkbox": ("<tr><td>Unidade</td><td><label><input type='checkbox' checked>9º BPM</label>"
                             f"<label><input type='checkbox'>{tenth}</label></td></tr>"),
            }[layout]
            page.set_content("<table><tr><td>Nome</td><td><input id='nome'></td></tr>" + body + "</table>")
            assert page.evaluate(f"({ACTIONS})('mviUnit')") == {"ok": True}
            if layout in {"dual", "outer_label"}:
                assert page.locator("#target option").all_text_contents() == [tenth]
            elif layout == "checkbox":
                assert page.evaluate("[...document.querySelectorAll('input:checked')].map(i => i.parentElement.textContent)") == [tenth]
            else:
                assert page.evaluate("[...document.querySelector('#u').selectedOptions].map(o => o.textContent)") == [tenth]
        finally:
            browser.close()


def test_mvi_unit_reports_fields_seen_when_no_tenth_bpm():
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            page.set_content("<table><tr><td>Unidade Responsável</td><td><input name='unid_resp'></td></tr>"
                             "<tr><td>Batalhão</td><td><select name='opm'><option>9º BPM</option></select></td></tr></table>")
            result = page.evaluate(f"({ACTIONS})('mviUnit')")
            assert result["ok"] is False
            assert "Unidade Responsável" in result["reason"] and "Batalhão" in result["reason"]
            assert "opm" in result["reason"]
        finally:
            browser.close()


FOUR_ARROWS = """
<tr><td>Unidade</td><td>
<select multiple id="source" style="display:inline-block;width:160px;height:100px">__SOURCE__</select>
<span style="display:inline-block;width:40px">
  <a id="Bbpassfld_rightall_unidade" title="Campo Mover todos para a direita" style="display:block;height:20px">&gt;&gt;</a>
  <a id="Bbpassfld_righ_unidade" title="Campo Mover para a direita" style="display:block;height:20px">&gt;</a>
  <a id="Bbpassfld_left_unidade" title="Campo Mover para a esquerda" style="display:block;height:20px">&lt;</a>
  <a id="Bbpassfld_leftall_unidade" title="Campo Mover todos para a esquerda" style="display:block;height:20px">&lt;&lt;</a>
</span>
<select multiple id="target" style="display:inline-block;width:160px;height:100px">__TARGET__</select>
</td></tr>
<script>
  const s = document.querySelector('#source'), t = document.querySelector('#target');
  const move = (from, to, all) => { for (const o of [...(all ? from.options : from.selectedOptions)]) to.add(o); };
  document.querySelector('#Bbpassfld_rightall_unidade').onclick = () => move(s, t, true);
  document.querySelector('#Bbpassfld_righ_unidade').onclick = () => move(s, t, false);
  document.querySelector('#Bbpassfld_left_unidade').onclick = () => move(t, s, false);
  document.querySelector('#Bbpassfld_leftall_unidade').onclick = () => move(t, s, true);
</script>"""


@pytest.mark.parametrize("source,target", [
    (["9º BPM", "10º BPM", "11º BPM"], []),
    (["9º BPM"], ["1º BPM", "10º BPM", "11º BPM"]),
    (["9º BPM", "10º BPM"], ["1º BPM", "11º BPM"]),
    (["9º BPM", "11º BPM"], ["10º BPM"]),
])
def test_mvi_unit_never_uses_move_all_and_returns_other_units(source, target):
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            options = lambda names: "".join(f"<option>{name}</option>" for name in names)
            page.set_content("<table>" + FOUR_ARROWS.replace("__SOURCE__", options(source))
                             .replace("__TARGET__", options(target)) + "</table>")
            assert page.evaluate(f"({ACTIONS})('mviUnit')") == {"ok": True}
            assert page.locator("#target option").all_text_contents() == ["10º BPM"]
            assert sorted(page.locator("#source option").all_text_contents()) == sorted(
                name for name in source + target if name != "10º BPM")
        finally:
            browser.close()


def test_mvi_unit_names_units_left_in_selection():
    with sync_playwright() as playwright:
        try:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
        except PlaywrightError:
            try:
                browser = playwright.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                pytest.skip("Chrome ou Edge necessário para testar os controles CAD")
        try:
            page = browser.new_page()
            # Seta para a esquerda sem efeito: o CAD manteria a outra unidade na seleção.
            page.set_content("<table>" + FOUR_ARROWS.replace("__SOURCE__", "<option>10º BPM</option>")
                             .replace("__TARGET__", "<option>4º BPM</option>") + "</table>"
                             + "<script>document.querySelector('#Bbpassfld_left_unidade').onclick = null;</script>")
            result = page.evaluate(f"({ACTIONS})('mviUnit')")
            assert result["ok"] is False
            assert "4º BPM" in result["reason"] and "Bbpassfld_left_unidade" in result["reason"]
        finally:
            browser.close()
