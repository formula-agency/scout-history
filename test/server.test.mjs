import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('serves only public API and static viewer files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scout-viewer-test-'));
  const path = join(dir, 'snapshot.json');
  await writeFile(path, JSON.stringify({ schemaVersion: 1, importedAt: '2026-10-29T10:00:00Z', completeness: 'count-checked', apartments: [{ id: 'flat-1', sourceId: '101', project: 'ЖК Лес', rooms: '1', areaSqm: 33.4, currentPriceRub: 5_000_000, changeRub: 100_000, active: true, history: [] }] }));
  process.env.SCOUT_SNAPSHOT_PATH = path;
  const { server } = await import(`../server.mjs?test=${Date.now()}`);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const meta = await (await fetch(`${base}/api/meta`)).json();
    assert.equal(meta.total, 1);
    const list = await (await fetch(`${base}/api/apartments`)).json();
    assert.equal(list.items[0].sourceId, '101');
    const detail = await (await fetch(`${base}/api/apartments/flat-1`)).json();
    assert.deepEqual(detail.history, []);
    assert.equal((await fetch(`${base}/data/snapshot.json`)).status, 404);
    assert.equal((await fetch(`${base}/.env`)).status, 404);
    assert.equal((await fetch(`${base}/`)).status, 200);
    await writeFile(path, JSON.stringify({ schemaVersion: 1, importedAt: '2026-10-30T10:00:00Z', apartments: [
      { id: 'flat-1', sourceId: '101', project: 'ЖК Лес', rooms: '1', areaSqm: 33.4, currentPriceRub: 5_100_000, changeRub: 200_000, active: true, history: [] },
      { id: 'flat-2', sourceId: '102', project: 'ЖК Лес', rooms: '2', areaSqm: 42, currentPriceRub: 6_000_000, changeRub: 0, active: true, history: [] }
    ] }));
    await new Promise((resolve) => setTimeout(resolve, 1550));
    assert.equal((await (await fetch(`${base}/api/meta`)).json()).total, 2);
    assert.equal((await (await fetch(`${base}/api/apartments/flat-2`)).json()).currentPriceRub, 6_000_000);
    await writeFile(path, '{bad json');
    await new Promise((resolve) => setTimeout(resolve, 1550));
    const afterBadUpdate = await (await fetch(`${base}/api/meta`)).json();
    assert.equal(afterBadUpdate.total, 2);
    assert.match(afterBadUpdate.error, /последняя исправная версия/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
    delete process.env.SCOUT_SNAPSHOT_PATH;
  }
});
