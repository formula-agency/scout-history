import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSnapshot } from '../scripts/check-snapshot.mjs';

const current = {
  schemaVersion: 1, asOf: '2026-12-08', completeness: 'count-checked',
  sourceCounts: { expositions: 3, historyApiRows: 10, historyRows: 7 },
  apartments: [{ history: [{}, {}] }, { history: [{}] }, { history: [{}, {}] }]
};

test('accepts a current, nonempty snapshot with preserved coverage', () => {
  assert.deepEqual(checkSnapshot(current, { total: 3, withHistory: 2 }, '2026-12-08'),
    { apartments: 3, withHistory: 2, asOf: '2026-12-08', completeness: 'count-checked' });
});

test('blocks stale, empty and sharply incomplete data before publication', () => {
  assert.throws(() => checkSnapshot({ ...current, asOf: '2026-12-07' }, null, '2026-12-08'), /не за сегодня/);
  assert.throws(() => checkSnapshot({ ...current, apartments: [] }, null, '2026-12-08'), /пустой/);
  assert.throws(() => checkSnapshot(current, { total: 10 }, '2026-12-08'), /резко сократилось/);
  assert.throws(() => checkSnapshot(current, { withHistory: 5 }, '2026-12-08'), /История цен/);
  assert.throws(() => checkSnapshot({ ...current, sourceCounts: { ...current.sourceCounts, historyRows: 0 } }, null, '2026-12-08'), /непустой истории/);
});
