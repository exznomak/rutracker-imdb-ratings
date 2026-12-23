const SELECTOR = 'a.torTopic, a.tLink, a.topictitle, a#topic-title';
const LIST_SELECTOR = 'a.torTopic, a.tLink, a.topictitle'; // list rows (not the topic page title)
// Non-film releases, checked on the title and brackets only (not the audio list after them).
const NON_MOVIE = /FLAC|MP3|\bAPE\b|Lossless|\bPC\b|RePack|\bPDF\b|FB2|DJVU|\bOST\b|\bEPUB\b/i;
// Forums that never hold films (forum link in the row, or the page heading).
const NON_MOVIE_FORUM = /Музык|Игр[ыа]|Книг|Аудиокниг|Программ|Софт|Журнал|Lossless|MP3|Linux|Windows|macOS|Android|iOS/i;
const CYR = /[А-Яа-яЁё]/;
const LAT = /[A-Za-z]/;
const SERIES_RE = /Сезон|Серии|Серия|\bSeason\b|\bEpisodes?\b/i;

const entries = new Map(); // link -> entry (see scan)
let settings = { posters: true, shortTitles: true, ratingCol: true, hideAdded: true };
let helperUp = false, client = null, refreshCinema; // client = name of the torrent client, null if not set up

// ---------- parsing ----------

// Text up to and including the last "]": title, director, brackets. The audio list after it is dropped.
const titlePart = (text) => text.slice(0, text.lastIndexOf(']') + 1) || text;

function forumName(a) {
  const row = a.closest('tr');
  const f = row && row.querySelector('a[href*="viewforum.php?f="], a[href*="tracker.php?f="]');
  return (f && f.textContent) || (document.querySelector('h1.maintitle, .maintitle') || {}).textContent || '';
}

// "Рус / Eng / Сезон: 1 (Реж / Dir) [2023-2025, ...]" -> titles, years, series flag. null = not a film.
function parseTitle(text, a) {
  if (NON_MOVIE.test(titlePart(text)) || (a && a.matches(LIST_SELECTOR) && NON_MOVIE_FORUM.test(forumName(a)))) return null;
  const y = text.match(/\[(\d{4})(?:\s*[-–]\s*(\d{4}))?/);
  if (!y) return null;
  const head = text.split('[')[0];
  const parts = head.replace(/\([^)]*\)/g, ' ').split(/\s+\/\s+/).map((s) => s.trim())
    .filter((s) => s && !/^(Сезон|Серии|Серия)/.test(s));
  const titles = [...new Set(parts)];
  const latin = titles.filter((s) => LAT.test(s) && !CYR.test(s));
  if (!titles.length) return null;
  const year = +y[1], yearEnd = y[2] ? +y[2] : null;
  const series = SERIES_RE.test(head) || !!yearEnd;
  return { titles, latin, year, yearEnd, series, key: `${series ? 'series' : 'movie'}:${titles.join('|').toLowerCase()}|${year}|${yearEnd || ''}` };
}

// Series parts like "Сезон: 1 / Серии: 1-8 из 8" are kept, in English.
function translateSeries(s) {
  return s.replace(/Сезоны?/g, 'Season').replace(/Серии/g, 'Episodes')
    .replace(/Серия/g, 'Episode').replace(/\sиз\s/g, ' of ');
}

// Keeps the non-Cyrillic sides of "Рус / Eng" (empty string if none).
function latinSide(s) {
  return s.split(/\s+\/\s+/).map((p) => p.trim()).filter((p) => p && !CYR.test(p)).join(' / ');
}

// "Рус / Eng (Режиссёр / Director) [2007, США, драма, BDRip 1080p] Dub + Sub"
//   -> "Eng (Director) [2007, BDRip 1080p]"
// Drops Cyrillic parts and the audio/subtitle list after the last bracket.
// Returns [[kind, text], ...] for display (see content.css), or null.
// Kinds: name, series, director, year, quality, tag; null = plain separator.
function cleanTitle(text) {
  const cut = text.indexOf('[');
  if (cut < 0) return null;
  const head = text.slice(0, cut);
  const names = [];
  for (const p of head.replace(/\([^)]*\)/g, ' ').split(/\s+\/\s+/).map((s) => s.trim())) {
    if (!p) continue;
    if (!CYR.test(p)) { if (!names.some(([, t]) => t === p)) names.push(['name', p]); }
    else if (/^Се(зон|ри)/.test(p)) names.push(['series', translateSeries(p)]);
  }
  if (!names.some(([k]) => k === 'name')) return null;
  const out = [];
  names.forEach((n, i) => { if (i) out.push([null, ' / ']); out.push(n); });
  for (const [, group] of head.matchAll(/\(([^)]*)\)/g)) {
    const latin = latinSide(group);
    if (latin) out.push([null, ' ('], ['director', latin], [null, ')']);
  }
  let first = true; // the first bracket holds year, country, genre, quality
  for (const [, group] of text.matchAll(/\[([^\]]*)\]/g)) {
    const items = /\s\/\s/.test(group)
      ? [latinSide(group)].filter(Boolean) // "[Рус / Eng]" -> "[Eng]"
      : group.split(',').map((s) => s.trim()).filter((s) => s && !CYR.test(s));
    if (!items.length) continue;
    out.push([null, ' [']);
    items.forEach((it, i) => {
      if (i) out.push([null, ', ']);
      const kind = !first ? 'tag' : /^\d{4}(-\d{4})?$/.test(it) ? 'year' : 'quality';
      out.push([kind, it]);
    });
    out.push([null, ']']);
    first = false;
  }
  return out;
}

function render(a, parts) {
  a.textContent = '';
  for (const [kind, t] of parts) {
    if (!kind) { a.append(t); continue; }
    const s = document.createElement('span');
    s.className = `rt-${kind}`;
    s.textContent = t;
    a.append(s);
  }
}

// ---------- author spot ----------
// List rows show the rating and send button where the author name was:
// the "Автор" column on search pages (td.u-name-col), the line under the title on forum pages
// (div.topicAuthor). The author name moves to the tooltip. Elsewhere they go after the title.

function slot(e) {
  if (e.slot !== undefined) return e.slot;
  e.slot = null;
  if (!settings.ratingCol || !e.list || !e.row) return null;
  const host = e.row.querySelector('td.u-name-col') || e.row.querySelector('div.topicAuthor');
  if (!host) return null;
  const author = host.textContent.trim();
  host.textContent = '';
  host.classList.add('rt-col');
  if (author) host.title = `Author: ${author}`;
  e.slot = {};
  for (const k of ['badge', 'send']) {
    e.slot[k] = document.createElement('span');
    e.slot[k].className = `rt-c-${k}`;
    host.append(e.slot[k]);
  }
  if (host.matches('td')) imdbHeader(host);
  return e.slot;
}

function place(e, kind, el, after) {
  const s = slot(e);
  if (s) s[kind].append(el); else after.after(el);
}

// Search page: rename the column header to IMDb; a click on it sorts by rating (not by the
// old author names the page's own sorter remembers).
function showSort(th) {
  (th.querySelector('.tablesorter-header-inner') || th).textContent = sorted ? 'IMDb ↓' : 'IMDb';
  th.setAttribute('aria-sort', sorted ? 'descending' : 'none');
  th.title = sorted ? 'Restore page order' : 'Sort by IMDb rating';
}

function imdbHeader(td) {
  const table = td.closest('table');
  const th = table && table.tHead && table.tHead.rows[0] && table.tHead.rows[0].cells[td.cellIndex];
  if (!th || th.dataset.rtImdb) return;
  th.dataset.rtImdb = '1';
  th.classList.add('rt-col-head');
  showSort(th);
  th.style.cursor = 'pointer';
  const row = th.parentNode;
  for (const type of ['mousedown', 'mouseup', 'click', 'keyup']) {
    row.addEventListener(type, (ev) => {
      if (!th.contains(ev.target)) return;
      ev.stopPropagation();
      if (type === 'click' && box) box.querySelector('.rt-sort').click();
    }, true);
  }
}

// Search page: hide the "Добавлен" (date added) column to give the title and rating room.
function hideAddedColumn() {
  if (!settings.hideAdded) return;
  const table = document.querySelector('#tor-tbl');
  const head = table && table.tHead && table.tHead.rows[0];
  if (!head) return;
  const i = [...head.cells].findIndex((th) => th.textContent.trim() === 'Добавлен');
  if (i < 0) return;
  for (const row of table.rows) if (row.cells[i] && row.cells.length === head.cells.length) row.cells[i].classList.add('rt-hide-col');
}

// ---------- badges ----------

const send = (msg) => new Promise((ok) => chrome.runtime.sendMessage(msg, (r) => ok(chrome.runtime.lastError ? null : r)));

function compact(n) {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

function badge(e) {
  const r = e.res;
  const b = document.createElement('a');
  b.className = 'rt-imdb';
  b.href = `https://www.imdb.com/title/${r.id}/`;
  b.target = '_blank';
  b.rel = 'noopener';
  b.textContent = `★ ${r.rating.toFixed(1)}`;
  if (r.votes) {
    const votes = document.createElement('span');
    votes.className = 'rt-votes';
    votes.textContent = ` · ${compact(r.votes)}`;
    b.append(votes);
  }
  b.title = `IMDb ${r.rating.toFixed(1)}/10` + (r.votes ? ` · ${r.votes.toLocaleString('en')} votes` : '')
    + `\nMatched: ${r.title || '?'} (${r.year || '?'}${r.type ? `, ${r.type}` : ''})\nSource: ${r.src}`;
  place(e, 'badge', b, e.a);
  e.badge = b;
}

// Keep the real topic link and all existing controls intact.
const artObserver = new IntersectionObserver((changes) => {
  for (const x of changes) {
    if (!x.isIntersecting) continue;
    artObserver.unobserve(x.target);
    const e = entries.get(x.target);
    if (e && !e.art) {
      e.art = true;
      showArt(e);
    }
  }
}, { rootMargin: '200px' });

async function showArt(e) {
  const art = await send({ type: 'artwork', id: e.res.id, series: e.p.series });
  if (!e.a.isConnected || (!art?.poster && !art?.genres?.length)) return;
  const wrap = document.createElement('span');
  wrap.className = 'rt-film';
  const info = document.createElement('span');
  e.a.before(wrap);
  wrap.append(info);
  info.append(e.a);
  if (art.genres.length) {
    const genres = document.createElement('span');
    genres.className = 'rt-genres';
    genres.textContent = art.genres.join(' · ');
    info.append(genres);
  }
  if (!art.poster) return;
  const img = document.createElement('img');
  img.alt = '';
  img.className = 'rt-poster';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => {
    img.remove();
    if (!art.genres.length) wrap.replaceWith(e.a);
  };
  img.onmouseenter = () => {
    const preview = img.cloneNode();
    preview.className = 'rt-poster-preview';
    const rect = img.getBoundingClientRect();
    preview.style.left = Math.max(5, Math.min(rect.right + 10, innerWidth - 225)) + 'px';
    preview.style.top = Math.max(5, Math.min(rect.top - 85, innerHeight - 330)) + 'px';
    document.body.append(preview);
    const close = () => {
      preview.remove();
      window.removeEventListener('scroll', close, true);
    };
    img.onmouseleave = close;
    window.addEventListener('scroll', close, true);
  };
  wrap.prepend(img);
  img.src = art.poster;
}

function libraryMark(e, lib) {
  e.library = lib;
  refreshCinema?.();
  const s = document.createElement('span');
  s.className = lib.watched ? 'rt-lib rt-watched' : 'rt-lib';
  s.textContent = lib.watched ? '✓ watched' : '✓ in Kodi';
  s.title = lib.watched ? 'In your Kodi library, watched' : 'In your Kodi library';
  const titleCell = e.list && e.a.closest('td');
  if (titleCell) {
    s.classList.add('rt-title-lib');
    titleCell.prepend(s);
  } else (e.badge || e.a).after(s);
}

// Ratings are fetched in batches. With a helper all rows at once (cheap); with OMDb only rows that
// scroll into view (saves the 1,000/day quota), or all rows when a rating filter or sort needs them.
const queue = new Set();
let flushTimer = null;

function want(e) {
  if (e.state) return;
  e.state = 'queued';
  queue.add(e);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 60);
}

async function flush() {
  const batch = [...queue];
  queue.clear();
  const items = [...new Map(batch.map((e) => [e.p.key, e.p])).values()];
  const res = (await send({ type: 'ratings', items })) || {};
  const found = [];
  for (const e of batch) {
    e.state = 'done';
    e.res = res[e.p.key] || null;
    if (e.res) {
      badge(e);
      found.push(e);
      if (settings.posters && e.list && e.row && e.res.id) artObserver.observe(e.a);
    }
  }
  applyFilter(true);
  refreshCinema?.();
  markLibrary(found);
}

async function markLibrary(found) {
  if (!found.length || !helperUp) return;
  const lib = await send({ type: 'library', ids: [...new Set(found.map((e) => e.res.id))] });
  if (lib && !lib.error) for (const e of found) if (lib[e.res.id]) libraryMark(e, lib[e.res.id]);
}

const io = new IntersectionObserver((list) => {
  for (const x of list) {
    if (!x.isIntersecting) continue;
    io.unobserve(x.target);
    const e = entries.get(x.target);
    if (e) want(e);
  }
}, { rootMargin: '200px' });

function wantAll() {
  for (const e of entries.values()) if (e.p && e.list) want(e);
}

// ---------- year / rating filter, sort ----------
// Hides list rows outside [yearMin, yearMax] (a series fits if any of its years does) or rated below
// minRating. Rows with no year, or not rated (yet), stay visible. Filter values are saved; sort is per page.
let yearMin = null, yearMax = null, minRating = null, sorted = false, box = null;

function hiddenBy(e) {
  if (!e.years) return false;
  const [from, to] = e.years;
  if ((yearMin && to < yearMin) || (yearMax && from > yearMax)) return true;
  return !!(minRating && e.res && e.res.rating < minRating);
}

function applyFilter(reorder = false) {
  let hidden = 0;
  for (const e of entries.values()) {
    if (!e.list || !e.row) continue;
    const h = hiddenBy(e);
    e.row.classList.toggle('rt-hidden', h);
    hidden += h;
  }
  if (sorted && reorder) sortRows(true);
  if (!box) return;
  box.querySelector('.rt-ycount').textContent = hidden ? `${hidden} hidden` : '';
  box.classList.toggle('rt-active', !!(yearMin || yearMax || minRating || sorted));
}

// Puts the list rows of each table body back into the same slots, ordered by rating (or page order).
function sortRows(byRating) {
  const groups = new Map();
  for (const e of entries.values()) {
    if (!e.list || !e.row || !e.row.parentNode) continue;
    const g = groups.get(e.row.parentNode) || new Map();
    if (!g.has(e.row)) g.set(e.row, e);
    groups.set(e.row.parentNode, g);
  }
  for (const [parent, g] of groups) {
    const slots = [...parent.children].filter((r) => g.has(r));
    const order = [...g.values()].sort((x, y) => (byRating
      ? ((y.res ? y.res.rating : -1) - (x.res ? x.res.rating : -1)) || x.idx - y.idx
      : x.idx - y.idx));
    const moves = [];
    slots.forEach((r, i) => {
      if (r === order[i].row) return;
      const mark = document.createComment('rt');
      r.replaceWith(mark);
      moves.push([mark, order[i].row]);
    });
    for (const [mark, row] of moves) mark.replaceWith(row);
  }
}

function addFilterBox() {
  box = document.createElement('div');
  box.className = 'rt-yearbox';
  box.innerHTML = '<span class="rt-fields"><span>Year <input type="number" class="rt-ymin" aria-label="From year" placeholder="from">'
    + ' – <input type="number" class="rt-ymax" aria-label="To year" placeholder="to"></span>'
    + '<label>IMDb ≥ <input type="number" class="rt-rmin" aria-label="Minimum IMDb rating" placeholder="any" step="0.1" min="0" max="10"></label>'
    + '<button type="button" class="rt-posters" aria-pressed="' + !!settings.posters + '">Posters</button>'
    + '<button type="button" class="rt-sort" title="Sort this page by IMDb rating">Sort ★</button>'
    + '<button type="button" class="rt-clear" aria-label="Clear filters" title="Clear filters">×</button></span>'
    + '<span class="rt-ycount"></span><button type="button" class="rt-fold" aria-expanded="true" title="Collapse filters">−</button>';
  const posters = box.querySelector('.rt-posters');
  posters.onclick = () => {
    settings.posters = !settings.posters;
    posters.setAttribute('aria-pressed', String(settings.posters));
    document.body.classList.toggle('rt-no-posters', !settings.posters);
    chrome.storage.sync.set({ posters: settings.posters });
    for (const e of entries.values()) {
      if (!e.row || !e.res?.id || e.art) continue;
      if (settings.posters) artObserver.observe(e.a);
      else artObserver.unobserve(e.a);
    }
  };
  const fold = box.querySelector('.rt-fold');
  fold.onclick = () => {
    const collapsed = box.classList.toggle('rt-collapsed');
    fold.setAttribute('aria-expanded', String(!collapsed));
    fold.title = collapsed ? 'Expand filters' : 'Collapse filters';
    fold.textContent = collapsed ? 'Filters +' : '−';
  };
  const [ymin, ymax, rmin] = box.querySelectorAll('input');
  ymin.value = yearMin || '';
  ymax.value = yearMax || '';
  rmin.value = minRating || '';
  const update = () => {
    const y = (el) => (/^\d{4}$/.test(el.value) ? +el.value : null);
    if ((ymin.value && !y(ymin)) || (ymax.value && !y(ymax))) return; // wait for 4 digits
    const r = parseFloat(rmin.value);
    yearMin = y(ymin);
    yearMax = y(ymax);
    minRating = r > 0 && r <= 10 ? r : null;
    chrome.storage.local.set({ yearMin, yearMax, minRating });
    if (minRating || sorted) wantAll();
    applyFilter();
  };
  ymin.oninput = ymax.oninput = rmin.oninput = update;
  const sortBtn = box.querySelector('.rt-sort');
  sortBtn.onclick = () => {
    sorted = !sorted;
    document.querySelectorAll('.rt-col-head').forEach(showSort);
    sortBtn.textContent = sorted ? 'Page order' : 'Sort ★';
    if (sorted) wantAll();
    sortRows(sorted);
    applyFilter();
  };
  box.querySelector('.rt-clear').onclick = () => {
    ymin.value = ymax.value = rmin.value = '';
    if (sorted) sortBtn.click();
    update();
  };
  document.body.append(box);
}

// ---------- topic page: exact IMDb link, send button ----------

async function topicPage(a, p) {
  const post = document.querySelector('.post_body, .post-body');
  const link = post && post.querySelector('a[href*="imdb.com/title/tt"]');
  const id = link && (link.href.match(/tt\d{5,10}/) || [])[0];
  const e = entries.get(a);
  if (id) {
    const r = (await send({ type: 'byId', ids: [id] })) || {};
    e.state = 'done';
    e.res = r[id] ? { ...r[id], src: `${r[id].src}, IMDb link in the post` } : null;
    if (e.res) { badge(e); markLibrary([e]); } else if (p) { e.state = null; want(e); }
  } else if (p) {
    want(e);
  }
  if (client) sendButton(a, p);
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function sendButton(a, p) {
  const dl = document.querySelector('a.dl-link, a[href*="dl.php?t="]');
  const magnet = document.querySelector('a.magnet-link, a[href^="magnet:"]');
  if (!dl && !magnet) return;
  const wrap = document.createElement('span');
  wrap.className = 'rt-send';
  wrap.innerHTML = '<select title="Category"><option>Movies</option><option>TV</option></select>'
    + ' <button type="button">⇩ Send</button> <span class="rt-send-msg"></span>';
  const [sel, btn, msg] = [wrap.querySelector('select'), wrap.querySelector('button'), wrap.querySelector('.rt-send-msg')];
  btn.textContent = `⇩ Send to ${client}`;
  sel.value = p && p.series ? 'TV' : 'Movies';
  btn.onclick = async () => {
    btn.disabled = true;
    btn.classList.add('rt-busy');
    msg.textContent = 'sending…';
    const res = await sendTorrent(dl && dl.href, magnet && magnet.href, sel.value);
    btn.classList.remove('rt-busy');
    msg.textContent = res?.existing ? `Already in ${client} ✓`
      : res?.ok ? `added to ${sel.value} ✓` : `failed: ${res?.error || 'no .torrent or magnet link found'}`;
    btn.disabled = !!(res && res.ok);
  };
  (entries.get(a).badge || a).after(wrap);
}

// Sends the .torrent file (fetched with the rutracker login cookie) or, failing that, the magnet link.
async function torrentPayload(dlUrl, magnetUrl) {
  try {
    if (dlUrl) {
      const r = await fetch(dlUrl, { credentials: 'include' });
      const buf = await r.arrayBuffer();
      if (r.ok && new Uint8Array(buf)[0] === 0x64) return { torrent: toBase64(buf) }; // 'd' = bencoded
    }
  } catch { /* fall back to the magnet */ }
  return magnetUrl ? { magnet: magnetUrl } : null;
}

async function sendTorrent(dlUrl, magnetUrl, category) {
  const payload = await torrentPayload(dlUrl, magnetUrl);
  return payload ? send({ type: 'add', kind: category, ...payload }) : null;
}

// List rows: a small button. Category is TV for series, else Movies; Shift-click picks the other one.
// The .torrent is dl.php?t=<topic id> (the row's own link if it has one); the magnet, if needed,
// is read from the topic page.
function rowSendButton(e) {
  const t = (e.a.href.match(/[?&]t=(\d+)/) || [])[1];
  if (!t) return;
  const rowDl = e.row && e.row.querySelector('a.tr-dl, a.dl-stub, a[href*="dl.php?t="]');
  const dlUrl = rowDl ? rowDl.href : new URL(`dl.php?t=${t}`, e.a.href).href;
  const auto = e.p.series ? 'TV' : 'Movies';
  const other = auto === 'TV' ? 'Movies' : 'TV';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'rt-rowsend';
  btn.textContent = '⇩';
  btn.title = `Send to ${client} (${auto})\nShift-click: send to ${other}`;
  btn.onclick = async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const category = ev.shiftKey ? other : auto;
    btn.disabled = true;
    btn.classList.remove('rt-fail');
    btn.title = `Sending to ${client} (${category})…`;
    btn.textContent = '…';
    // A lost reply does not mean the add failed. Choose the payload before sending once.
    const payload = await rowPayload(e, dlUrl);
    const res = payload && await send({ type: 'add', kind: category, ...payload });
    const ok = !!(res && res.ok);
    btn.textContent = ok ? '✓' : '✗';
    btn.title = res?.existing ? `Already in ${client}`
      : ok ? `Added to ${client} (${category})` : `Failed: ${res?.error || 'no .torrent or magnet link found'}\nClick to try again`;
    btn.classList.toggle('rt-ok', ok);
    btn.classList.toggle('rt-fail', !ok);
    btn.disabled = ok;
  };
  e.sendButton = btn;
  place(e, 'send', btn, e.a);
}

async function rowPayload(e, dlUrl) {
  const payload = await torrentPayload(dlUrl, null);
  if (payload) return payload;
  try {
    const html = await (await fetch(e.a.href, { credentials: 'include' })).text();
    const m = html.match(/href="(magnet:\?xt=urn:btih:[^"]+)"/);
    if (m) return { magnet: m[1].replace(/&amp;/g, '&') };
  } catch { /* reported by the caller */ }
  return null;
}

// ---------- scan ----------

function scan(links) {
  let added = false;
  links.forEach((a) => {
    if (a.dataset.rtImdb) return;
    a.dataset.rtImdb = '1';
    const text = a.textContent.trim();
    const p = parseTitle(text, a);
    const list = a.matches(LIST_SELECTOR);
    const e = { a, text, p, list, row: list ? a.closest('tr') : null, idx: entries.size, state: null, res: null,
      years: list && p ? [p.year, p.yearEnd || p.year] : null };
    entries.set(a, e);
    if (e.years) added = true;
    if (settings.shortTitles && p) {
      const short = cleanTitle(text);
      if (short) {
        render(a, short);
        a.classList.add('rt-short');
        a.title = text; // full title on hover
      }
    }
    if (!list) { topicPage(a, p); return; }
    if (!p) return;
    slot(e);
    if (client) rowSendButton(e);
    if (helperUp) want(e); else io.observe(e.a);
  });
  refreshCinema?.();
  if (!added) return;
  if (!box) addFilterBox();
  if (minRating || sorted) wantAll();
  applyFilter(true);
}

function scanAdded(records) {
  const links = new Set();
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node.nodeType !== 1 || !node.isConnected) continue;
      if (node.matches(SELECTOR)) links.add(node);
      if (node.childElementCount) {
        for (const a of node.querySelectorAll(SELECTOR)) links.add(a);
      }
    }
  }
  if (links.size) scan(links);
}

Promise.all([
  chrome.storage.sync.get({ cinema: true, cinemaSize: 'large', cinemaGrid: false, cinemaGroup: true, cinemaLight: false,
    library: true, autoPages: true, posters: true, shortTitles: true, ratingCol: true, hideAdded: true }),
  chrome.storage.local.get(['yearMin', 'yearMax', 'minRating']),
  send({ type: 'mode' }),
]).then(([s, f, st]) => {
  settings = s;
  yearMin = f.yearMin || null;
  yearMax = f.yearMax || null;
  minRating = f.minRating || null;
  helperUp = !!(st && st.helper);
  client = (st && st.client) || null;
  hideAddedColumn();
  scan(document.querySelectorAll(SELECTOR));
  refreshCinema = startCinema();
  if (settings.autoPages) startPaging();
  new MutationObserver(scanAdded).observe(document.body, { childList: true, subtree: true });
});
