const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'clients.js'), 'utf8');

const INFO = 'd6:lengthi5e4:name6:4:infoe'; // the name contains "4:info" on purpose
const TORRENT = Buffer.from('d8:announce3:url4:info' + INFO + 'e');
const HASH = require('node:crypto').createHash('sha1').update(INFO).digest('hex');

// Runs clients.js against a real local HTTP server. fetch gets a small cookie jar, like the browser's.
async function setup(client, handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1');
      seen.push({ url: req.url, body, headers: req.headers });
      handler(req, res, body);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const ctx = vm.createContext({ AbortSignal, atob, btoa, Blob, FormData, URLSearchParams, TextDecoder, TextEncoder,
    TypeError, crypto: globalThis.crypto,
    fetch: async (u, o = {}) => {
      const r = await fetch(u, { ...o, headers: { ...o.headers, ...(cookie ? { cookie } : {}) } });
      if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
      return r;
    },
    chrome: { runtime: { id: 'abc' }, declarativeNetRequest: { updateSessionRules: async (r) => { ctx.rules = r; } },
      storage: { local: { get: async () => (client ? { client: { url, ...client } } : {}) } } } });
  vm.runInContext(source, ctx);
  return { ctx, seen, url, close: () => { server.closeAllConnections?.(); server.close(); } };
}

const json = (res, code, d) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
const add = (s, kind = 'Movies') => s.ctx.addTorrent({ kind, torrent: TORRENT.toString('base64') });

function qbittorrent({ reply = [200, 'Ok.'], list = [], login = true } = {}) {
  return (req, res, body) => {
    if (req.url === '/api/v2/auth/login') {
      const ok = login && body === 'username=me&password=p%26w';
      res.writeHead(200, ok ? { 'Set-Cookie': 'SID=1; HttpOnly' } : {});
      return res.end(ok ? 'Ok.' : 'Fails.');
    }
    if (!/SID=1/.test(req.headers.cookie || '')) { res.writeHead(403); return res.end('Forbidden'); }
    if (req.url === '/api/v2/app/version') return res.end('v5.1.0');
    if (req.url.startsWith('/api/v2/torrents/info')) return json(res, 200, list);
    res.writeHead(reply[0]);
    res.end(typeof reply[1] === 'string' ? reply[1] : JSON.stringify(reply[1]));
  };
}
const ME = { type: 'qbittorrent', user: 'me', pass: 'p&w' };

test('nothing is sent until a client is set up', async () => {
  const s = await setup(null, () => assert.fail('no request expected'));
  assert.equal(await s.ctx.clientName(), null);
  assert.match((await add(s)).error, /Set up/);
  s.close();
});

test('qBittorrent: logs in, sends the file with the category for its kind', async () => {
  const s = await setup({ ...ME, tv: 'Shows' }, qbittorrent());
  assert.equal(await s.ctx.clientName(), 'qBittorrent');
  assert.equal((await add(s, 'TV')).ok, true);
  const last = s.seen.at(-1);
  assert.equal(last.url, '/api/v2/torrents/add');
  assert.match(last.body, /name="category"\r\n\r\nShows/);
  assert.ok(last.body.includes(TORRENT.toString('latin1')));
  const rule = s.ctx.rules.addRules[0];
  assert.equal(rule.condition.urlFilter, `|${s.url}/`);
  assert.equal(rule.condition.initiatorDomains[0], 'abc');
  s.close();
});

test('qBittorrent: accepts the newer JSON answer and magnets', async () => {
  const s = await setup(ME, qbittorrent({ reply: [200, { success_count: 1, failure_count: 0 }] }));
  const magnet = 'magnet:?xt=urn:btih:' + HASH;
  assert.equal((await s.ctx.addTorrent({ kind: 'Movies', magnet })).ok, true);
  assert.ok(s.seen.at(-1).body.includes(magnet));
  s.close();
});

test('qBittorrent: a torrent already in the list is not sent again', async () => {
  const s = await setup(ME, qbittorrent({ list: [{ hash: HASH }] }));
  const r = await add(s);
  assert.ok(r.ok && r.existing);
  assert.ok(s.seen.some((q) => q.url.endsWith('hashes=' + HASH)));
  assert.ok(!s.seen.some((q) => q.url.endsWith('/add')));
  s.close();
});

test('qBittorrent: refused login and unconfirmed adds are failures', async () => {
  const a = await setup(ME, qbittorrent({ login: false }));
  assert.match((await add(a)).error, /refused the login/);
  a.close();
  for (const reply of [[200, 'Fails.'], [409, ''], [200, { success_count: 0, failure_count: 1 }]]) {
    const s = await setup(ME, qbittorrent({ reply }));
    const r = await add(s);
    assert.equal(r.ok, false);
    assert.equal(s.seen.filter((q) => q.url.endsWith('/add')).length, 1);
    s.close();
  }
});

for (const [key, existing] of [['torrent-added', undefined], ['torrent-duplicate', true]]) {
  test('Transmission: session id, login, label and ' + key, async () => {
    const s = await setup({ type: 'transmission', user: 'me', pass: 'пароль' }, (req, res, body) => {
      if (req.headers.authorization !== 'Basic ' + Buffer.from('me:пароль').toString('base64')) { res.writeHead(401); return res.end(); }
      if (req.headers['x-transmission-session-id'] !== 'S1') { res.writeHead(409, { 'X-Transmission-Session-Id': 'S1' }); return res.end(); }
      const q = JSON.parse(body);
      assert.equal(q.arguments.metainfo, TORRENT.toString('base64'));
      assert.deepEqual(q.arguments.labels, ['Movies']);
      return json(res, 200, { result: 'success', arguments: { [key]: { id: 1 } } });
    });
    const r = await add(s);
    assert.equal(r.ok, true);
    assert.equal(r.existing, existing);
    assert.equal(s.seen[0].url, '/transmission/rpc');
    assert.equal(s.seen.length, 2);
    s.close();
  });
}

test('an unreachable client gives a clear error', async () => {
  const s = await setup({ type: 'transmission' }, () => {});
  s.close();
  assert.match((await add(s)).error, /not reachable/);
});

test('bad input is refused before any add', async () => {
  const s = await setup({ type: 'transmission' }, () => assert.fail('no request expected'));
  assert.equal((await s.ctx.addTorrent({ kind: 'TV', torrent: btoa('<html>') })).ok, false);
  assert.equal((await s.ctx.addTorrent({ kind: 'TV', magnet: 'https://example.com' })).ok, false);
  s.close();
});
