import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const todayInTyumen = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Yekaterinburg', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());

export function checkSnapshot(snapshot, previous = null, today = todayInTyumen()) {
  if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.apartments) || !snapshot.apartments.length) {
    throw new Error('Снимок Scout пустой или имеет неверный формат.');
  }
  if (snapshot.asOf !== today) throw new Error(`Снимок Scout не за сегодня: ${snapshot.asOf ?? 'дата отсутствует'}.`);
  if (!['count-checked', 'unverified'].includes(snapshot.completeness)) throw new Error('Не указана полнота выгрузки Scout.');
  if (!Number.isInteger(snapshot.sourceCounts?.expositions) || snapshot.sourceCounts.expositions < snapshot.apartments.length ||
      !Number.isInteger(snapshot.sourceCounts?.historyApiRows) || snapshot.sourceCounts.historyApiRows <= 0 ||
      !Number.isInteger(snapshot.sourceCounts?.historyRows) || snapshot.sourceCounts.historyRows <= 0) {
    throw new Error('Снимок Scout не содержит полной экспозиции и непустой истории.');
  }
  const withHistory = snapshot.apartments.filter((apartment) => apartment.history?.length > 1).length;
  if (previous?.total > 0 && snapshot.apartments.length < previous.total * 0.8) {
    throw new Error(`Количество квартир резко сократилось: ${snapshot.apartments.length} вместо ${previous.total}.`);
  }
  if (previous?.withHistory > 0 && withHistory < previous.withHistory * 0.5) {
    throw new Error(`История цен резко сократилась: ${withHistory} вместо ${previous.withHistory}.`);
  }
  return { apartments: snapshot.apartments.length, withHistory, asOf: snapshot.asOf, completeness: snapshot.completeness };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const snapshotFile = resolve(process.argv[2] ?? 'data/snapshot.json');
  const previousFile = resolve(process.argv[3] ?? 'docs/data/meta.json');
  try {
    const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8'));
    let previous = null;
    try { previous = JSON.parse(await readFile(previousFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    console.log(JSON.stringify(checkSnapshot(snapshot, previous)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
