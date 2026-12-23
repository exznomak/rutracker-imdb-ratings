// Follow the site's own links so search IDs, filters and page sizes stay intact.
function nextResultsPage(doc, base) {
  const current = new URL(base);
  const offset = Number(current.searchParams.get('start') || 0);
  let best = Infinity, next = null;
  for (const a of doc.querySelectorAll('a[href*="start="], link[rel="next"][href]')) {
    let url;
    try { url = new URL(a.getAttribute('href'), current); } catch { continue; }
    if (url.origin !== current.origin || url.pathname !== current.pathname || url.username || url.password) continue;
    if (current.pathname.endsWith('/viewforum.php') && url.searchParams.get('f') !== current.searchParams.get('f')) continue;
    const start = Number(url.searchParams.get('start'));
    if (!Number.isSafeInteger(start) || start <= offset || start >= best) continue;
    url.hash = '';
    next = url.href;
    best = start;
  }
  return next;
}

function resultRows(doc, search) {
  const root = search ? doc.querySelector('#tor-tbl') : doc;
  const groups = new Map();
  for (const a of root?.querySelectorAll(LIST_SELECTOR) || []) {
    const id = a.getAttribute('href')?.match(/[?&]t=(\d+)/)?.[1];
    const row = a.closest('tr');
    const body = row?.parentElement;
    if (!id || body?.tagName !== 'TBODY') continue;
    if (!groups.has(body)) groups.set(body, new Map());
    groups.get(body).set(id, row);
  }
  return [...groups.values()].sort((a, b) => b.size - a.size)[0];
}

async function resultsDocument(url) {
  const res = await fetch(url, { credentials: 'same-origin', mode: 'same-origin',
    signal: AbortSignal.timeout(15000) });
  if (!res.ok || new URL(res.url).pathname !== new URL(url).pathname) throw Error('Unexpected page');
  const charset = res.headers.get('content-type')?.match(/charset=["']?([\w-]+)/i)?.[1];
  const html = new TextDecoder(charset || document.characterSet).decode(await res.arrayBuffer());
  return new DOMParser().parseFromString(html, 'text/html');
}

function cleanResultRow(row) {
  row.querySelectorAll('script,style,iframe,object,embed,link,base,meta,svg,math,form').forEach(el => el.remove());
  for (const el of [row, ...row.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      if (/^on|^formaction$/i.test(attr.name) ||
          (/^(href|src)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
    }
  }
  return row;
}

function startPaging() {
  if (!/\/(tracker|viewforum|search)\.php$/.test(location.pathname)) return;
  const search = !!document.querySelector('#tor-tbl');
  const rows = resultRows(document, search);
  let next = nextResultsPage(document, location.href);
  if (!rows || !next) return;
  const seen = new Set(rows.keys());
  const table = rows.values().next().value.closest('table');
  let last = [...rows.values()].at(-1);
  const bar = document.createElement('div');
  bar.className = 'rt-paging';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Load next page';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  bar.append(button, status);
  table.after(bar);
  let busy = false, failed = false, pages = 1;

  async function load() {
    if (busy || !next || !table.isConnected) return;
    busy = button.disabled = true;
    status.textContent = 'Loading…';
    try {
      const doc = await resultsDocument(next);
      const incoming = resultRows(doc, search);
      if (!incoming) throw Error('No results table');
      const fresh = [...incoming].filter(([id]) => !seen.has(id));
      if (!fresh.length) throw Error('Repeated page');
      const following = nextResultsPage(doc, next);
      const fragment = document.createDocumentFragment();
      for (const [, row] of fresh) fragment.append(cleanResultRow(row));
      // Sorting moves rows. Append after the final result slot, before any footer.
      const body = last.parentElement;
      last = [...body.rows].reverse().find(r => r.querySelector(LIST_SELECTOR)) || last;
      last.after(fragment);
      last = fresh.at(-1)[1];
      for (const [id] of fresh) seen.add(id);
      hideAddedColumn();
      next = following;
      failed = false;
      button.hidden = !next;
      button.textContent = 'Load next page';
      status.textContent = ++pages + ' pages loaded' + (next ? '' : ' · End of results');
      if (!next) window.removeEventListener('scroll', onScroll);
    } catch {
      failed = true;
      button.textContent = 'Retry';
      status.textContent = 'Could not load more results. You can still use the page links.';
    } finally {
      busy = button.disabled = false;
    }
  }

  // Require another downward scroll before fetching again, even when filters hide a whole page.
  let previous = window.scrollY;
  function onScroll() {
    const down = window.scrollY > previous;
    previous = window.scrollY;
    if (down && !busy && !failed && bar.getBoundingClientRect().top < innerHeight + 450) load();
  }
  button.onclick = load;
  window.addEventListener('scroll', onScroll, { passive: true });
}
