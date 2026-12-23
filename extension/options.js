const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((ok) => chrome.runtime.sendMessage(msg, ok));

chrome.storage.sync.get({ apiKey: '', cinema: true, siteTheme: true, autoPages: true, posters: true, shortTitles: true, ratingCol: true, hideAdded: true, library: true, helperUrl: '' }).then((s) => {
  $('key').value = s.apiKey;
  $('cinema').checked = s.cinema;
  $('siteTheme').checked = s.siteTheme;
  $('autoPages').checked = s.autoPages;
  $('posters').checked = s.posters;
  $('short').checked = s.shortTitles !== false;
  $('library').checked = s.library !== false;
  $('ratingcol').checked = s.ratingCol !== false;
  $('hideadded').checked = s.hideAdded !== false;
  $('helperUrl').value = s.helperUrl;
});

$('save').onclick = async () => {
  await chrome.storage.sync.set({ apiKey: $('key').value.trim() });
  $('ok').textContent = 'Saved';
  refresh();
};
$('cinema').onchange = () => chrome.storage.sync.set({ cinema: $('cinema').checked });
$('siteTheme').onchange = () => chrome.storage.sync.set({ siteTheme: $('siteTheme').checked });
$('autoPages').onchange = () => chrome.storage.sync.set({ autoPages: $('autoPages').checked });
$('posters').onchange = () => chrome.storage.sync.set({ posters: $('posters').checked });
$('short').onchange = () => chrome.storage.sync.set({ shortTitles: $('short').checked });
$('hideadded').onchange = () => chrome.storage.sync.set({ hideAdded: $('hideadded').checked });
$('ratingcol').onchange = () => chrome.storage.sync.set({ ratingCol: $('ratingcol').checked });
$('library').onchange = () => chrome.storage.sync.set({ library: $('library').checked });
$('clear').onclick = async () => { await send({ type: 'clearCache' }); $('cleared').textContent = 'Cleared'; refresh(); };

// "http://host:8080/path/" -> "http://host:8080/path". Throws on anything that is not a plain web address.
function cleanUrl(text) {
  const u = new URL(text.trim());
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('bad address');
  return (u.origin + u.pathname).replace(/\/+$/, '');
}
const originOf = (url) => { const u = new URL(url); return `${u.protocol}//${u.hostname}/*`; };

// Chrome only shows its permission question right after a click, so call this before any other await.
const allow = (url) => chrome.permissions.request({ origins: [originOf(url)] });

// Give back access to addresses that are no longer used.
async function tidyPermissions() {
  const [{ helperUrl = '' }, { client = {} }] = await Promise.all([
    chrome.storage.sync.get('helperUrl'), chrome.storage.local.get('client')]);
  const keep = [helperUrl, client.url].filter(Boolean).map(originOf);
  const fixed = chrome.runtime.getManifest().host_permissions;
  const { origins = [] } = await chrome.permissions.getAll();
  const old = origins.filter((o) => /^https?:/.test(o) && !keep.includes(o) && !fixed.includes(o));
  for (const o of old) await chrome.permissions.remove({ origins: [o] }).catch(() => {}); // site access cannot be removed
}

chrome.storage.local.get('client').then(({ client }) => {
  const c = { type: '', url: '', user: '', pass: '', movies: 'Movies', tv: 'TV', ...client };
  for (const k of Object.keys(c)) if ($(k)) $(k).value = c[k];
});

$('clientForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const say = (cls, text) => { $('clientStatus').className = cls; $('clientStatus').textContent = text; };
  if (!$('type').value) {
    await chrome.storage.local.remove('client');
    await tidyPermissions();
    return say('ok', 'Saved. No send buttons.');
  }
  let url;
  try { url = cleanUrl($('url').value); } catch { return say('bad', 'Enter an address like http://localhost:8080'); }
  if (!await allow(url)) return say('bad', 'Not saved: Chrome needs your permission for this address.');
  $('url').value = url;
  await chrome.storage.local.set({ client: { type: $('type').value, url, user: $('user').value, pass: $('pass').value,
    movies: $('movies').value.trim(), tv: $('tv').value.trim() } });
  await tidyPermissions();
  say('muted', 'Saved. Testing…');
  const r = await send({ type: 'testClient' });
  say(r?.ok ? 'ok' : 'bad', r?.ok ? `Saved. Connected to ${r.text}.` : `Saved, but: ${r?.error || 'the test failed'}`);
};

$('saveHelper').onclick = async (ev) => {
  ev.preventDefault();
  const text = $('helperUrl').value.trim();
  let url = '';
  try { if (text) url = cleanUrl(text); } catch { url = null; }
  if (url === null || (url && !await allow(url))) {
    $('helperStatus').className = 'bad';
    $('helperStatus').textContent = url === null ? 'Enter an address like http://localhost:8775' : 'Not saved: Chrome needs your permission.';
    return;
  }
  $('helperUrl').value = url;
  await chrome.storage.sync.set({ helperUrl: url });
  await tidyPermissions();
  refresh(true);
};

async function refresh(force) {
  const st = await send({ type: 'status', force });
  if (!st) return;
  $('today').textContent = st.omdbToday;
  $('cached').textContent = st.cached;
  const v = $('helperStatus');
  const h = st.health || {};
  v.className = st.helper ? 'ok' : $('helperUrl').value ? 'bad' : 'muted';
  v.textContent = !$('helperUrl').value ? 'Not used.' : !st.helper ? 'Not reachable: using OMDb.'
    : h.index_ratings ? `Connected. IMDb ratings from ${h.index_ratings}. Kodi library: ${h.kodi_db || 'not found'}.`
      : 'Connected, but its IMDb index is not built yet.';
}
refresh(true);
