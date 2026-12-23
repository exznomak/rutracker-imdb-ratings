// Loads the extension in a real Chrome with a throwaway profile, on a made-up RuTracker page, and sends a
// torrent to a pretend qBittorrent that refuses foreign Origins like the real one. Contacts no real site.
// Run: CHROME=/usr/bin/google-chrome node tests/browser.cjs
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const INFO = 'd6:lengthi5e4:name1:ae';
const TORRENT = Buffer.from('d4:info' + INFO + 'e');
const PAGE = `<!doctype html><meta charset="utf-8"><title>t</title><body><table id="tor-tbl"><thead><tr><th>Форум</th><th>Тема</th><th>Автор</th></tr></thead>
<tbody><tr><td><a href="viewforum.php?f=1">Кино</a></td><td><a class="tLink" href="viewtopic.php?t=12">Фильм / Film (Реж / Dir) [2020, США, драма, BDRip 1080p] Dub</a></td>
<td class="u-name-col">someone</td></tr></tbody></table>`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-ext-'));
const ext = path.join(work, 'ext');
fs.cpSync(path.join(__dirname, '..'), ext, { recursive: true, filter: (f) => path.basename(f) !== 'tests' });
const manifest = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions.push('http://127.0.0.1/*'); // stands in for Chrome's permission question
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest));

const adds = [], refused = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('latin1');
    if (req.headers.origin || req.headers.referer) { refused.push(req.url); res.writeHead(401); return res.end('Unauthorized'); }
    if (req.url === '/api/v2/auth/login') {
      res.writeHead(200, { 'Set-Cookie': 'SID=1; HttpOnly; SameSite=Strict; path=/' });
      return res.end('Ok.');
    }
    if (!/SID=1/.test(req.headers.cookie || '')) { res.writeHead(403); return res.end('Forbidden'); }
    if (req.url === '/api/v2/app/version') return res.end('v5.1.0');
    if (req.url.startsWith('/api/v2/torrents/info')) return res.end('[]');
    adds.push(body);
    res.end('Ok.');
  });
});

const chrome = spawn(process.env.CHROME || '/usr/bin/google-chrome', ['--headless=new', '--no-first-run',
  '--no-default-browser-check', '--disable-background-networking', '--enable-unsafe-extension-debugging',
  '--remote-debugging-pipe', '--user-data-dir=' + path.join(work, 'profile'), 'about:blank'],
{ stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let seq = 0, buffer = Buffer.alloc(0);
const waiting = new Map();
function cdp(method, params = {}, sessionId) {
  return new Promise((ok, fail) => {
    const id = ++seq;
    const timer = setTimeout(() => fail(new Error('no answer: ' + method)), 15000);
    waiting.set(id, (m) => { clearTimeout(timer); m.error ? fail(new Error(method + ': ' + m.error.message)) : ok(m.result); });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
}
chrome.stdio[4].on('data', (d) => {
  buffer = Buffer.concat([buffer, d]);
  for (let end; (end = buffer.indexOf(0)) >= 0; buffer = buffer.subarray(end + 1)) {
    const m = JSON.parse(buffer.subarray(0, end).toString());
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    if (m.method === 'Fetch.requestPaused') {
      const url = m.params.request.url;
      const body = url.includes('dl.php') ? TORRENT : url.includes('tracker.php') ? Buffer.from(PAGE) : Buffer.alloc(0);
      cdp('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, body: body.toString('base64'),
        responseHeaders: [{ name: 'Content-Type', value: url.includes('dl.php') ? 'application/x-bittorrent' : 'text/html; charset=utf-8' }] },
      m.sessionId).catch(() => {});
    }
  }
});

async function run(expression, sessionId) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function until(what, job) {
  for (let i = 0; i < 60; i++) {
    const v = await job();
    if (v) return v;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  throw new Error('timed out: ' + what);
}
async function open(url, intercept) {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  if (intercept) await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }, sessionId);
  await cdp('Page.navigate', { url }, sessionId);
  return sessionId;
}

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  const { id } = await cdp('Extensions.loadUnpacked', { path: ext });

  const options = await open(`chrome-extension://${id}/options.html`);
  await until('options page', () => run(`document.readyState === 'complete' && document.getElementById('movies').value === 'Movies'`, options));

  // Not set up: ratings only, no send button.
  let page = await open('https://rutracker.org/forum/tracker.php?nm=x', true);
  await until('page without client', () => run(`document.querySelectorAll('.rt-short').length === 1`, page));
  assert.equal(await run(`document.querySelectorAll('.rt-rowsend').length`, page), 0);

  await run(`chrome.storage.local.set({ client: { type: 'qbittorrent', url: '${url}', user: 'me', pass: 'x', movies: 'Films', tv: 'TV' } })
    .then(() => chrome.storage.sync.set({ cinema: false }))`, options);
  const test = await run(`send({ type: 'testClient' })`, options);
  assert.deepEqual(test, { ok: true, text: 'qBittorrent v5.1.0' }, JSON.stringify([test, refused]));

  page = await open('https://rutracker.org/forum/tracker.php?nm=x', true);
  await until('send button', () => run(`!!document.querySelector('.rt-rowsend')`, page));
  assert.match(await run(`document.querySelector('.rt-rowsend').title`, page), /Send to qBittorrent \(Movies\)/);
  await run(`document.querySelector('.rt-rowsend').click()`, page);
  await until('sent mark', () => run(`document.querySelector('.rt-rowsend').textContent === '✓'`, page));
  assert.equal(adds.length, 1);
  assert.match(adds[0], /name="category"\r\n\r\nFilms/);
  assert.ok(adds[0].includes(TORRENT.toString('latin1')));
  assert.deepEqual(refused, []);
  console.log('ok: options page, no buttons without a client, login, and one torrent sent from the page');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
  const gone = new Promise((ok) => chrome.on('exit', ok));
  await cdp('Browser.close').catch(() => chrome.kill());
  await gone;
  server.closeAllConnections?.();
  server.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
