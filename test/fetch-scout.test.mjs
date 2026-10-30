import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchPages } from '../scripts/fetch-scout.mjs';

const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('fetches every paginated Scout row without sending token to other hosts', async () => {
  const urls = [];
  const fetcher = async (url, options) => {
    urls.push(url);
    assert.equal(options.headers.Authorization, 'Token test-secret');
    assert.equal(new URL(url).origin, 'https://neopic.site');
    return url.includes('page=2') ? response({ count: 2, next: null, results: [{ source_id: '2' }] }) : response({ count: 2, next: '?page=2&page_size=1000', results: [{ source_id: '1' }] });
  };
  const result = await fetchPages('expositions', 'test-secret', fetcher);
  assert.deepEqual(result.items.map((item) => item.source_id), ['1', '2']);
  assert.equal(result.countChecked, true);
  assert.equal(urls.length, 2);
});

test('rejects incomplete pages and API errors', async () => {
  await assert.rejects(() => fetchPages('expositions', 'secret', async (url) => response({ count: 2, results: url.includes('page=2') ? [] : [{ source_id: '1' }] })), /неполная/);
  await assert.rejects(() => fetchPages('expositions', 'secret', async () => response({}, 401)), /HTTP 401/);
  await assert.rejects(() => fetchPages('expositions', 'secret', async () => response({ results: [], next: 'https://other.test/steal' })), /вне Scout API/);
});

test('upgrades Scout HTTP pagination links and fetches numbered pages concurrently', async () => {
  const seen = [];
  const fetcher = async (url) => {
    seen.push(url);
    const page = Number(new URL(url).searchParams.get('page'));
    assert.equal(new URL(url).protocol, 'https:');
    return response({ count: 3, next: page < 3 ? `http://neopic.site/ap/api/history_prices/?page=${page + 1}&page_size=1000` : null, results: [{ source_id: String(page) }] });
  };
  const result = await fetchPages('history_prices', 'secret', fetcher, { concurrency: 3, retain: (item) => item.source_id !== '2' });
  assert.equal(result.received, 3);
  assert.deepEqual(result.items.map((item) => item.source_id).sort(), ['1', '3']);
  assert.equal(seen.length, 3);
});

test('resumes same-day pages from local cache without exposing the token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scout-page-cache-'));
  let calls = 0;
  const fetcher = async (url) => {
    calls += 1;
    const page = Number(new URL(url).searchParams.get('page'));
    return response({ count: 3, next: page < 3 ? `?page=${page + 1}` : null, results: [{ source_id: String(page) }] });
  };
  try {
    await fetchPages('history_prices', 'secret', fetcher, { concurrency: 2, cacheRoot: dir, cacheDate: '2026-10-30' });
    assert.equal(calls, 3);
    const result = await fetchPages('history_prices', 'secret', fetcher, { concurrency: 2, cacheRoot: dir, cacheDate: '2026-10-30' });
    assert.equal(calls, 4);
    assert.equal(result.received, 3);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
