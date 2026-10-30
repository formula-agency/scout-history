import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { completePages, normalizeScout } from '../src/scout-data.mjs';

function argumentsFrom(argv) {
  const options = { expositions: [], history: [], out: 'data/snapshot.json', asOf: null };
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1];
    if (!value || !['--expositions', '--history', '--out', '--as-of'].includes(flag)) {
      throw new Error('Использование: npm run import -- --expositions <page.json> [--expositions <page2.json>] --history <page.json> [--history <page2.json>] [--as-of YYYY-MM-DD] [--out data/snapshot.json]');
    }
    if (flag === '--expositions') options.expositions.push(value);
    else if (flag === '--history') options.history.push(value);
    else if (flag === '--as-of') options.asOf = value;
    else options.out = value;
  }
  if (!options.expositions.length || !options.history.length) throw new Error('Нужны полные выгрузки экспозиций и истории цен Scout.');
  if (options.asOf && !/^\d{4}-\d{2}-\d{2}$/.test(options.asOf)) throw new Error('--as-of: ожидается YYYY-MM-DD.');
  return options;
}

async function load(paths) {
  return Promise.all(paths.map(async (path) => {
    try { return JSON.parse(await readFile(resolve(path), 'utf8')); }
    catch (error) { throw new Error(`${path}: ${error.message}`); }
  }));
}

async function main() {
  const options = argumentsFrom(process.argv.slice(2));
  const expositionPages = await load(options.expositions);
  const historyPages = await load(options.history);
  const expositions = completePages(expositionPages, 'expositions');
  const history = completePages(historyPages, 'history_prices');
  const snapshot = normalizeScout(expositions, history, { asOf: options.asOf });
  snapshot.completeness = expositionPages.every((page) => Number.isInteger(Number(page?.count))) && historyPages.every((page) => Number.isInteger(Number(page?.count))) ? 'count-checked' : 'unverified';
  const destination = resolve(options.out);
  await mkdir(dirname(destination), { recursive: true });
  const temporary = `${destination}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
  await rename(temporary, destination);
  process.stdout.write(`Импортировано ${snapshot.apartments.length} квартир (${snapshot.completeness}). Файл: ${destination}\n`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
