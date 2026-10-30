import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs');
const source = process.env.SCOUT_SNAPSHOT_PATH ? resolve(process.env.SCOUT_SNAPSHOT_PATH) : join(root, 'data', 'snapshot.json');
const snapshot = JSON.parse(await readFile(source, 'utf8'));
if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.apartments)) throw new Error('Неверный формат снимка Scout.');

const detailDir = join(out, 'data', 'detail');
await mkdir(detailDir, { recursive: true });
const fields = ['id', 'sourceId', 'project', 'house', 'district', 'developer', 'apartmentNumber', 'floor', 'rooms', 'areaSqm', 'currentPriceRub', 'startPriceRub', 'changeRub', 'lastChangeDate', 'active'];
const index = [];
const shards = new Map();
const projects = new Set();
const rooms = new Set();
let withHistory = 0;
let active = 0;
for (const apartment of snapshot.apartments) {
  if (!/^[a-f0-9]{24}$/.test(apartment.id)) throw new Error('Неверный ID квартиры в снимке.');
  const historyCount = apartment.history?.length ?? 0;
  index.push([...fields.map((field) => apartment[field] ?? null), historyCount, apartment.history?.at(-1)?.effectiveFrom ?? null]);
  const prefix = apartment.id.slice(0, 2);
  if (!shards.has(prefix)) shards.set(prefix, []);
  shards.get(prefix).push(apartment);
  projects.add(apartment.project);
  if (apartment.rooms) rooms.add(apartment.rooms);
  if (historyCount > 1) withHistory++;
  if (apartment.active) active++;
}

const meta = {
  loaded: true, importedAt: snapshot.importedAt, asOf: snapshot.asOf, completeness: snapshot.completeness,
  error: null, total: index.length, active, withHistory,
  projects: [...projects].sort((a, b) => a.localeCompare(b, 'ru')),
  rooms: [...rooms].sort()
};
await writeFile(join(out, 'data', 'meta.json'), JSON.stringify(meta));
await writeFile(join(out, 'data', 'index.json'), JSON.stringify(index));
for (const [prefix, items] of shards) await writeFile(join(detailDir, `${prefix}.json`), JSON.stringify(items));
for (const name of ['app.js', 'styles.css', 'static-api.js']) await copyFile(join(root, name), join(out, name));
const html = (await readFile(join(root, 'index.html'), 'utf8'))
  .replace('<script type="module" src="app.js"></script>', '<script src="static-api.js"></script>\n  <script type="module" src="app.js"></script>')
  .replace('Локальный просмотр · данные Scout', 'Данные Scout · снимок на дату обновления')
  .replace('Проверяем локальный снимок…', 'Загружаем данные…');
await writeFile(join(out, 'index.html'), html);
await writeFile(join(out, '.nojekyll'), '');
console.log(`Pages: ${index.length} квартир, ${shards.size} частей истории, ${withHistory} с изменениями.`);
