// Ratings come from your own rutracker-helper server when one is set up and answers, else from OMDb.
// Results are cached in storage.local under "r:<key>".
importScripts('clients.js');

const DAY = 24 * 3600 * 1000;
const TTL = { helper: 1 * DAY, omdb: 30 * DAY, miss: 1 * DAY, missNoHelper: 7 * DAY };
const HELPER_RECHECK = 5 * 60 * 1000;
let helperBase = null, helperChecked = 0;
let probe = null, checkedUrl = null;

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});

const settings = () => chrome.storage.sync.get({ apiKey: '', helperUrl: '', library: true });

// ---- rutracker-helper (optional) ----
async function helper(force) {
  const { helperUrl: url } = await settings();
  if (!url) return null;
  if (probe && probe.url === url) return probe.result;
  if (!force && url === checkedUrl && Date.now() - helperChecked < HELPER_RECHECK) return helperBase;
  const current = { url, result: findHelper(url) };
  probe = current;
  const base = await current.result;
  if (probe !== current) return base;
  probe = null;
  checkedUrl = url;
  helperChecked = Date.now();
  helperBase = base;
  return base;
}

async function findHelper(url) {
  try {
    const r = await fetch(url + '/api/health', { signal: AbortSignal.timeout(1500) });
    if (r.ok) return url;
  } catch { /* not reachable from here */ }
  return null;
}

async function helperPost(path, body, timeout = 20000) {
  const base = await helper();
  if (!base) return null;
  try {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-RT-Helper': '1' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    return r.ok ? data : { ok: false, error: data.error || `HTTP ${r.status}` };
  } catch (e) {
    helperChecked = 0; // look again next time
    return null;
  }
}

// ---- OMDb ----
async function countOmdb() {
  const today = new Date().toISOString().slice(0, 10);
  const { omdbUsage: u } = await chrome.storage.local.get('omdbUsage');
  const n = u && u.date === today ? u.n + 1 : 1;
  await chrome.storage.local.set({ omdbUsage: { date: today, n } });
}

class QuotaError extends Error {}

const pendingOmdb = new Map();
function omdb(params) {
  const key = JSON.stringify(params);
  if (!pendingOmdb.has(key)) {
    pendingOmdb.set(key, requestOmdb(params).finally(() => pendingOmdb.delete(key)));
  }
  return pendingOmdb.get(key);
}

async function requestOmdb(params) {
  const { apiKey } = await settings();
  if (!apiKey) throw new QuotaError('no key');
  await countOmdb();
  const r = await fetch(`https://www.omdbapi.com/?${new URLSearchParams({ ...params, apikey: apiKey })}`,
    { signal: AbortSignal.timeout(6000) });
  const d = await r.json();
  if (d.Error === 'Request limit reached!' || d.Error === 'Invalid API key!') throw new QuotaError(d.Error);
  if (!r.ok || (d.Response !== 'True' && !/^(Movie|Series|Episode) not found!|^Too many results!/i.test(d.Error))) {
    throw new Error('OMDb lookup failed');
  }
  return d;
}

const firstYear = (s) => parseInt(String(s || '').slice(0, 4), 10);

function fromOmdb(d) {
  if (d.Response !== 'True' || !d.imdbRating || d.imdbRating === 'N/A') return null;
  return {
    id: d.imdbID, rating: parseFloat(d.imdbRating),
    votes: parseInt(String(d.imdbVotes).replace(/\D/g, ''), 10) || null,
    title: d.Title, year: firstYear(d.Year), type: d.Type, src: 'OMDb',
  };
}

// One exact request per distinct title, then a closest-year search for the primary title.
async function omdbFind({ latin, year, series }) {
  const type = series ? 'series' : 'movie';
  const fits = (y) => Math.abs(firstYear(y) - year) <= 1;
  const names = [...new Set(latin.map((t) => t.toLowerCase()))];
  for (const t of names.slice(0, 3)) {
    const d = await omdb({ t, y: year, type });
    if (d.Response === 'True' && (series || fits(d.Year))) return fromOmdb(d);
  }
  const s = await omdb({ s: names[0], type });
  if (s.Response === 'True') {
    const best = s.Search.filter((x) => series || fits(x.Year))
      .sort((a, b) => Math.abs(firstYear(a.Year) - year) - Math.abs(firstYear(b.Year) - year))[0];
    if (best) return fromOmdb(await omdb({ i: best.imdbID }));
  }
  return null;
}

// ---- ratings ----
function lifetime(c) {
  return c.rating ? TTL[c.src === 'OMDb' ? 'omdb' : 'helper'] : c.ttl || TTL.miss;
}

// Serialize cache maintenance with writes so pruning cannot remove a newly refreshed entry.
let cacheJob = Promise.resolve(), nextSweep = 0;
function updateCache(job) {
  cacheJob = cacheJob.then(job).catch(() => console.warn('Rating cache update failed'));
  return cacheJob;
}

async function pruneCache() {
  const now = Date.now();
  if (now < nextSweep) return;
  nextSweep = now + DAY;
  const { lastSweep = 0 } = await chrome.storage.local.get('lastSweep');
  if (now - lastSweep < DAY) return;
  const all = await chrome.storage.local.get(null);
  const expired = Object.keys(all).filter((k) => k.startsWith('art:') ? now - all[k].t >= 30 * DAY : k.startsWith('r:') &&
    (!/^r:(movie|series):/.test(k) || now - all[k].t >= lifetime(all[k])));
  if (expired.length) await chrome.storage.local.remove(expired);
  await chrome.storage.local.set({ lastSweep: now });
}

const pendingRatings = new Map();
async function ratings(items) {
  const fresh = [...new Map(items.map((it) => [it.key, it])).values()]
    .filter((it) => !pendingRatings.has(it.key));
  if (fresh.length) {
    const batch = lookupBatch(fresh).finally(() => {
      for (const it of fresh) pendingRatings.delete(it.key);
    });
    for (const it of fresh) pendingRatings.set(it.key, batch);
  }
  return Object.fromEntries(await Promise.all(items.map(async ({ key }) =>
    [key, (await pendingRatings.get(key))[key] ?? null])));
}

async function lookupBatch(items) {
  if (Date.now() >= nextSweep) updateCache(pruneCache);
  const helperUp = !!(await helper());
  const keys = items.map((it) => `r:${it.key}`);
  const cached = await chrome.storage.local.get(keys);
  const out = {}, todo = [];
  for (const it of items) {
    const c = cached[`r:${it.key}`];
    // While the helper answers, only trust entries that the helper has already seen: its index is fresher
    // than OMDb, and an old OMDb answer or miss (e.g. cached before the index existed) must not hide it.
    const trusted = c && (!helperUp || c.src === 'Helper' || c.helperMiss);
    if (trusted && Date.now() - c.t < (helperUp && c.helperMiss ? TTL.helper : lifetime(c))) out[it.key] = c.rating ? c : null;
    else todo.push(it);
  }
  const save = {};
  let left = todo;
  const misses = new Set();
  if (left.length && helperUp) {
    const res = [];
    for (let i = 0; i < left.length; i += 100) {
      const chunk = left.slice(i, i + 100);
      const r = await helperPost('/api/lookup', { items: chunk.map((it) => ({
        titles: it.titles, year: it.year, year_end: it.yearEnd, series: it.series })) });
      res.push(...(r && r.items ? r.items : chunk.map(() => undefined)));
    }
    left = left.filter((it, i) => {
      const m = res[i];
      if (m === undefined) return true; // helper failed mid-way: try OMDb
      if (m) { out[it.key] = { ...m, src: 'Helper' }; save[`r:${it.key}`] = { ...out[it.key], t: Date.now() }; return false; }
      misses.add(it.key);
      return true; // not in the helper index (fewer than 25 votes?): OMDb may still know it
    });
  }
  let failures = 0;
  for (const it of left) {
    const helperMiss = misses.has(it.key);
    try {
      if (!it.latin.length) {
        out[it.key] = null;
        if (helperMiss) save[`r:${it.key}`] = { t: Date.now(), rating: null, helperMiss };
        continue;
      }
      const m = await omdbFind(it);
      failures = 0;
      out[it.key] = m;
      save[`r:${it.key}`] = m ? { ...m, t: Date.now(), helperMiss }
        : { t: Date.now(), rating: null, helperMiss, ttl: helperMiss ? TTL.miss : TTL.missNoHelper };
    } catch (e) {
      // A transient failure is not a miss. Keep the other results and retry on a later visit.
      if (e instanceof QuotaError || ++failures >= 2) break;
    }
  }
  if (Object.keys(save).length) await updateCache(() => chrome.storage.local.set(save));
  return out;
}

async function byId(ids) {
  const r = await helperPost('/api/lookup', { ids });
  if (r && r.ids) return Object.fromEntries(Object.entries(r.ids).map(([k, v]) => [k, { ...v, src: 'Helper' }]));
  const out = {};
  try {
    for (const i of ids) out[i] = fromOmdb(await omdb({ i }));
  } catch (e) { if (!(e instanceof QuotaError)) throw e; }
  return out;
}

async function status(force) {
  const base = await helper(force);
  let health = null;
  if (base) {
    try { health = await (await fetch(base + '/api/health', { signal: AbortSignal.timeout(3000) })).json(); } catch { /* */ }
  }
  const all = await chrome.storage.local.get(null);
  const today = new Date().toISOString().slice(0, 10);
  const { apiKey, library } = await settings();
  return {
    helper: !!base, health, library, omdbKey: !!apiKey,
    omdbToday: all.omdbUsage && all.omdbUsage.date === today ? all.omdbUsage.n : 0,
    cached: Object.keys(all).filter((k) => k.startsWith('r:')).length,
  };
}

async function clearCache() {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('r:') || k.startsWith('art:')));
}

// Share poster metadata across releases, pages and tabs. Never cache image bytes.
const pendingArt = new Map();
async function artwork({ id, series }) {
  if (typeof id !== 'string' || !/^tt\d{7,12}$/.test(id)) return null;
  const kind = series ? 'series' : 'movie';
  const key = 'art:' + kind + ':' + id;
  if (!pendingArt.has(key)) {
    pendingArt.set(key, loadArt(key, kind, id).finally(() => pendingArt.delete(key)));
  }
  return pendingArt.get(key);
}

async function loadArt(key, kind, id) {
  const cached = (await chrome.storage.local.get(key))[key];
  if (cached?.details && Date.now() - cached.t < 30 * DAY) return cached;
  try {
    const r = await fetch('https://v3-cinemeta.strem.io/meta/' + kind + '/' + id + '.json',
      { credentials: 'omit', signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const { meta } = await r.json();
    if (meta?.id !== id) return null;
    const genres = Array.isArray(meta.genres)
      ? meta.genres.filter(g => typeof g === 'string' && g.length <= 40).slice(0, 5) : [];
    const poster = meta.poster ? 'https://images.metahub.space/poster/small/' + id + '/img' : '';
    const field = value => typeof value === 'string' ? value.slice(0, 1200) : '';
    const names = value => Array.isArray(value) ? value.slice(0, 3).map(field).join(', ') : field(value);
    const art = { poster, genres, details: true, director: names(meta.director), cast: names(meta.cast),
      description: field(meta.description), runtime: field(meta.runtime), t: Date.now() };
    await updateCache(() => chrome.storage.local.set({ [key]: art }));
    return art;
  } catch { return null; }
}

const handlers = {
  artwork,
  ratings: (m) => ratings(m.items),
  byId: (m) => byId(m.ids),
  library: async (m) => ((await settings()).library ? helperPost('/api/library', { ids: m.ids }) : null),
  add: (m) => addTorrent(m),
  testClient: () => testClient(),
  mode: async () => ({ helper: !!(await helper()), client: await clientName() }),
  status: (m) => status(m.force),
  clearCache: () => updateCache(clearCache),
};

chrome.runtime.onMessage.addListener((msg, _s, send) => {
  const h = handlers[msg.type];
  if (!h) return;
  h(msg).then(send, (e) => { console.error(e); send(null); });
  return true;
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
