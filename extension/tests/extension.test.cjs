const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname, '..', name + '.js'), 'utf8');
const reply = data => ({ ok: true, json: async () => data });
const item = name => ({ key: 'movie:' + name, titles: [name], latin: [name], year: 2020 });

function worker(fetch, data = {}, helperUrl = 'http://helper.test:8775') {
  const noop = { addListener() {} };
  const local = {
    get: async keys => keys === null ? { ...data } : Object.fromEntries(
      [keys].flat().filter(k => k in data).map(k => [k, data[k]])),
    set: async values => Object.assign(data, values),
    remove: async keys => keys.forEach(k => delete data[k]),
  };
  const chrome = {
    action: { onClicked: noop }, runtime: { onInstalled: noop, onMessage: noop },
    storage: { local, sync: { get: async () => ({ apiKey: 'test', helperUrl }) } },
  };
  const ctx = vm.createContext({ chrome, fetch, URLSearchParams, AbortSignal, console, importScripts() {} });
  vm.runInContext(source('background'), ctx);
  return ctx;
}

test('two tabs share the health probe and overlapping title lookup', async () => {
  let probes = 0, queries = 0;
  const w = worker(async url => {
    if (url.endsWith('/health')) { probes++; return reply({}); }
    queries++;
    return reply({ items: [{ rating: 8 }] });
  });
  const [a, b] = await Promise.all([w.helper(), w.helper()]);
  assert.ok(a);
  assert.equal(a, b);
  const results = await Promise.all([w.ratings([item('a')]), w.ratings([item('a')])]);
  assert.equal(probes, 1);
  assert.equal(queries, 1);
  for (const result of results) assert.equal(result['movie:a'].rating, 8);
});

test('one failed fallback preserves local and later results without caching the error', async () => {
  const data = {};
  const w = worker(async url => {
    if (url.endsWith('/health')) return reply({});
    if (url.endsWith('/lookup')) return reply({ items: [{ rating: 8 }, null, null] });
    if (new URL(url).searchParams.get('t') === 'b') throw Error('offline');
    return reply({ Response: 'True', Year: '2020', imdbRating: '7.5' });
  }, data);
  const r = await w.ratings(['a', 'b', 'c'].map(item));
  assert.equal(r['movie:a'].rating, 8);
  assert.equal(r['movie:b'], null);
  assert.equal(r['movie:c'].rating, 7.5);
  assert.equal(data['r:movie:a'].rating, 8);
  assert.equal(data['r:movie:b'], undefined);
});

test('three names cost four requests on a miss, even with overlapping searches', async () => {
  let calls = 0;
  const w = worker(async () => { calls++; return reply({ Response: 'False', Error: 'Movie not found!' }); });
  const query = { latin: ['A', 'a', 'B', 'C'], year: 2020 };
  await Promise.all([w.omdbFind(query), w.omdbFind(query)]);
  assert.equal(calls, 4);
});

test('pruning respects source lifetimes and leaves filters untouched', async () => {
  const t = Date.now() - 2 * 86400000;
  const data = { yearMin: 1999, 'r:old': { t }, 'r:movie:a': { t, rating: 8, src: 'Helper' },
    'r:series:b': { t, rating: 7, src: 'OMDb' }, 'r:movie:c': { t, rating: null } };
  const w = worker(null, data);
  await w.pruneCache();
  assert.deepEqual(Object.keys(data).sort(), ['lastSweep', 'r:series:b', 'yearMin']);
});

function page(extra = {}) {
  const ctx = vm.createContext({ crypto: require('node:crypto'), IntersectionObserver: class {}, URL, btoa, ...extra });
  vm.runInContext(source('content').split('Promise.all([')[0], ctx);
  return ctx;
}

test('movie and series with matching names and years stay separate', () => {
  const c = page();
  assert.notEqual(c.parseTitle('Example [2020]').key, c.parseTitle('Example / Сезон: 1 [2020]').key);
});

for (const valid of [true, false]) test('one add after lost reply, valid torrent = ' + valid, async () => {
  const sent = [];
  let button, requests = 0;
  const c = page({
    document: { createElement: () => {
      const el = { classList: { toggle() {}, remove() {} }, after() {} };
      button ||= el;
      return el;
    } },
    fetch: async () => {
      requests++;
      return { ok: valid, arrayBuffer: async () => Uint8Array.of(100).buffer,
        text: async () => '<a href="magnet:?xt=urn:btih:test">' };
    },
    chrome: { runtime: { sendMessage(msg, done) { sent.push(msg); done(null); } } },
  });
  c.rowSendButton({ a: { href: 'https://example.org/?t=12', after() {} }, p: { series: false } });
  await button.onclick({ preventDefault() {}, stopPropagation() {}, shiftKey: true });
  assert.equal(requests, valid ? 1 : 2);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'TV');
  assert.ok(valid ? sent[0].torrent : sent[0].magnet);
});

test('scan handles direct and nested links once and ignores disconnected nodes', () => {
  const c = page();
  const link = { nodeType: 1, isConnected: true, matches: () => true };
  const group = { ...link, matches: () => false, childElementCount: 2, querySelectorAll: () => [link, other] };
  const other = { ...link };
  let seen;
  c.scan = links => { seen = [...links]; };
  c.scanAdded([{ addedNodes: [link, group, { ...link, isConnected: false }, { nodeType: 3 }] }]);
  assert.deepEqual(seen, [link, other]);
});

test('fold and reopen filters without clearing their inputs', () => {
  const controls = {}, inputs = [{}, {}, {}];
  let collapsed = false;
  const box = { classList: { toggle: () => collapsed = !collapsed }, querySelectorAll: () => inputs,
    querySelector: k => controls[k] ||= { setAttribute(name, value) { this[name] = value; } } };
  const c = page({ document: { createElement: () => box, body: { append() {} } } });
  c.addFilterBox();
  inputs[0].value = '1999';
  const fold = controls['.rt-fold'];
  fold.onclick();
  assert.equal(fold['aria-expanded'], 'false');
  fold.onclick();
  assert.equal(fold['aria-expanded'], 'true');
  assert.equal(inputs[0].value, '1999');
});

test('sort once per click, preserve unrelated rows and restore page order', () => {
  const parent = { children: [] };
  function node(id) {
    return { id, parentNode: parent, classList: { toggle() {} }, replaceWith(n) {
      parent.children[parent.children.indexOf(this)] = n;
    } };
  }
  parent.children = [node('a'), node('-'), node('b'), node('c')];
  const controls = {};
  const box = { classList: { toggle() {} }, querySelectorAll: () => [{}, {}, {}],
    querySelector: k => controls[k] ||= {} };
  const header = { querySelector: () => null, setAttribute(k, v) { this[k] = v; } };
  const c = page({ parent, document: { querySelectorAll: () => [header], createComment: () => node('mark'), createElement: () => box,
    body: { append() {} } } });
  vm.runInContext('parent.children.forEach((row, idx) => { if (idx !== 1) entries.set(row, { row, idx, list:true, res:{rating:idx} }); }); addFilterBox()', c);
  let calls = 0;
  const sort = c.sortRows;
  c.sortRows = value => { calls++; sort(value); };
  controls['.rt-sort'].onclick();
  assert.equal(calls, 1);
  assert.equal(header.textContent, 'IMDb ↓');
  assert.equal(header['aria-sort'], 'descending');
  assert.equal(parent.children.map(n => n.id).join(''), 'c-ba');
  controls['.rt-sort'].onclick();
  assert.equal(parent.children.map(n => n.id).join(''), 'a-bc');
  assert.equal(header.textContent, 'IMDb');
  assert.equal(header['aria-sort'], 'none');
});

test('artwork shares requests, validates IDs, caches by kind and clears with ratings', async () => {
  const data = { yearMin: 1999 };
  const urls = [];
  const id = 'tt15239678';
  const w = worker(async url => {
    urls.push(url);
    return reply({ meta: { id, poster: 'external', genres: ['Action', null, 'Drama'] } });
  }, data);
  const [a, b] = await Promise.all([w.artwork({ id }), w.artwork({ id })]);
  assert.equal(a, b);
  assert.equal(a.poster, 'https://images.metahub.space/poster/small/tt15239678/img');
  assert.deepEqual([...a.genres], ['Action', 'Drama']);
  await w.artwork({ id });
  assert.equal(await w.artwork({ id: '../bad' }), null);
  assert.equal(urls.length, 1);
  await w.artwork({ id, series: true });
  assert.match(urls[1], /series\/tt15239678\.json$/);
  data['art:movie:' + id].t = 0;
  await w.pruneCache();
  assert.ok(!data['art:movie:' + id] && data['art:series:' + id]);
  await w.clearCache();
  assert.equal(data.yearMin, 1999);
  assert.ok(!data['art:series:' + id]);
});

test('artwork retries offline or mismatched replies and keeps genres without a poster', async () => {
  const id = 'tt0816692';
  let calls = 0;
  const w = worker(async () => {
    if (++calls === 1) throw Error('offline');
    return reply({ meta: { id: calls === 2 ? 'tt1234567' : id, genres: ['Adventure'] } });
  });
  assert.equal(await w.artwork({ id }), null);
  assert.equal(await w.artwork({ id }), null);
  const art = await w.artwork({ id });
  assert.equal(art.poster, '');
  assert.equal(art.genres[0], 'Adventure');
});

test('cinema groups only matched IMDb IDs, retains individual releases and original order', () => {
  const c = page();
  vm.runInContext(source('cinema'), c);
  const rows = ['tt1234567', null, 'tt1234567', null, 'tt7654321'].map((id, idx) => ({ idx, res: id && { id } }));
  const g = c.cinemaGroups(rows, true);
  assert.equal(g.size, 4);
  assert.deepEqual([...g.get('tt1234567')], [rows[0], rows[2]]);
  assert.deepEqual([...c.cinemaGroups(rows, false).values()].flat(), rows);
});

test('cinema reads release formats and localized size without assuming missing values', () => {
  const c = page();
  vm.runInContext(source('cinema'), c);
  const row = { textContent: '1,5 ГБ', querySelector: s => s.includes('seedmed') ? { textContent: '1 234' } : null };
  const r = c.cinemaRelease({ row, text: 'Дюна / Dune [2024, BDRemux 2160p HDR10+ TrueHD Atmos]' });
  assert.equal(r.title, 'Dune');
  assert.equal(r.gb, 1.5);
  assert.equal(r.seed, '1234');
  assert.equal(r.quality, '4K');
  assert.equal(r.hdr, 'HDR10+');
  assert.equal(r.audio, 'ATMOS');
  assert.equal(r.source, 'REMUX');
  row.textContent = '512 MiB';
  assert.equal(c.cinemaRelease({ row, text: 'Film [2020]' }).gb, .5);
  row.textContent = '';
  const unknown = c.cinemaRelease({ row, text: 'Film [2020]' });
  assert.equal(unknown.gb, null);
  assert.equal(unknown.hdr, undefined);
});

test('upgrade the old poster cache once and reuse cinema details without another lookup', async () => {
  const id = 'tt15239678';
  const data = { ['art:movie:' + id]: { poster: 'old', t: Date.now() } };
  let calls = 0;
  const w = worker(async () => {
    calls++;
    return reply({ meta: { id, director: ['D'], cast: ['A', 'B'], description: 'Story', runtime: '167 min' } });
  }, data);
  const art = await w.artwork({ id });
  assert.equal(art.director, 'D');
  assert.equal(art.cast, 'A, B');
  assert.equal(art.description, 'Story');
  assert.equal(art.runtime, '167 min');
  await w.artwork({ id });
  assert.equal(calls, 1);
});

test('cinema hover enlarges list and grid posters, switches sides and stays on screen', () => {
  const c = page();
  vm.runInContext(source('cinema'), c);
  const list = c.posterBounds({ left: 20, right: 148, top: 0, width: 128, height: 192 }, 1280, 800);
  assert.equal(list.width, 420);
  assert.equal(list.left, 160);
  assert.equal(list.top, 12);
  const grid = c.posterBounds({ left: 990, right: 1210, top: 520, width: 220, height: 330 }, 1240, 620);
  assert.ok(grid.left + grid.width < 990);
  assert.equal(grid.height, grid.width * 1.5);
  assert.ok(grid.top + grid.height <= 608);
  assert.equal(c.posterBounds({ width: 300 }, 360, 410), null);
});

test('site theme follows siteTheme and cinemaLight, live from storage changes', async () => {
  const classes = new Set();
  const html = { classList: { toggle: (c, on) => on ? classes.add(c) : classes.delete(c), contains: c => classes.has(c) } };
  let changed;
  const nav = { prepend(b) { this.button = b; }, querySelector: () => null };
  const sets = [];
  const chrome = { storage: {
    sync: { get: async () => ({ siteTheme: true, cinemaLight: false }), set: async v => sets.push(v) },
    onChanged: { addListener: fn => { changed = fn; } },
  } };
  const document = { documentElement: html, readyState: 'complete', getElementById: () => nav,
    createElement: () => ({}) };
  vm.runInContext(source('theme'), vm.createContext({ chrome, document }));
  await new Promise(r => setImmediate(r));
  assert.deepEqual([...classes], ['rt-theme']);
  changed({ cinemaLight: { newValue: true } }, 'sync');
  assert.ok(classes.has('rt-theme') && classes.has('rt-light'));
  changed({ siteTheme: { newValue: false } }, 'local');
  assert.ok(classes.has('rt-theme'));
  changed({ siteTheme: { newValue: false } }, 'sync');
  assert.deepEqual([...classes], ['rt-light']);
  nav.button.onclick();
  assert.equal(JSON.stringify(sets), JSON.stringify([{ cinemaLight: false }]));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  const early = manifest.content_scripts.find(c => c.js.includes('theme.js'));
  assert.equal(early.run_at, 'document_start');
  assert.deepEqual(early.css, ['theme.css']);
});
