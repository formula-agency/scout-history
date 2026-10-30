import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSnapshot, searchApartments } from './src/scout-data.mjs';

const snapshotPath = process.env.SCOUT_SNAPSHOT_PATH ? resolve(process.env.SCOUT_SNAPSHOT_PATH) : fileURLToPath(new URL('data/snapshot.json', import.meta.url));
const host = process.env.SCOUT_HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4317);
const files = new Map([['/', ['index.html', 'text/html; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']], ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]]);

let snapshot = null;
let byId = new Map();
let snapshotMtime = 0;
let lastSnapshotCheck = 0;
let snapshotLoading = null;
let snapshotError = null;

async function refreshSnapshot(force = false) {
  if (snapshotLoading) return snapshotLoading;
  if (!force && Date.now() - lastSnapshotCheck < 1500) return;
  snapshotLoading = (async () => {
    lastSnapshotCheck = Date.now();
    try {
      const info = await stat(snapshotPath);
      if (!force && info.mtimeMs === snapshotMtime) return;
      const loaded = JSON.parse(await readFile(snapshotPath, 'utf8'));
      if (!Array.isArray(loaded.apartments) || loaded.schemaVersion !== 1) throw new Error('Неверный формат снимка.');
      const nextIndex = new Map(loaded.apartments.map((item) => [item.id, item]));
      snapshot = prepareSnapshot(loaded);
      byId = nextIndex;
      snapshotMtime = info.mtimeMs;
      snapshotError = null;
    } catch (error) {
      if (error.code === 'ENOENT') { snapshot = null; byId = new Map(); snapshotMtime = 0; snapshotError = null; }
      else snapshotError = 'Не удалось прочитать обновлённый снимок; показана последняя исправная версия.';
    }
  })();
  try { await snapshotLoading; } finally { snapshotLoading = null; }
}

await refreshSnapshot(true);

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(JSON.stringify(body));
}

export const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${host}:${port}`);
    if (request.method !== 'GET') return json(response, 405, { error: 'Только чтение.' });
    if (url.pathname.startsWith('/api/')) await refreshSnapshot();
    if (url.pathname === '/api/meta') {
      const all = snapshot?.apartments ?? [];
      return json(response, 200, {
        loaded: Boolean(snapshot), importedAt: snapshot?.importedAt ?? null, asOf: snapshot?.asOf ?? null,
        completeness: snapshot?.completeness ?? null, error: snapshotError, total: all.length,
        active: all.filter((item) => item.active).length,
        withHistory: all.filter((item) => item.history.length > 1).length,
        projects: [...new Set(all.map((item) => item.project))].sort((a, b) => a.localeCompare(b, 'ru')),
        rooms: [...new Set(all.map((item) => item.rooms).filter(Boolean))].sort()
      });
    }
    if (url.pathname === '/api/apartments') {
      const parameters = Object.fromEntries(url.searchParams);
      parameters.q = String(parameters.q ?? '').slice(0, 120);
      return json(response, 200, searchApartments(snapshot ?? { apartments: [] }, parameters));
    }
    if (url.pathname.startsWith('/api/apartments/')) {
      const id = url.pathname.slice('/api/apartments/'.length);
      const apartment = byId.get(id);
      return json(response, apartment ? 200 : 404, apartment ?? { error: 'Квартира не найдена.' });
    }
    const entry = files.get(url.pathname);
    if (!entry) return json(response, 404, { error: 'Не найдено.' });
    const [filename, mime] = entry;
    const content = await readFile(new URL(filename, import.meta.url));
    response.writeHead(200, { 'content-type': mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
    response.end(content);
  } catch (error) { json(response, 500, { error: 'Ошибка просмотра данных.' }); }
});

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, host, () => console.log(`Scout Viewer: http://${host}:${port} (${snapshot ? `${snapshot.apartments.length} квартир` : 'нет снимка'})`));
}
