// Sends a .torrent or magnet link to the torrent client chosen in the options.
// The client's address and login stay in storage.local and are only read here and on the options page.
const CLIENT_DEFAULTS = { type: '', url: '', user: '', pass: '', movies: 'Movies', tv: 'TV' };
const CLIENT_NAMES = { qbittorrent: 'qBittorrent', transmission: 'Transmission' };

const clientConfig = async () => ({ ...CLIENT_DEFAULTS, ...(await chrome.storage.local.get('client')).client });

// null = not set up. The page only learns the name, never the address or login.
async function clientName() {
  const c = await clientConfig();
  return (c.url && CLIENT_NAMES[c.type]) || null;
}

// Web clients refuse requests that carry another site's Origin (CSRF protection), and Chrome adds the
// extension's own. Drop it, only for this extension's requests to this one address.
async function dropOrigin(url) {
  const remove = ['origin', 'referer'].map((header) => ({ header, operation: 'remove' }));
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{ id: 1, action: { type: 'modifyHeaders', requestHeaders: remove },
      condition: { urlFilter: `|${url}/`, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] } }],
  });
}

function toBytes(base64) {
  const s = atob(base64);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// v1 info hash of a .torrent: SHA-1 of the original bytes of its "info" dictionary.
async function torrentHash(raw) {
  const at = (i) => String.fromCharCode(raw[i]);
  const find = (ch, from) => {
    const i = raw.indexOf(ch.charCodeAt(0), from);
    if (i < 0) throw new Error('bad torrent');
    return i;
  };
  const skip = (pos, depth = 0) => { // returns the position after the value at pos
    if (depth > 64 || pos >= raw.length) throw new Error('bad torrent');
    if (at(pos) === 'd' || at(pos) === 'l') {
      pos++;
      while (at(pos) !== 'e') pos = skip(pos, depth + 1);
      return pos + 1;
    }
    if (at(pos) === 'i') return find('e', pos) + 1;
    const colon = find(':', pos);
    const length = new TextDecoder().decode(raw.subarray(pos, colon));
    if (!/^\d{1,9}$/.test(length)) throw new Error('bad torrent');
    return colon + 1 + +length;
  };
  let pos = 1;
  while (pos < raw.length && at(pos) !== 'e') {
    const start = skip(pos), end = skip(start);
    if (new TextDecoder().decode(raw.subarray(pos, start)) === '4:info') {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', raw.slice(start, end)));
      return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    pos = end;
  }
  return null;
}

const magnetHash = (magnet) => (magnet.match(/[?&]xt=urn:btih:([a-f0-9]{40})(?:&|$)/i) || [])[1]?.toLowerCase() || null;

// ---- qBittorrent (Web API v2) ----
const qbt = {
  call: (c, path, opts = {}) => fetch(c.url + '/api/v2/' + path,
    { credentials: 'include', signal: AbortSignal.timeout(20000), ...opts }),

  // No login is needed when qBittorrent skips it for this computer or network.
  async version(c) {
    let r = await qbt.call(c, 'app/version');
    if (r.status === 403 && c.user) {
      const login = await qbt.call(c, 'auth/login', { method: 'POST',
        body: new URLSearchParams({ username: c.user, password: c.pass }) });
      if (!login.ok || /^Fails/.test(await login.text())) throw new Error('qBittorrent refused the login');
      r = await qbt.call(c, 'app/version');
    }
    if (r.status === 401 || r.status === 403) throw new Error('qBittorrent needs a user name and password');
    if (!r.ok) throw new Error(`qBittorrent answered HTTP ${r.status}`);
    return (await r.text()).trim();
  },

  async has(c, hash) {
    if (!hash) return false;
    const r = await qbt.call(c, 'torrents/info?hashes=' + hash);
    const rows = r.ok ? await r.json() : [];
    return Array.isArray(rows) && rows.some((t) => t.hash === hash || t.infohash_v1 === hash);
  },

  async add(c, { raw, magnet, label }) {
    await qbt.version(c);
    const hash = raw ? await torrentHash(raw).catch(() => null) : magnetHash(magnet);
    if (await qbt.has(c, hash)) return { ok: true, existing: true };
    const form = new FormData();
    if (label) form.append('category', label);
    if (raw) form.append('torrents', new Blob([raw], { type: 'application/x-bittorrent' }), 'rutracker.torrent');
    else form.append('urls', magnet);
    const r = await qbt.call(c, 'torrents/add', { method: 'POST', body: form });
    const text = (await r.text()).trim();
    let result = {};
    try { result = JSON.parse(text) || {}; } catch { /* older versions answer "Ok." */ }
    if ((r.ok && /^ok\.?$/i.test(text)) || (r.ok && !result.failure_count
      && (result.success_count === 1 || result.pending_count === 1))) return { ok: true };
    return { ok: false, error: `qBittorrent did not confirm the add (HTTP ${r.status}). Check its list before trying again.` };
  },
};

// ---- Transmission (RPC) ----
const transmission = {
  session: '',
  async call(c, method, args = {}) {
    const url = /\/rpc$/.test(c.url) ? c.url : c.url + '/transmission/rpc';
    const login = btoa(String.fromCharCode(...new TextEncoder().encode(`${c.user}:${c.pass}`)));
    const post = () => fetch(url, { method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', 'X-Transmission-Session-Id': transmission.session,
        ...(c.user ? { Authorization: 'Basic ' + login } : {}) },
      body: JSON.stringify({ method, arguments: args }) });
    let r = await post();
    if (r.status === 409) { // the first request only hands out a session id
      transmission.session = r.headers.get('X-Transmission-Session-Id') || '';
      r = await post();
    }
    if (r.status === 401) throw new Error('Transmission refused the login');
    if (r.status === 403 || r.status === 421) throw new Error('Transmission does not allow this computer (see its whitelist)');
    if (!r.ok) throw new Error(`Transmission answered HTTP ${r.status}`);
    const d = await r.json();
    if (d.result !== 'success') throw new Error('Transmission: ' + d.result);
    return d.arguments || {};
  },
  version: async (c) => (await transmission.call(c, 'session-get', { fields: ['version'] })).version,
  async add(c, { base64, magnet, label }) {
    const d = await transmission.call(c, 'torrent-add',
      { ...(base64 ? { metainfo: base64 } : { filename: magnet }), ...(label ? { labels: [label] } : {}) });
    if (d['torrent-duplicate']) return { ok: true, existing: true };
    return d['torrent-added'] ? { ok: true } : { ok: false, error: 'Transmission did not confirm the add' };
  },
};

const CLIENTS = { qbittorrent: qbt, transmission };

async function withClient(job) {
  const c = await clientConfig();
  if (!c.url || !CLIENTS[c.type]) return { ok: false, error: 'Set up a torrent client in the extension options' };
  try {
    await dropOrigin(c.url);
    return await job(CLIENTS[c.type], c);
  } catch (e) {
    const offline = e instanceof TypeError || e.name === 'TimeoutError';
    return { ok: false, error: offline ? `${CLIENT_NAMES[c.type]} is not reachable at ${c.url}` : e.message };
  }
}

const testClient = () => withClient(async (client, c) =>
  ({ ok: true, text: `${CLIENT_NAMES[c.type]} ${await client.version(c)}` }));

function addTorrent({ torrent, magnet, kind }) {
  return withClient(async (client, c) => {
    const label = (kind === 'TV' ? c.tv : c.movies).trim();
    if (typeof torrent === 'string') {
      const raw = toBytes(torrent);
      if (raw[0] !== 0x64) return { ok: false, error: 'Not a .torrent file' };
      return client.add(c, { raw, base64: torrent, label });
    }
    if (!/^magnet:\?xt=urn:bt/.test(magnet || '')) return { ok: false, error: 'No .torrent or magnet link' };
    return client.add(c, { magnet, label });
  });
}
