import { createHash } from 'node:crypto';

const containers = ['results', 'items', 'data', 'expositions', 'history_prices'];
const number = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(String(value).replace(/[\s\u00a0]/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};
const text = (value) => value === null || value === undefined ? '' : String(value).trim();
const first = (object, keys) => keys.map((key) => object?.[key]).find((value) => value !== null && value !== undefined && text(value) !== '') ?? null;
const truthyFlag = (value) => /^(1|true|yes|y)$/i.test(text(value));
const date = (value) => {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return null;
  const day = raw.slice(0, 10);
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day ? null : day;
};

export function unwrapItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') throw new Error('Scout JSON должен содержать массив записей.');
  for (const key of containers) {
    if (payload[key] !== undefined) return unwrapItems(payload[key]);
  }
  throw new Error('Не найден массив results/items/data/expositions/history_prices.');
}

export function completePages(payloads, label) {
  if (!payloads.length) throw new Error(`Нет файла ${label}.`);
  const items = payloads.flatMap(unwrapItems);
  const expected = payloads.map((payload) => number(payload?.count)).filter((value) => value !== null);
  if (expected.length && (new Set(expected).size !== 1 || items.length !== expected[0])) {
    throw new Error(`${label}: выгрузка неполная — получено ${items.length} из ${expected[0]} записей. Добавьте все страницы API.`);
  }
  if (payloads.at(-1)?.next) {
    throw new Error(`${label}: у API есть следующая страница; добавьте её перед импортом.`);
  }
  return items;
}

function price(item) {
  const value = number(first(item, ['price', 'price_full']));
  return value !== null && value > 0 ? Math.round(value) : null;
}

function sourceType(item) {
  if (truthyFlag(first(item, ['is_official', 'official_flg', 'developer_flg']))) return 'official';
  const explicit = text(first(item, ['source_type', 'source_kind'])).toLowerCase();
  if (/official|официал|developer|застрой/.test(explicit)) return 'official';
  if (/aggregator|агрегатор/.test(explicit)) return 'aggregator';
  return 'unknown';
}

function identity(item) {
  const sourceId = text(item.source_id);
  if (!sourceId) return null;
  const area = number(item.square);
  const fields = [sourceId, sourceType(item), text(first(item, ['project_name', 'raw_project', 'project'])).toLowerCase(), text(first(item, ['house_id', 'house_name', 'gp', 'house'])).toLowerCase(), text(item.section).toLowerCase(), text(item.floor).toLowerCase(), area === null ? '' : area.toFixed(2), text(item.rooms_real).toLowerCase()];
  return fields.join('\u001f');
}

function compatible(exposition, historical) {
  if (text(exposition.source_id) !== text(historical.source_id)) return false;
  const checks = [
    [['project_name', 'raw_project'], ['project', 'project_name', 'raw_project']],
    [['house_id'], ['house_id', 'house']],
    [['section'], ['section']], [['floor'], ['floor']], [['rooms_real'], ['rooms_real']]
  ];
  for (const [leftKeys, rightKeys] of checks) {
    const left = first(exposition, leftKeys), right = first(historical, rightKeys);
    if (left !== null && right !== null && text(left).toLowerCase() !== text(right).toLowerCase()) return false;
  }
  if (!exposition.house_id || !first(historical, ['house_id', 'house'])) {
    const left = first(exposition, ['house_name', 'gp']), right = first(historical, ['house_name', 'gp']);
    if (left !== null && right !== null && text(left).toLowerCase() !== text(right).toLowerCase()) return false;
  }
  const leftArea = number(exposition.square), rightArea = number(historical.square);
  if (leftArea !== null && rightArea !== null && Math.abs(leftArea - rightArea) >= 0.005) return false;
  const historicalType = sourceType(historical);
  return historicalType === 'unknown' || historicalType === sourceType(exposition);
}

function historyFor(exposition, historyRows) {
  const points = [];
  for (const row of historyRows) {
    if (!compatible(exposition, row)) continue;
    const nested = row.price_history ? unwrapItems(row.price_history) : [row];
    for (const item of nested) {
      const effectiveFrom = date(item.effective_from);
      const effectiveTo = date(item.effective_to);
      const amount = price(item);
      if (!effectiveFrom || amount === null) continue;
      if (truthyFlag(first(item, ['deleted_flg', 'deleted'])) && !effectiveTo) continue;
      points.push({ effectiveFrom, effectiveTo: effectiveTo === '9999-12-31' ? null : effectiveTo, priceRub: amount, processedAt: text(item.processed_dt) });
    }
  }
  points.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.processedAt.localeCompare(b.processedAt));
  const byDate = new Map(points.map((point) => [point.effectiveFrom, point]));
  const result = [];
  for (const point of [...byDate.values()].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))) {
    if (result.at(-1)?.priceRub !== point.priceRub) result.push({ effectiveFrom: point.effectiveFrom, effectiveTo: point.effectiveTo, priceRub: point.priceRub });
  }
  const current = price(exposition);
  if (current !== null && result.at(-1)?.priceRub !== current) {
    const effectiveFrom = date(exposition.effective_from) ?? date(exposition.processed_dt);
    if (effectiveFrom) result.push({ effectiveFrom, effectiveTo: null, priceRub: current });
  }
  result.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return result.filter((point, index) => index === 0 || point.priceRub !== result[index - 1].priceRub);
}

export function normalizeScout(expositions, historyRows, { importedAt = new Date().toISOString(), asOf = null } = {}) {
  if (!Array.isArray(expositions) || !Array.isArray(historyRows)) throw new Error('Нужны массивы экспозиции и истории.');
  const grouped = new Map();
  for (const item of expositions) {
    if (!item || typeof item !== 'object') continue;
    const key = identity(item);
    if (!key) continue;
    const old = grouped.get(key);
    const order = text(first(item, ['processed_dt', 'effective_from']));
    if (!old || order >= old.order) grouped.set(key, { item, order });
  }
  const groupedBySource = new Map();
  for (const [key, { item }] of grouped) {
    const sourceId = text(item.source_id);
    groupedBySource.set(sourceId, [...(groupedBySource.get(sourceId) ?? []), { key, item }]);
  }
  const historiesByIdentity = new Map();
  let ambiguousHistoryRows = 0;
  for (const row of historyRows) {
    const sourceId = text(row?.source_id);
    if (!sourceId) continue;
    const matches = (groupedBySource.get(sourceId) ?? []).filter(({ item }) => compatible(item, row));
    if (matches.length === 1) {
      const key = matches[0].key;
      historiesByIdentity.set(key, [...(historiesByIdentity.get(key) ?? []), row]);
    } else if (matches.length > 1) ambiguousHistoryRows += 1;
  }
  const apartments = [...grouped].map(([key, { item }]) => {
    const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
    const amount = price(item);
    const area = number(item.square);
    const history = historyFor(item, historiesByIdentity.get(key) ?? []);
    const start = history[0]?.priceRub ?? null;
    const latestChange = history.length > 1 ? history.at(-1) : null;
    const previousPrice = history.length > 1 ? history.at(-2).priceRub : null;
    const deleted = truthyFlag(first(item, ['deleted_flg', 'deleted']));
    const end = date(item.effective_to);
    const active = !deleted && (!end || end === '9999-12-31' || end >= (asOf ?? importedAt.slice(0, 10)));
    const url = text(item.item_url);
    return {
      id, sourceId: text(item.source_id), project: text(first(item, ['project_name', 'raw_project'])) || 'ЖК не указан',
      house: text(first(item, ['house_name', 'gp'])) || null, district: text(item.district_name) || null,
      developer: text(item.developer_name) || null, apartmentNumber: text(item.number) || null,
      commissioning: date(item.commissioning), section: text(item.section) || null,
      floor: number(item.floor), rooms: text(item.rooms_real) || null, areaSqm: area,
      currentPriceRub: amount, startPriceRub: start, changeRub: amount !== null && start !== null ? amount - start : null,
      lastChangeRub: latestChange ? latestChange.priceRub - previousPrice : null,
      lastChangeDate: latestChange?.effectiveFrom ?? null,
      sourceType: sourceType(item), sourceUrl: /^https?:\/\//i.test(url) ? url : null,
      active, effectiveFrom: date(item.effective_from), history
    };
  }).sort((a, b) => a.project.localeCompare(b.project, 'ru') || (a.areaSqm ?? Infinity) - (b.areaSqm ?? Infinity));
  return { schemaVersion: 1, importedAt, asOf, sourceCounts: { expositions: expositions.length, historyRows: historyRows.length, ambiguousHistoryRows }, apartments };
}

export function prepareSnapshot(snapshot) {
  const apartments = snapshot.apartments;
  const hasHistory = (item) => Number(item.history.length > 1);
  const lastDate = (item) => item.lastChangeDate ?? item.history.at(-1)?.effectiveFrom ?? '';
  const byProject = (a, b) => a.project.localeCompare(b.project, 'ru') || (a.areaSqm ?? Infinity) - (b.areaSqm ?? Infinity);
  const sorted = {
    project: [...apartments].sort(byProject),
    recent: [...apartments].sort((a, b) => hasHistory(b) - hasHistory(a) || (lastDate(a) < lastDate(b) ? 1 : lastDate(a) > lastDate(b) ? -1 : 0) || byProject(a, b)),
    price: [...apartments].sort((a, b) => (a.currentPriceRub ?? Infinity) - (b.currentPriceRub ?? Infinity)),
    price_desc: [...apartments].sort((a, b) => (b.currentPriceRub ?? -Infinity) - (a.currentPriceRub ?? -Infinity)),
    drop: [...apartments].sort((a, b) => (a.changeRub ?? Infinity) - (b.changeRub ?? Infinity))
  };
  const search = new Map(apartments.map((item) => [item.id, [item.project, item.house, item.district, item.developer, item.apartmentNumber, item.sourceId, item.id].map(text).join(' ').toLocaleLowerCase('ru')]));
  Object.defineProperty(snapshot, '_index', { value: { sorted, search }, configurable: true });
  return snapshot;
}

export function searchApartments(snapshot, { q = '', project = '', rooms = '', status = 'active', change = '', sort = 'recent', page = 1, pageSize = 18 } = {}) {
  const term = text(q).toLocaleLowerCase('ru');
  const base = snapshot._index?.sorted[sort] ?? snapshot.apartments;
  const selected = base.filter((item) => {
    if (status === 'active' && !item.active || status === 'inactive' && item.active) return false;
    if (project && item.project !== project || rooms && item.rooms !== rooms) return false;
    if (change === 'any' && item.history.length < 2) return false;
    if (change === 'down' && !(item.changeRub < 0)) return false;
    if (change === 'up' && !(item.changeRub > 0)) return false;
    return !term || (snapshot._index?.search.get(item.id) ?? [item.project, item.house, item.district, item.developer, item.apartmentNumber, item.sourceId, item.id].map(text).join(' ').toLocaleLowerCase('ru')).includes(term);
  });
  if (!snapshot._index) {
    if (sort === 'price') selected.sort((a, b) => (a.currentPriceRub ?? Infinity) - (b.currentPriceRub ?? Infinity));
    else if (sort === 'price_desc') selected.sort((a, b) => (b.currentPriceRub ?? -Infinity) - (a.currentPriceRub ?? -Infinity));
    else if (sort === 'drop') selected.sort((a, b) => (a.changeRub ?? Infinity) - (b.changeRub ?? Infinity));
    else if (sort === 'recent') selected.sort((a, b) => Number(b.history.length > 1) - Number(a.history.length > 1) || text(b.lastChangeDate ?? b.history.at(-1)?.effectiveFrom).localeCompare(text(a.lastChangeDate ?? a.history.at(-1)?.effectiveFrom)) || a.project.localeCompare(b.project, 'ru'));
    else selected.sort((a, b) => a.project.localeCompare(b.project, 'ru') || (a.areaSqm ?? Infinity) - (b.areaSqm ?? Infinity));
  }
  const safePageSize = Number.isFinite(Number(pageSize)) ? Math.min(100, Math.max(1, Math.floor(Number(pageSize)))) : 18;
  const safePage = Number.isFinite(Number(page)) ? Math.max(1, Math.floor(Number(page))) : 1;
  return { total: selected.length, page: safePage, pageSize: safePageSize, items: selected.slice((safePage - 1) * safePageSize, safePage * safePageSize).map(({ history, ...summary }) => ({ ...summary, historyCount: history.length })) };
}
