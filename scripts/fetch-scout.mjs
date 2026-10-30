import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeScout, unwrapItems } from '../src/scout-data.mjs';

const apiOrigin = 'https://neopic.site';
const endpoints = {
  expositions: '/ap/api/expositions/',
  history_prices: '/ap/api/history_prices/'
};

export async function fetchPages(name, token, fetcher = fetch, { retain = () => true, concurrency = 1, cacheRoot = null, cacheDate = null } = {}) {
  if (!endpoints[name]) throw new Error('Неизвестный раздел Scout API.');
  const path = endpoints[name];
  let url = new URL(`${path}?page=1&page_size=1000`, apiOrigin);
  const visited = new Set();
  const retained = [];
  let received = 0;
  let pageCount = 0;
  let expected = null;
  let countChecked = true;
  let pageCache = null;
  const safeUrl = (candidate, base) => {
    const next = new URL(candidate, base);
    if (next.hostname === 'neopic.site' && next.protocol === 'http:') next.protocol = 'https:';
    if (next.origin !== apiOrigin || next.pathname !== path) throw new Error(`${name}: ссылка на следующую страницу ведёт вне Scout API.`);
    return next;
  };
  const fetchPage = async (pageUrl) => {
    const pageNumber = Number(pageUrl.searchParams.get('page'));
    const cachePath = pageCache && Number.isInteger(pageNumber) && pageNumber > 1 ? join(pageCache, `page-${pageNumber}.json`) : null;
    if (cachePath) {
      try {
        const payload = JSON.parse(await readFile(cachePath, 'utf8'));
        if (Number(payload?.count) === expected) return { payload, items: unwrapItems(payload) };
      } catch { /* Retry from API if a cached page is missing or incomplete. */ }
    }
    let response;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { response = await fetcher(pageUrl.href, { headers: { Authorization: `Token ${token}` }, redirect: 'manual' }); }
      catch {
        if (attempt === 4) throw new Error(`${name}: сетевая ошибка при загрузке страницы.`);
      }
      if (response?.ok) break;
      if (response && response.status !== 429 && response.status < 500) throw new Error(`${name}: API вернул HTTP ${response.status}.`);
      if (attempt === 4) throw new Error(`${name}: API вернул HTTP ${response?.status ?? 'network-error'} после повторов.`);
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error(`${name}: API вернул некорректный JSON.`); }
    if (cachePath) {
      const temporary = `${cachePath}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(payload), { mode: 0o600 });
      await rename(temporary, cachePath);
    }
    return { payload, items: unwrapItems(payload) };
  };
  const record = ({ payload, items }) => {
    const hasCount = payload && Object.hasOwn(payload, 'count');
    const count = hasCount ? Number(payload.count) : NaN;
    if (Number.isInteger(count)) {
      if (expected !== null && expected !== count) throw new Error(`${name}: общий счётчик API изменился во время загрузки.`);
      expected = count;
    } else countChecked = false;
    received += items.length;
    retained.push(...items.filter(retain));
    pageCount += 1;
    if (pageCount % 100 === 0 || (expected !== null && received === expected)) process.stdout.write(`${name}: ${received}${expected !== null ? ` / ${expected}` : ''}\n`);
  };

  const first = await fetchPage(url);
  record(first);
  if (cacheRoot && Number.isInteger(expected) && cacheDate) {
    pageCache = join(cacheRoot, `${name}-${expected}-${cacheDate}`);
    await mkdir(pageCache, { recursive: true });
  }
  visited.add(url.href);
  const firstNext = first.payload?.next ? safeUrl(first.payload.next, url) : null;
  const numberedPages = Number.isInteger(expected) && first.items.length > 0 && firstNext?.searchParams.get('page') === '2';
  if (numberedPages && concurrency > 1 && expected > received) {
    const totalPages = Math.ceil(expected / first.items.length);
    if (totalPages > 10000) throw new Error(`${name}: превышен предел 10 000 страниц.`);
    let nextPage = 2;
    const workers = Array.from({ length: Math.min(concurrency, totalPages - 1) }, async () => {
      while (nextPage <= totalPages) {
        const page = nextPage++;
        const pageUrl = new URL(url);
        pageUrl.searchParams.set('page', String(page));
        record(await fetchPage(pageUrl));
      }
    });
    await Promise.all(workers);
  } else {
    url = firstNext;
    while (url) {
      if (visited.has(url.href)) throw new Error(`${name}: циклическая ссылка на следующую страницу.`);
      if (pageCount >= 10000) throw new Error(`${name}: превышен предел 10 000 страниц.`);
      visited.add(url.href);
      const page = await fetchPage(url);
      record(page);
      if (page.payload?.next) url = safeUrl(page.payload.next, url);
      else if (expected !== null && expected > received && page.items.length) {
        const pageNumber = Number(url.searchParams.get('page') || 1) + 1;
        url = new URL(`${path}?page=${pageNumber}&page_size=1000`, apiOrigin);
      } else url = null;
    }
  }
  if (expected !== null && received !== expected) throw new Error(`${name}: выгрузка неполная — получено ${received} из ${expected} записей.`);
  if (expected === null && firstNext === null && pageCount === 1) countChecked = false;
  process.stdout.write(`${name}: загружено ${received}, сохранено ${retained.length}\n`);
  return { items: retained, countChecked, received };
}

async function main() {
  const token = process.env.SCOUT_TOKEN || process.env.NEOPIC_TOKEN || process.env.SCOUT_API_TOKEN;
  if (!token) throw new Error('Токен Scout не настроен. Задайте SCOUT_TOKEN в окружении; не добавляйте его в репозиторий.');
  const asOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yekaterinburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const expositions = await fetchPages('expositions', token);
  const sourceIds = new Set(expositions.items.map((item) => String(item.source_id ?? '')).filter(Boolean));
  const cacheRoot = fileURLToPath(new URL('../data/fetch-cache/', import.meta.url));
  const history = await fetchPages('history_prices', token, fetch, { retain: (item) => sourceIds.has(String(item.source_id ?? '')), concurrency: 8, cacheRoot, cacheDate: asOf });
  const snapshot = normalizeScout(expositions.items, history.items, { asOf });
  snapshot.completeness = expositions.countChecked && history.countChecked ? 'count-checked' : 'unverified';
  snapshot.sourceCounts.historyApiRows = history.received;
  const destination = process.env.SCOUT_SNAPSHOT_PATH ? resolve(process.env.SCOUT_SNAPSHOT_PATH) : fileURLToPath(new URL('../data/snapshot.json', import.meta.url));
  await mkdir(dirname(destination), { recursive: true });
  const temporary = `${destination}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
  await rename(temporary, destination);
  process.stdout.write(`Готово: ${snapshot.apartments.length} квартир. Снимок: ${destination}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
