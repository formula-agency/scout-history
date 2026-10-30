import test from 'node:test';
import assert from 'node:assert/strict';
import { completePages, normalizeScout, prepareSnapshot, searchApartments } from '../src/scout-data.mjs';

const expositions = [
  { source_id: '101', project_name: 'ЖК Лес', house_id: '1', section: 'А', floor: 3, square: 33.4, rooms_real: 1, price: 5_000_000, effective_from: '2026-10-01', effective_to: '9999-12-31', item_url: 'https://example.test/101', district_name: 'Зарека', developer_name: 'Девелопер', number: '110' },
  { source_id: '102', project_name: 'ЖК Лес', house_id: '1', section: 'А', floor: 4, square: 33.4, rooms_real: 1, price: 4_500_000, effective_from: '2026-09-01', deleted_flg: true },
  { source_id: '103', project_name: 'ЖК Поле', house_id: '2', section: 'Б', floor: 9, square: 40, rooms_real: 2, price: 6_100_000, effective_from: '2026-10-01' }
];
const history = [
  { source_id: '101', house_id: '1', floor: 3, square: 33.4, effective_from: '2026-08-01', effective_to: '2026-09-01', price: 4_700_000 },
  { source_id: '101', house_id: '1', floor: 3, square: 33.4, effective_from: '2026-09-01', effective_to: '2026-10-01', price: 4_700_000 },
  { source_id: '101', house_id: '1', floor: 3, square: 33.4, effective_from: '2026-10-01', effective_to: '9999-12-31', price: 5_000_000 },
  { source_id: '101', house_id: '2', floor: 9, square: 40, effective_from: '2026-07-01', price: 1_000_000 }
];

test('rejects missing API pages', () => {
  assert.throws(() => completePages([{ count: 3, results: [expositions[0]] }], 'expositions'), /неполная/);
  assert.throws(() => completePages([{ results: [expositions[0]], next: 'page-2' }], 'expositions'), /следующая страница/);
  assert.equal(completePages([{ count: 3, results: expositions }], 'expositions').length, 3);
});

test('imports all flats and keeps price histories separate', () => {
  const snapshot = normalizeScout(expositions, history, { importedAt: '2026-10-29T10:00:00.000Z' });
  assert.equal(snapshot.apartments.length, 3);
  const first = snapshot.apartments.find((item) => item.sourceId === '101');
  assert.deepEqual(first.history.map((item) => item.priceRub), [4_700_000, 5_000_000]);
  assert.equal(first.startPriceRub, 4_700_000);
  assert.equal(first.changeRub, 300_000);
  assert.equal(first.district, 'Зарека');
  assert.equal(first.developer, 'Девелопер');
  assert.equal(first.apartmentNumber, '110');
  assert.equal(snapshot.apartments.find((item) => item.sourceId === '102').active, false);
});

test('filters and paginates apartment list', () => {
  const snapshot = normalizeScout(expositions, history, { importedAt: '2026-10-29T10:00:00.000Z' });
  assert.equal(searchApartments(snapshot, {}).total, 2);
  assert.equal(searchApartments(snapshot, { status: 'all', project: 'ЖК Лес' }).total, 2);
  assert.equal(searchApartments(snapshot, { status: 'inactive' }).items[0].sourceId, '102');
  assert.equal(searchApartments(snapshot, { status: 'all', pageSize: 1, page: 2 }).items.length, 1);
  assert.equal(searchApartments(snapshot, { q: '103' }).items[0].sourceId, '103');
  assert.equal(searchApartments(snapshot, { q: 'Зарека' }).items[0].sourceId, '101');
  assert.equal(searchApartments(snapshot, { change: 'any' }).total, 1);
  assert.equal(searchApartments(snapshot, { change: 'up' }).total, 1);
});

test('does not attach ambiguous history to multiple flats', () => {
  const sameSource = [
    { source_id: 'repeat', project_name: 'ЖК Лес', floor: 2, square: 30, price: 4_000_000 },
    { source_id: 'repeat', project_name: 'ЖК Лес', floor: 3, square: 31, price: 4_100_000 }
  ];
  const snapshot = normalizeScout(sameSource, [{ source_id: 'repeat', effective_from: '2026-01-01', price: 2_000_000 }]);
  assert.equal(snapshot.apartments.length, 2);
  assert.equal(snapshot.sourceCounts.ambiguousHistoryRows, 1);
  assert.ok(snapshot.apartments.every((item) => item.history.every((point) => point.priceRub !== 2_000_000)));
});

test('prepared search index preserves filters and result order', () => {
  const snapshot = normalizeScout(expositions, history, { importedAt: '2026-10-29T10:00:00.000Z' });
  const before = searchApartments(snapshot, { sort: 'recent', change: 'any', q: 'лес' }).items.map((item) => item.id);
  prepareSnapshot(snapshot);
  const after = searchApartments(snapshot, { sort: 'recent', change: 'any', q: 'лес' }).items.map((item) => item.id);
  assert.deepEqual(after, before);
  assert.equal(Object.keys(snapshot).includes('_index'), false);
});
