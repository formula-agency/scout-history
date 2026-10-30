(function () {
  const fields = ['id', 'sourceId', 'project', 'house', 'district', 'developer', 'apartmentNumber', 'floor', 'rooms', 'areaSqm', 'currentPriceRub', 'startPriceRub', 'changeRub', 'lastChangeDate', 'active', 'historyCount', 'lastKnownDate'];
  let indexPromise;
  const shardPromises = new Map();
  const load = async (path) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
    return response.json();
  };
  const index = () => {
    indexPromise ??= load('./data/index.json').then((rows) => rows.map((row) => {
      const item = Object.fromEntries(fields.map((field, i) => [field, row[i]]));
      item.search = [item.project, item.house, item.district, item.developer, item.apartmentNumber, item.sourceId, item.id].filter(Boolean).join(' ').toLocaleLowerCase('ru');
      return item;
    })).catch((error) => { indexPromise = null; throw error; });
    return indexPromise;
  };
  const compareProject = (a, b) => a.project.localeCompare(b.project, 'ru') || (a.areaSqm ?? Infinity) - (b.areaSqm ?? Infinity);
  const compare = {
    recent: (a, b) => Number(b.historyCount > 1) - Number(a.historyCount > 1) || (b.lastChangeDate || b.lastKnownDate || '').localeCompare(a.lastChangeDate || a.lastKnownDate || '') || compareProject(a, b),
    price: (a, b) => (a.currentPriceRub ?? Infinity) - (b.currentPriceRub ?? Infinity),
    price_desc: (a, b) => (b.currentPriceRub ?? -Infinity) - (a.currentPriceRub ?? -Infinity),
    drop: (a, b) => (a.changeRub ?? Infinity) - (b.changeRub ?? Infinity),
    project: compareProject
  };
  async function search(params) {
    const all = await index();
    const query = (params.get('q') || '').toLocaleLowerCase('ru');
    const project = params.get('project') || '';
    const rooms = params.get('rooms') || '';
    const change = params.get('change') || '';
    const status = params.get('status') || 'active';
    const sort = params.get('sort') || 'recent';
    const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize')) || 18));
    const page = Math.max(1, Number(params.get('page')) || 1);
    const matches = all.filter((item) => {
      if (status === 'active' && !item.active || status === 'inactive' && item.active) return false;
      if (project && item.project !== project || rooms && item.rooms !== rooms) return false;
      if (change === 'any' && item.historyCount < 2) return false;
      if (change === 'down' && !(item.changeRub < 0)) return false;
      if (change === 'up' && !(item.changeRub > 0)) return false;
      return !query || item.search.includes(query);
    });
    matches.sort(compare[sort] || compare.recent);
    return { total: matches.length, page, pageSize, items: matches.slice((page - 1) * pageSize, page * pageSize) };
  }
  async function detail(id) {
    if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('Неверный ID квартиры.');
    const prefix = id.slice(0, 2);
    if (!shardPromises.has(prefix)) {
      shardPromises.set(prefix, load(`./data/detail/${prefix}.json`).catch((error) => { shardPromises.delete(prefix); throw error; }));
    }
    const item = (await shardPromises.get(prefix)).find((entry) => entry.id === id);
    if (!item) throw new Error('Квартира не найдена.');
    return item;
  }
  window.scoutStaticApi = async (path) => {
    const url = new URL(path, location.origin);
    if (url.pathname === '/api/meta') return load('./data/meta.json');
    if (url.pathname === '/api/apartments') return search(url.searchParams);
    if (url.pathname.startsWith('/api/apartments/')) return detail(decodeURIComponent(url.pathname.slice('/api/apartments/'.length)));
    throw new Error('Неизвестный запрос.');
  };
})();
