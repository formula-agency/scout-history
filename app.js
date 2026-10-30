const $ = (selector) => document.querySelector(selector);
const state = { page: 1, selectedId: null, items: [], queryVersion: 0, detailVersion: 0, timer: null, importedAt: null };
const rub = (value) => value === null || value === undefined ? '—' : `${Math.round(value).toLocaleString('ru-RU')} ₽`;
const signedRub = (value) => value === null || value === undefined ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${rub(Math.abs(value))}`;
const day = (value) => value ? new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString('ru-RU', { timeZone: 'UTC' }) : '—';
const shortDay = (value) => value ? new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
const compactRub = (value) => `${(value / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`;
const element = (tag, className = '', text = null) => {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== null) result.textContent = text;
  return result;
};
const add = (parent, ...children) => children.forEach((child) => parent.append(child));
const roomLabel = (room) => {
  if (!room) return 'Комнатность не указана';
  if (/^(ст|студ|studio|ct|c|s)$/i.test(room)) return 'Студия';
  if (/^\d+K$/i.test(room)) return `${room.slice(0, -1)}-комн.`;
  if (/^\d+E$/i.test(room)) return `Евро-${room.slice(0, -1)}`;
  return String(room);
};
const changeClass = (value) => value < 0 ? 'down' : value > 0 ? 'up' : '';

async function api(path) {
  if (window.scoutStaticApi) return window.scoutStaticApi(path);
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function showNotice(message) {
  $('#notice').hidden = !message;
  $('#notice').textContent = message || '';
}

function setOptions(select, values, label) {
  const previous = select.value;
  select.replaceChildren();
  const all = element('option', '', label); all.value = ''; select.append(all);
  for (const value of values) {
    const option = element('option', '', select.id === 'rooms' ? roomLabel(value) : value);
    option.value = value;
    select.append(option);
  }
  select.value = values.includes(previous) ? previous : '';
}

function renderMeta(meta) {
  state.importedAt = meta.importedAt;
  $('#total-stat').textContent = meta.total.toLocaleString('ru-RU');
  $('#history-stat').textContent = meta.withHistory.toLocaleString('ru-RU');
  setOptions($('#project'), meta.projects, 'Все ЖК');
  setOptions($('#rooms'), meta.rooms, 'Любая');
  if (!meta.loaded) {
    $('#source-status').textContent = 'Снимок Scout ещё не загружен';
    showNotice('Данные ещё не загружены. Запустите «Открыть Scout.cmd» из папки проекта; для обновления данных используйте npm run fetch:catalog.');
  } else {
    $('#source-status').textContent = `Снимок от ${shortDay(meta.asOf || meta.importedAt)}${meta.completeness === 'unverified' ? ' · полнота списка не подтверждена Scout' : ''}`;
    showNotice(meta.error || '');
  }
}

function currentFilters() {
  return {
    q: $('#search').value.trim(), project: $('#project').value, rooms: $('#rooms').value,
    change: $('#change').value, sort: $('#sort').value, status: 'all',
    page: String(state.page), pageSize: window.innerWidth <= 600 ? '10' : '18'
  };
}

function renderList(result) {
  state.items = result.items;
  $('#count').textContent = `${result.total.toLocaleString('ru-RU')} найдено`;
  $('#page').textContent = `${result.page} / ${Math.max(1, Math.ceil(result.total / result.pageSize))}`;
  $('#prev').disabled = result.page <= 1;
  $('#next').disabled = result.page * result.pageSize >= result.total;
  const list = $('#apartments'); list.replaceChildren();
  if (!result.items.length) {
    list.append(element('div', 'empty', 'По этим условиям квартир нет. Попробуйте другой ЖК или сбросьте фильтры.'));
    return;
  }
  for (const item of result.items) {
    const button = element('button', `apartment${item.id === state.selectedId ? ' selected' : ''}`);
    button.type = 'button';
    button.setAttribute('aria-pressed', item.id === state.selectedId ? 'true' : 'false');
    const top = element('div', 'apt-top');
    add(top, element('span', 'apt-name', item.project), element('span', 'apt-price', rub(item.currentPriceRub)));
    const address = item.house || item.district || item.developer || 'Адрес не указан';
    const tags = element('div', 'apt-tags');
    for (const value of [roomLabel(item.rooms), item.areaSqm !== null ? `${item.areaSqm.toLocaleString('ru-RU')} м²` : null, item.floor !== null ? `${item.floor} этаж` : null].filter(Boolean)) {
      tags.append(element('span', 'apt-tag', value));
    }
    const foot = element('div', 'apt-foot');
    const historyText = item.historyCount > 1 ? `${item.historyCount} ценовых точек` : 'Одна известная цена';
    const totalChange = item.historyCount > 1 ? signedRub(item.changeRub) : 'Без истории изменений';
    add(foot, element('span', '', historyText), element('span', `change-badge ${changeClass(item.changeRub)}`, totalChange));
    add(button, top, element('div', 'apt-address', address), tags, foot);
    button.addEventListener('click', () => select(item.id, true));
    list.append(button);
  }
}

function svgElement(tag, attributes = {}, content = null) {
  const result = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, String(value));
  if (content !== null) result.textContent = content;
  return result;
}

function renderChart(points) {
  const wrap = element('section', 'chart-wrap');
  const heading = element('div', 'section-head');
  add(heading, element('h3', '', 'Как менялась цена'), element('span', '', `${points.length} ценовых точек`));
  wrap.append(heading);
  if (points.length < 2) {
    wrap.append(element('div', 'detail-empty', 'В Scout пока есть только одна известная цена этой квартиры. Изменения появятся здесь, когда источник их зафиксирует.'));
    return wrap;
  }
  const svg = svgElement('svg', { viewBox: '0 0 680 250', class: 'chart', role: 'img', 'aria-label': 'График истории цены' });
  const values = points.map((point) => point.priceRub);
  const min = Math.min(...values), max = Math.max(...values), spread = Math.max(1, max - min);
  const x = (index) => 74 + index * (570 / Math.max(1, points.length - 1));
  const y = (value) => 181 - ((value - min) / spread) * 125;
  for (const [value, ordinate] of [[max, 56], [(max + min) / 2, 118.5], [min, 181]]) {
    svg.append(svgElement('line', { x1: 74, y1: ordinate, x2: 644, y2: ordinate, class: 'grid' }));
    svg.append(svgElement('text', { x: 65, y: ordinate + 4, 'text-anchor': 'end' }, compactRub(value)));
  }
  const coordinates = points.map((point, index) => `${x(index)},${y(point.priceRub)}`);
  svg.append(svgElement('polygon', { points: `74,181 ${coordinates.join(' ')} 644,181`, class: 'area' }));
  svg.append(svgElement('polyline', { points: coordinates.join(' '), class: 'line' }));
  points.forEach((point, index) => {
    const circle = svgElement('circle', { cx: x(index), cy: y(point.priceRub), r: 5 });
    circle.append(svgElement('title', {}, `${day(point.effectiveFrom)} — ${rub(point.priceRub)}`));
    svg.append(circle);
  });
  svg.append(svgElement('text', { x: 74, y: 221 }, day(points[0].effectiveFrom)));
  svg.append(svgElement('text', { x: 644, y: 221, 'text-anchor': 'end' }, day(points.at(-1).effectiveFrom)));
  wrap.append(svg);
  return wrap;
}

function renderHistory(points) {
  const wrap = element('section', 'history');
  const heading = element('div', 'section-head');
  add(heading, element('h3', '', 'История цен'), element('span', '', 'От первой известной цены к текущей'));
  wrap.append(heading);
  if (!points.length) { wrap.append(element('p', 'detail-empty', 'История цен не найдена.')); return wrap; }
  const scroll = element('div', 'history-table-wrap');
  const table = element('table');
  const head = element('thead'), headRow = element('tr');
  for (const label of ['Дата', 'Цена', 'Изменение']) headRow.append(element('th', '', label));
  head.append(headRow); table.append(head);
  const body = element('tbody');
  [...points].reverse().forEach((point, index) => {
    const previous = points[points.length - 2 - index];
    const delta = previous ? point.priceRub - previous.priceRub : null;
    const row = element('tr');
    add(row, element('td', '', day(point.effectiveFrom)), element('td', '', rub(point.priceRub)), element('td', delta === null ? '' : `delta-${changeClass(delta)}`, delta === null ? 'Первая цена' : signedRub(delta)));
    body.append(row);
  });
  table.append(body); scroll.append(table); wrap.append(scroll);
  return wrap;
}

function renderDetail(item) {
  const panel = $('#detail'); panel.replaceChildren();
  const back = element('button', 'back-to-list', '← К списку'); back.type = 'button';
  back.addEventListener('click', () => $('.list-panel').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  panel.append(back);
  const header = element('div', 'detail-header');
  const heading = element('div');
  const subtitle = [item.house, item.district, item.developer].filter(Boolean).join(' · ') || 'Адрес не указан';
  add(heading, element('span', 'detail-kicker', [roomLabel(item.rooms), item.areaSqm !== null ? `${item.areaSqm.toLocaleString('ru-RU')} м²` : null].filter(Boolean).join(' · ')), element('h2', '', item.project), element('p', 'detail-subtitle', subtitle));
  add(header, heading, element('span', `status-pill${item.active ? '' : ' inactive'}`, item.active ? 'В продаже' : 'Неактивна'));
  panel.append(header);
  const price = element('div', 'price-hero');
  const priceMain = element('div');
  add(priceMain, element('span', 'price-hero-label', 'Текущая цена'), element('strong', '', rub(item.currentPriceRub)));
  const priceSide = element('div', 'price-hero-side');
  add(priceSide, element('span', '', 'От первой известной цены'), element('strong', '', item.history.length > 1 ? signedRub(item.changeRub) : 'Пока без изменений'));
  add(price, priceMain, priceSide); panel.append(price);
  const facts = element('div', 'fact-row');
  const values = [
    ['Первая цена', rub(item.startPriceRub)],
    ['Последнее изменение', item.history.length > 1 ? shortDay(item.lastChangeDate || item.history.at(-1)?.effectiveFrom) : 'Не зафиксировано'],
    ['Этаж', item.floor !== null ? `${item.floor} этаж` : 'Не указан'],
    ['Квартира', item.apartmentNumber || 'Номер не указан']
  ];
  for (const [label, value] of values) {
    const fact = element('div', 'fact'); add(fact, element('span', '', label), element('strong', '', value)); facts.append(fact);
  }
  panel.append(facts, renderChart(item.history), renderHistory(item.history));
  const actions = element('div', 'detail-actions');
  if (item.sourceUrl) {
    const link = element('a', 'source-link', 'Открыть объявление ↗');
    link.href = item.sourceUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; actions.append(link);
  }
  actions.append(element('span', 'detail-id', `Scout ID: ${item.sourceId}`));
  panel.append(actions);
}

async function select(id, scroll = false) {
  state.selectedId = id;
  const version = ++state.detailVersion;
  document.querySelectorAll('.apartment').forEach((button, index) => {
    const selected = state.items[index]?.id === id;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  try {
    const item = await api(`/api/apartments/${encodeURIComponent(id)}`);
    if (version !== state.detailVersion) return;
    renderDetail(item);
    if (scroll && window.innerWidth <= 800) $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch {
    if (version === state.detailVersion) $('#detail').replaceChildren(element('div', 'detail-empty', 'Не удалось открыть историю этой квартиры. Попробуйте выбрать её ещё раз.'));
  }
}

async function refresh() {
  const version = ++state.queryVersion;
  try {
    const result = await api(`/api/apartments?${new URLSearchParams(currentFilters())}`);
    if (version !== state.queryVersion) return;
    renderList(result);
    if (!result.items.some((item) => item.id === state.selectedId)) {
      state.selectedId = null;
      if (result.items.length) await select(result.items[0].id);
      else $('#detail').replaceChildren(element('div', 'detail-empty', 'По текущим фильтрам квартир нет. Измените условия поиска.'));
    }
  } catch {
    if (version === state.queryVersion) {
      $('#apartments').replaceChildren(element('div', 'empty', 'Не удалось загрузить список квартир. Обновите страницу и попробуйте ещё раз.'));
      $('#count').textContent = 'Ошибка загрузки';
    }
  }
}

for (const name of ['project', 'rooms', 'change', 'sort']) {
  $(`#${name}`).addEventListener('change', () => { state.page = 1; refresh(); });
}
$('#search').addEventListener('input', () => {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => { state.page = 1; refresh(); }, 220);
});
$('#reset').addEventListener('click', () => {
  $('#search').value = ''; $('#project').value = ''; $('#rooms').value = ''; $('#change').value = ''; $('#sort').value = 'recent';
  state.page = 1; refresh();
});
$('#prev').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); refresh(); });
$('#next').addEventListener('click', () => { state.page += 1; refresh(); });

async function boot() {
  if (location.protocol === 'file:') {
    $('#source-status').textContent = 'Нужен локальный сервер';
    $('#apartments').replaceChildren(element('div', 'empty', 'Данные не открываются через файл. Запустите «Открыть Scout.cmd» из папки проекта.'));
    $('#count').textContent = 'Нет соединения';
    showNotice('Вы открыли index.html как файл. Для просмотра данных запустите «Открыть Scout.cmd» и используйте адрес http://127.0.0.1:4317.');
    return;
  }
  try { renderMeta(await api('/api/meta')); await refresh(); }
  catch {
    $('#source-status').textContent = 'Нет соединения с локальным сервером';
    $('#count').textContent = 'Ошибка загрузки';
    showNotice(window.scoutStaticApi ? 'Не удалось загрузить данные сайта. Обновите страницу и попробуйте ещё раз.' : 'Не удалось подключиться к локальному серверу. Запустите «Открыть Scout.cmd» из папки проекта.');
  }
}

await boot();
if (location.protocol !== 'file:' && !window.scoutStaticApi) setInterval(async () => {
  try {
    const meta = await api('/api/meta');
    if (meta.importedAt !== state.importedAt) { renderMeta(meta); state.page = 1; await refresh(); }
  } catch { /* The current snapshot remains visible during a temporary server error. */ }
}, 30000);
