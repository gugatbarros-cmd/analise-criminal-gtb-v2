// A função é enviada à aba autenticada do CAD pelo protocolo de depuração do navegador.
// Ela usa apenas o DOM da página aberta e retorna dados de controle, nunca registros da consulta.
function cadPageAction(action, options = {}) {
  const normalize = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  const visible = (element) => !!element && !element.disabled && !!element.getClientRects().length;
  const exact = (element, label) => [element.textContent, element.value,
    element.getAttribute('aria-label'), element.title].some((value) => normalize(value) === normalize(label));
  const controls = 'button,input[type="button"],input[type="submit"],a,[role="button"]';
  const click = (label) => {
    const matches = [...document.querySelectorAll(controls)].filter((element) => visible(element) && exact(element, label));
    // O formulário de pesquisa repete Pesquisar/Filtrar no topo e no rodapé.
    if (!matches.length || (matches.length > 1 && !['Pesquisar', 'Filtrar'].includes(label))) return { ok: false, reason: `${label}: ${matches.length} botão(ões) encontrados.` };
    setTimeout(() => matches[0].click(), 0);
    return { ok: true };
  };
  const rowFor = (label) => {
    const labels = [...document.querySelectorAll('label,th,td,span,strong')]
      .filter((element) => visible(element) && exact(element, label));
    return labels.find((element) => element.closest('tr'))?.closest('tr') || null;
  };
  if (action === 'date') {
    const row = rowFor('Data da Ocorrência');
    const selects = [...(row?.querySelectorAll('select') || [])].filter(visible);
    if (selects.length !== 1) return { ok: false, reason: 'Não foi possível identificar o filtro Data da Ocorrência.' };
    const select = selects[0];
    const option = [...select.options].find((item) => /^(ULTIMOS|ULTIMAS) 30 DIAS(?:\b|\s*[-(:])/.test(normalize(item.textContent)));
    if (!option) return { ok: false, reason: 'O CAD não oferece a opção Últimos 30 dias no filtro de data. Informe a opção disponível para configurar o período com segurança.' };
    select.value = option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, period: option.textContent.trim() };
  }
  if (action === 'dateRangeMode') {
    const row = rowFor('Data da Ocorrência');
    const selects = [...(row?.querySelectorAll('select') || [])].filter(visible);
    if (selects.length !== 1) return { ok: false, reason: 'O filtro Data da Ocorrência não foi identificado de forma única.' };
    const option = [...selects[0].options].find((item) => normalize(item.textContent) === 'INTERVALO');
    if (!option) return { ok: false, reason: 'A opção Intervalo não foi encontrada no filtro Data da Ocorrência.' };
    selects[0].value = option.value;
    selects[0].dispatchEvent(new Event('input', { bubbles: true }));
    selects[0].dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }
  if (action === 'dateRangeValues') {
    const row = rowFor('Data da Ocorrência');
    const selects = [...(row?.querySelectorAll('select') || [])].filter(visible);
    const selected = selects.length === 1 && [...selects[0].options].find((item) => item.value === selects[0].value);
    if (!selected || normalize(selected.textContent) !== 'INTERVALO') {
      return { ok: false, reason: 'O CAD não confirmou a opção Intervalo.' };
    }
    const fields = [...row.querySelectorAll('input')].filter((item) => visible(item) && ['text', 'number', 'tel'].includes(item.type));
    // A grade de Drogas inclui segundos nos dois extremos; outras grades usam
    // apenas dia, mês, ano, hora e minuto. Confere a estrutura antes de preencher.
    const fieldsPerDate = fields.length / 2;
    const lengths = fieldsPerDate === 6 ? [2, 2, 4, 2, 2, 2, 2, 2, 4, 2, 2, 2]
      : [2, 2, 4, 2, 2, 2, 2, 4, 2, 2];
    if (![5, 6].includes(fieldsPerDate) || fields.some((item, index) => item.maxLength !== lengths[index])) {
      return { ok: false, reason: 'Os campos do intervalo não correspondem ao formato de data e hora do CAD. Confira a tela antes de continuar.' };
    }
    const values = [];
    for (const [date, hour, minute] of [[options.startDate, '00', '00'], [options.endDate, '23', '59']]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { ok: false, reason: 'Data do intervalo inválida.' };
      const [year, month, day] = date.split('-');
      values.push(day, month, year, hour, minute);
      if (fieldsPerDate === 6) values.push(hour === '00' ? '00' : '59');
    }
    fields.forEach((field, index) => {
      field.value = values[index];
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (fields.some((field, index) => field.value !== values[index])) {
      return { ok: false, reason: 'O CAD não manteve as datas informadas no intervalo.' };
    }
    return { ok: true };
  }
  if (['scope', 'agency', 'unit'].includes(action)) {
    const fields = action === 'agency' ? [['Órgão', 'POLÍCIA MILITAR']]
      : action === 'unit' ? [['Unidade', '10º BPM']]
      : [['Órgão', 'POLÍCIA MILITAR'], ['Unidade', '10º BPM']];
    for (const [label, expected] of fields) {
      const row = rowFor(label);
      const lists = [...(row?.querySelectorAll('select[multiple],select[size]') || [])].filter(visible);
      if (lists.length < 2) return { ok: false, reason: `Não foi possível identificar as listas de ${label}.` };
      const source = lists[0];
      const target = lists.at(-1);
      if (![...target.options].some((item) => normalize(item.textContent) === normalize(expected))) {
        const option = [...source.options].find((item) => normalize(item.textContent) === normalize(expected));
        if (!option) return { ok: false, reason: `${expected} não aparece no filtro ${label}.` };
        for (const item of source.options) item.selected = false;
        option.selected = true;
        source.dispatchEvent(new Event('change', { bubbles: true }));
        const left = source.getBoundingClientRect();
        const right = target.getBoundingClientRect();
        const arrows = [...row.querySelectorAll('button,a,input[type="button"],input[type="image"],img')]
          .filter((element) => {
            if (!visible(element)) return false;
            const box = element.getBoundingClientRect();
            const center = box.left + box.width / 2;
            return center >= left.right && center <= right.left && box.top >= Math.min(left.top, right.top) && box.bottom <= Math.max(left.bottom, right.bottom) + 12;
          })
          .filter((element) => !element.closest('a,button') || element.matches('a,button'))
          .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        const singleRight = arrows.find((element) => /^(>|▶|►)$/.test((element.textContent || element.alt || element.title || '').trim())) || (arrows.length === 4 ? arrows[1] : null);
        if (!singleRight) return { ok: false, reason: `Não foi possível identificar a seta que seleciona ${expected} no CAD. Envie uma captura dessa parte da tela.` };
        singleRight.click();
      }
      const inTarget = [...target.options].some((item) => normalize(item.textContent) === normalize(expected));
      if (!inTarget) return { ok: false, reason: `O CAD não confirmou a seleção de ${expected} no filtro ${label}. Envie uma captura dessa parte da tela.` };
      const other = [...target.options].filter((item) => normalize(item.textContent) !== normalize(expected));
      if (other.length) return { ok: false, reason: `O filtro ${label} inclui mais opções além de ${expected}. Deixe somente ${expected} selecionado.` };
    }
    return { ok: true };
  }
  if (action === 'mviUnit') {
    // A tela "Pesquisar pessoas" não usa os mesmos rótulos das outras grades. Aceita
    // qualquer campo de unidade que ofereça o 10º BPM e deixa somente ele marcado.
    const tenth = (text) => /^10\s*[º°O.]?\s*(BPM|BATALHAO)\b/.test(normalize(text));
    const unitText = (element) => /\bUNID/.test(normalize([element.id, element.name, element.title,
      element.getAttribute?.('aria-label')].join(' ').replace(/[_-]/g, ' ')));
    const offersTenth = (scope) => [...scope.querySelectorAll('select')].some((list) => visible(list)
      && [...list.options].some((option) => tenth(option.textContent)))
      || [...scope.querySelectorAll('input[type="checkbox"],input[type="radio"]')].some((box) => visible(box)
        && tenth(box.closest('label')?.textContent || box.nextSibling?.textContent || box.value));
    const ownLabel = (row) => normalize([...row.querySelectorAll('td,th,label,span,strong')]
      .find((cell) => visible(cell) && /\bUNIDADE\b/.test(normalize(cell.textContent)) && !cell.querySelector('select,input'))?.textContent || '');
    // O rótulo pode ficar numa linha externa à tabela interna das listas.
    const scopeOf = (row) => {
      for (let current = row, depth = 0; current && depth < 4; current = current.parentElement?.closest('tr'), depth += 1) {
        if (/\bUNIDADE\b/.test(ownLabel(current))) return current;
      }
      return [...row.querySelectorAll('select,input')].some(unitText) ? row : null;
    };
    const rowLabel = (row) => ownLabel(row).replace(/[\s:*]+$/, '');
    const innermost = [...document.querySelectorAll('tr')].filter((row) => visible(row) && offersTenth(row)
      && ![...row.querySelectorAll('tr')].some((inner) => offersTenth(inner)));
    const unique = [...new Set(innermost.map(scopeOf).filter(Boolean))];
    const row = unique.find((item) => rowLabel(item) === 'UNIDADE')
      || (unique.length === 1 ? unique[0] : null)
      || unique.find((item) => /DESPACHO/.test(rowLabel(item)));
    if (!row) {
      const seen = [...document.querySelectorAll('tr')].filter(visible)
        .map((item) => [...item.querySelectorAll('td,th,label,span,strong')].find((cell) => visible(cell)
          && !cell.querySelector('select,input,tr') && /\b(UNIDADE|ORGAO|BATALHAO|OPM|LOTACAO)\b/.test(normalize(cell.textContent))))
        .filter(Boolean).map((cell) => cell.textContent.replace(/\s+/g, ' ').trim().slice(0, 50));
      const lists = [...document.querySelectorAll('select')].filter(visible)
        .filter((list) => [...list.options].some((option) => /BPM/.test(normalize(option.textContent))))
        .map((list) => list.name || list.id || 'sem nome');
      return { ok: false, reason: (unique.length > 1 ? 'Mais de um campo de unidade oferece 10º BPM.'
        : 'Nenhum campo de unidade com a opção 10º BPM foi encontrado.')
        + ` Campos vistos: ${[...new Set(seen)].join(', ') || 'nenhum'}.`
        + ` Listas com BPM: ${[...new Set(lists)].join(', ') || 'nenhuma'}.` };
    }
    const lists = [...row.querySelectorAll('select')].filter(visible);
    const boxes = [...row.querySelectorAll('input[type="checkbox"],input[type="radio"]')].filter(visible);
    const boxText = (box) => box.closest('label')?.textContent || box.nextSibling?.textContent || box.value;
    if (!lists.length && boxes.length) {
      for (const box of boxes) {
        if (box.checked !== tenth(boxText(box))) box.click();
      }
      const checked = boxes.filter((box) => box.checked);
      return checked.length === 1 && tenth(boxText(checked[0]))
        ? { ok: true } : { ok: false, reason: 'O CAD não confirmou somente 10º BPM no filtro de unidade.' };
    }
    if (lists.length === 1) {
      const list = lists[0];
      const option = [...list.options].find((item) => tenth(item.textContent));
      for (const item of list.options) item.selected = item === option;
      if (!list.multiple) list.value = option.value;
      list.dispatchEvent(new Event('input', { bubbles: true }));
      list.dispatchEvent(new Event('change', { bubbles: true }));
      const chosen = [...list.options].filter((item) => item.selected);
      return chosen.length === 1 && tenth(chosen[0].textContent)
        ? { ok: true } : { ok: false, reason: 'O CAD não confirmou a unidade 10º BPM.' };
    }
    // Lista dupla: a da esquerda oferece as unidades e a da direita guarda as escolhidas.
    const byLeft = [...lists].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const source = byLeft[0], target = byLeft.at(-1);
    const arrowsBetween = () => {
      const left = source.getBoundingClientRect(), right = target.getBoundingClientRect();
      return [...row.querySelectorAll('button,a,input[type="button"],input[type="image"],img')]
        .filter((item) => visible(item) && item.getBoundingClientRect().left >= left.right - 2
          && item.getBoundingClientRect().right <= right.left + 2)
        .filter((item) => !item.closest('a,button') || item.matches('a,button'))
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    };
    const describe = (item) => normalize([item.id, item.title, item.alt, item.value,
      item.getAttribute('aria-label'), item.textContent].join(' ').replace(/[_-]/g, ' '));
    // Nunca usa as setas de mover todas as unidades.
    const moveAll = (item) => /\b(ALL|TODOS|TODAS)\b|RIGHTALL|LEFTALL|>>|<<|»|«/.test(describe(item));
    const arrowFor = (direction) => {
      const arrows = arrowsBetween().filter((item) => !moveAll(item));
      const id = direction === 'right' ? /^BBPASSFLD RIGH(T)?( |$)/ : /^BBPASSFLD LEFT( |$)/;
      const word = direction === 'right' ? /MOVER PARA A DIREITA/ : /MOVER PARA A ESQUERDA/;
      const symbol = direction === 'right' ? /^(>|▶|►)$/ : /^(<|◀|◄)$/;
      return arrows.find((item) => id.test(normalize((item.id || '').replace(/[_-]/g, ' '))))
        || arrows.find((item) => word.test(normalize(item.title || item.alt || item.getAttribute('aria-label'))))
        || arrows.find((item) => symbol.test((item.textContent || item.alt || item.title || item.value || '').trim()))
        || (arrowsBetween().length === 4 ? arrowsBetween()[direction === 'right' ? 1 : 2] : null);
    };
    const move = (from, to, wanted, direction) => {
      const items = [...from.options].filter(wanted);
      if (!items.length) return true;
      for (const item of from.options) item.selected = items.includes(item);
      from.dispatchEvent(new Event('change', { bubbles: true }));
      const arrow = arrowFor(direction);
      if (arrow) arrow.click();
      else for (const item of items) item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      return ![...from.options].some((item) => items.includes(item) && item.parentElement === from)
        || [...to.options].some((item) => items.some((moved) => moved.textContent === item.textContent));
    };
    // Primeiro devolve o que já estava escolhido e não é 10º BPM; depois leva o 10º BPM.
    move(target, source, (item) => !tenth(item.textContent), 'left');
    if (![...target.options].some((item) => tenth(item.textContent))) {
      move(source, target, (item) => tenth(item.textContent), 'right');
    }
    const inTarget = [...target.options].filter((item) => tenth(item.textContent));
    const others = [...target.options].filter((item) => !tenth(item.textContent))
      .map((item) => item.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!inTarget.length) return { ok: false, reason: 'O CAD não moveu 10º BPM para a lista de unidades selecionadas.' };
    if (others.length) {
      return { ok: false, reason: `O filtro de unidade inclui outras unidades além de 10º BPM: ${others.slice(0, 8).join(', ')}`
        + `${others.length > 8 ? ` e mais ${others.length - 8}` : ''}. Setas vistas: `
        + `${arrowsBetween().map((item) => (item.id || item.title || item.textContent || '').trim().slice(0, 30)).join(', ') || 'nenhuma'}.` };
    }
    return { ok: true };
  }
  if (action === 'dispatchUnit') {
    const hasTenthBpm = (row) => [...row.querySelectorAll('select')].some((list) =>
      visible(list) && [...list.options].some((option) => normalize(option.textContent) === '10º BPM'));
    const rows = [...document.querySelectorAll('tr')].filter((candidate) => visible(candidate)
      && /\bUNIDADE\s+(?:\/\s*|DE\s+)?DESPACHO\b/.test(normalize(candidate.textContent))
      && hasTenthBpm(candidate));
    const namedLists = [...document.querySelectorAll('select')].filter((list) => visible(list)
      && /UNID.*DESPACH/.test(normalize([list.id, list.name, list.title,
        list.getAttribute('aria-label')].join(' ').replace(/[_-]/g, ' ')))
      && [...list.options].some((option) => normalize(option.textContent) === '10º BPM'));
    const namedRows = [...new Set(namedLists.map((list) => list.closest('tr')).filter(Boolean))];
    const row = rows.sort((left, right) => left.querySelectorAll('select').length
      - right.querySelectorAll('select').length)[0] || (namedRows.length === 1 ? namedRows[0] : null);
    if (!row) return { ok: false, reason: 'O filtro Unidade de Despacho não foi identificado.' };
    const lists = [...row.querySelectorAll('select')].filter(visible);
    if (lists.length === 1 && !lists[0].multiple) {
      const option = [...lists[0].options].find((item) => normalize(item.textContent) === '10º BPM');
      if (!option) return { ok: false, reason: '10º BPM não aparece em Unidade de Despacho.' };
      lists[0].value = option.value;
      lists[0].dispatchEvent(new Event('change', { bubbles: true }));
      return normalize(lists[0].selectedOptions?.[0]?.textContent || option.textContent) === '10º BPM'
        ? { ok: true } : { ok: false, reason: 'O CAD não confirmou a Unidade de Despacho 10º BPM.' };
    }
    if (lists.length < 2) return { ok: false, reason: 'As listas de Unidade de Despacho não foram identificadas.' };
    const source = lists[0], target = lists.at(-1);
    if (![...target.options].some((item) => normalize(item.textContent) === '10º BPM')) {
      const option = [...source.options].find((item) => normalize(item.textContent) === '10º BPM');
      if (!option) return { ok: false, reason: '10º BPM não aparece em Unidade de Despacho.' };
      for (const item of source.options) item.selected = false;
      option.selected = true;
      source.dispatchEvent(new Event('change', { bubbles: true }));
      const left = source.getBoundingClientRect(), right = target.getBoundingClientRect();
      const arrows = [...row.querySelectorAll('button,a,input[type="button"],input[type="image"],img')]
        .filter((item) => visible(item) && item.getBoundingClientRect().left >= left.right && item.getBoundingClientRect().right <= right.left)
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const arrow = row.querySelector('a#Bbpassfld_righ')
        || arrows.find((item) => item.tagName === 'A' && normalize(item.title) === 'CAMPO MOVER PARA A DIREITA')
        || arrows.find((item) => /^(>|▶|►)$/.test((item.textContent || item.alt || item.title || '').trim()))
        || (arrows.length === 4 ? arrows[1] : null);
      if (!arrow) return { ok: false, reason: 'A seta de Unidade de Despacho não foi identificada.' };
      arrow.click();
    }
    return target.options.length === 1 && normalize(target.options[0].textContent) === '10º BPM'
      ? { ok: true } : { ok: false, reason: 'A Unidade de Despacho deve conter somente 10º BPM.' };
  }
  if (action === 'titular') {
    const row = rowFor('Titular ou Apoio na ocorrência?');
    if (!row) return { ok: false, reason: 'O filtro Titular ou Apoio na ocorrência? não foi identificado.' };
    const selects = [...row.querySelectorAll('select')].filter(visible);
    if (selects.length >= 2 && selects.every((item) => item.multiple)) {
      const source = selects[0], target = selects.at(-1);
      if (![...target.options].some((item) => normalize(item.textContent) === 'TITULAR')) {
        const option = [...source.options].find((item) => normalize(item.textContent) === 'TITULAR');
        if (!option) return { ok: false, reason: 'A opção Titular não aparece no filtro.' };
        for (const item of source.options) item.selected = false;
        option.selected = true;
        source.dispatchEvent(new Event('change', { bubbles: true }));
        const left = source.getBoundingClientRect(), right = target.getBoundingClientRect();
        const arrows = [...row.querySelectorAll('button,a,input[type="button"],input[type="image"],img')]
          .filter((item) => visible(item) && item.getBoundingClientRect().left >= left.right && item.getBoundingClientRect().right <= right.left)
          .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        const arrow = arrows.find((item) => item.tagName === 'A' && normalize(item.title) === 'CAMPO MOVER PARA A DIREITA')
          || (arrows.length === 4 ? arrows[1] : null);
        if (!arrow) return { ok: false, reason: 'A seta para selecionar Titular não foi identificada.' };
        arrow.click();
      }
      return target.options.length === 1 && normalize(target.options[0].textContent) === 'TITULAR'
        ? { ok: true } : { ok: false, reason: 'Deixe somente Titular na lista da direita.' };
    }
    if (selects.length === 1 && !selects[0].multiple) {
      const option = [...selects[0].options].find((item) => normalize(item.textContent) === 'TITULAR');
      if (!option) return { ok: false, reason: 'A opção Titular não aparece no filtro.' };
      selects[0].value = option.value;
      selects[0].dispatchEvent(new Event('change', { bubbles: true }));
      return normalize(selects[0].selectedOptions?.[0]?.textContent) === 'TITULAR'
        ? { ok: true } : { ok: false, reason: 'O CAD não confirmou Titular.' };
    }
    const radios = [...row.querySelectorAll('input[type="radio"]')].filter(visible);
    const radio = radios.find((item) => normalize(item.value) === 'TITULAR' || normalize(item.closest('label')?.textContent) === 'TITULAR');
    if (!radio) return { ok: false, reason: 'A opção Titular não foi identificada.' };
    radio.click();
    return radio.checked ? { ok: true } : { ok: false, reason: 'O CAD não confirmou Titular.' };
  }
  if (action === 'columnInventory' || action === 'columns') {
    const listAvailable = [...document.querySelectorAll('ul.sc_ui_fldsel_available')].find(visible);
    const listSelected = [...document.querySelectorAll('ul.sc_ui_fldsel_selected')].find(visible);
    // A grade de envolvidos pode usar qualquer um dos dois layouts de colunas do CAD.
    if (options.grade === 'drugs' || options.grade === 'drogas' || options.grade === 'armas'
        || (options.grade === 'mvi_cad' && listAvailable && listSelected)) {
      const available = listAvailable, selected = listSelected;
      if (!available || !selected) {
        return { ok: false, reason: 'As listas de colunas da base selecionada não apareceram no CAD.' };
      }
      const outside = [...available.querySelectorAll('li')].filter(visible);
      if (action === 'columns') {
        if (outside.length) return { ok: false, reason: `${outside.length} coluna(s) ainda estão à esquerda.` };
        return click('Aplicar');
      }
      if (!outside.length) return { ok: true, count: 0 };
      const target = [...selected.querySelectorAll('li')].find(visible);
      if (!target) return { ok: false, reason: 'A lista de colunas selecionadas está vazia.' };
      const source = outside[0];
      source.scrollIntoView({ block: 'center', inline: 'nearest' });
      const from = source.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      return { ok: true, count: outside.length,
        from: { x: from.left + from.width / 2, y: from.top + from.height / 2 },
        to: { x: to.left + to.width / 2, y: from.top + from.height / 2 } };
    }
    const required = [
      ['Data da Ocorrência', 'Data / Hora da Ocorrência'],
      ['Nº Ocorrência'], ['Cidade'], ['Natureza Geral'], ['Tipificação Geral'], ['Unidade']
    ];
    const hasLabel = (element, names) => names.some((name) => exact(element, name));
    const panels = [...document.querySelectorAll('div,ul,ol,td')].filter((element) => {
      if (!visible(element)) return false;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return /dotted|dashed/.test(`${style.borderLeftStyle} ${style.borderTopStyle}`) && box.width >= 80 && box.height >= 80;
    }).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const left = panels[0]?.getBoundingClientRect();
    if (!left) return { ok: false, reason: 'Não foi possível identificar as áreas de seleção das colunas no CAD.' };
    const labels = [...document.querySelectorAll('li,td,div,span')].filter(visible);
    const free = options.grade === 'drugs' || options.grade === 'mvi_cad';
    const selected = labels.find((element) => (free || required.some((names) => hasLabel(element, names)))
      && element.getBoundingClientRect().left >= left.right - 5 && !element.children.length && normalize(element.textContent));
    if (!selected) return { ok: false, reason: 'A lista de colunas selecionadas à direita não foi identificada.' };
    const outside = labels.filter((element) => !element.children.length && normalize(element.textContent)
      && element.getBoundingClientRect().left >= left.left && element.getBoundingClientRect().right <= left.right
      && element.getBoundingClientRect().top >= left.top && element.getBoundingClientRect().bottom <= left.bottom);
    if (action === 'columnInventory') {
      const source = outside[0];
      if (!source) return { ok: true, count: 0 };
      source.scrollIntoView({ block: 'center', inline: 'nearest' });
      const from = source.getBoundingClientRect();
      const to = selected.getBoundingClientRect();
      return { ok: true, count: outside.length,
        from: { x: from.left + from.width / 2, y: from.top + from.height / 2 },
        to: { x: to.left + to.width / 2, y: from.top + from.height / 2 } };
    }
    const missing = (free ? [] : required).filter((names) => !labels.some((element) => hasLabel(element, names)
      && element.getBoundingClientRect().left >= left.right - 5));
    if (missing.length) return { ok: false, reason: `Estas colunas ainda não estão selecionadas para exportação: ${missing.map((names) => names.join(' / ')).join(', ')}.` };
    if (outside.length) return { ok: false, reason: `${outside.length} coluna(s) ainda estão fora da exportação. Selecione-as no CAD antes de aplicar.` };
    return click('Aplicar');
  }
  if (action === 'xls') {
    const buttons = [...document.querySelectorAll(controls)].filter((element) => visible(element) && exact(element, 'XLS'));
    if (buttons.length === 1) {
      setTimeout(() => buttons[0].click(), 0);
      return { ok: true };
    }
    if (buttons.length > 1) return { ok: false, reason: 'A opção XLS apareceu mais de uma vez no menu.' };
    const items = [...document.querySelectorAll('li,[role="menuitem"]')].filter((element) => visible(element) && exact(element, 'XLS'));
    if (items.length === 1) {
      setTimeout(() => items[0].click(), 0);
      return { ok: true };
    }
    const options = [...document.querySelectorAll('select option')]
      .filter((element) => visible(element.parentElement) && exact(element, 'XLS'));
    if (items.length || options.length !== 1) return { ok: false, reason: `A opção XLS não foi identificada de forma única (${items.length + options.length}).` };
    const target = options[0];
    target.parentElement.value = target.value;
    setTimeout(() => target.parentElement.dispatchEvent(new Event('change', { bubbles: true })), 0);
    return { ok: true };
  }
  return click({ search: 'Pesquisar', filter: 'Filtrar', advancedSearch: 'Pesquisa Avançada', columnMenu: 'Colunas', exportMenu: 'Exportação', download: 'Baixar' }[action] || '');
}
