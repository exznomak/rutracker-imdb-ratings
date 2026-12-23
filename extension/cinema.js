// Alternate presentation of the same result rows. The site's table stays in place for paging.
function cinemaRelease(e) {
  const text = e.text;
  const size = e.row.querySelector('.tor-size, .small.tr-dl, .tr-dl, .dl-stub, [data-size]')?.textContent || e.row.textContent;
  const unit = /([\d.,]+)\s*([KMGTКМГТ])(?:i?B|Б)/i;
  const match = size.match(unit) || e.row.textContent.match(unit);
  const gb = match ? Number(match[1].replace(',', '.')) * 1024 ** ('KMGTКМГТ'.indexOf(match[2].toUpperCase()) % 4 - 2) : null;
  const seed = e.row.querySelector('.seedmed, .seed, .seeds, .seeders, [data-seeds]')?.textContent.replace(/\D/g, '');
  const quality = /\b(2160p?|4k|UHD)\b/i.test(text) ? '4K' : text.match(/\b(1080[pi]?|720p?|480p?)\b/i)?.[0].toLowerCase().replace(/(\d)$/, '$1p');
  const source = /remux/i.test(text) ? 'REMUX' : /web[ .-]?dl/i.test(text) ? 'WEB-DL' : /web[ .-]?rip/i.test(text) ? 'WEBRip' : /bdrip/i.test(text) ? 'BDRip' : /blu[ -]?ray/i.test(text) ? 'BluRay' : '';
  const hdr = /Dolby[ .-]?Vision|\bDV\b/i.test(text) ? 'Dolby Vision' : text.match(/\b(?:HDR10\+?|HDR|SDR)/i)?.[0].toUpperCase();
  const audio = /Atmos/i.test(text) ? 'ATMOS' : text.match(/DTS[ -]?HD|TrueHD|DD\+|DTS|AC3/i)?.[0].toUpperCase().replace(/^DTS ?HD$/, 'DTS-HD');
  const title = cleanTitle(text)?.filter(([k]) => k === 'name' || k === 'series').map(([,s]) => s).join(' / ');
  return { quality, source, hdr, audio, gb, size: match?.[0], seed, title: title || e.p?.titles[0] || text };
}

function cinemaGroups(items, grouped) {
  const groups = new Map();
  for (const e of items) {
    const key = grouped && e.res?.id ? e.res.id : String(e.idx);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  return groups;
}

// Keep the full 2:3 poster visible, even over a clipped or scrolling table.
function posterBounds(rect, vw, vh) {
  const gap = 12;
  const width = Math.floor(Math.min(420, vw - 2 * gap, (vh - 2 * gap) * 2 / 3));
  if (width <= rect.width) return null;
  const height = width * 1.5;
  const clamp = (n, max) => Math.max(gap, Math.min(n, max - gap));
  const right = rect.right + gap;
  const left = right + width + gap <= vw ? right : rect.left - width - gap;
  return { width, height, left: clamp(left, vw - width),
    top: clamp(rect.top + (rect.height - height) / 2, vh - height) };
}

function installPosterPreview(root) {
  const preview = document.createElement('img');
  preview.id = 'preview';
  preview.popover = 'manual';
  preview.alt = '';
  preview.referrerPolicy = 'no-referrer';
  root.append(preview);
  let target, timer, large;
  function close() {
    clearTimeout(timer);
    target = large = null;
    if (preview.matches(':popover-open')) preview.hidePopover();
    preview.removeAttribute('src');
  }
  function show(img) {
    if (!img.isConnected || !img.naturalWidth || !img.matches(':hover')) return;
    const bounds = posterBounds(img.getBoundingClientRect(), document.documentElement.clientWidth, innerHeight);
    if (!bounds) return;
    for (const [name, value] of Object.entries(bounds)) preview.style[name] = value + 'px';
    // Paint the cached thumbnail first. Keep it if the larger file is unavailable.
    preview.src = img.src;
    preview.showPopover();
    const url = img.src.replace('/poster/small/', '/poster/medium/');
    if (url === img.src) return;
    const hi = large = new Image();
    hi.referrerPolicy = 'no-referrer';
    hi.onload = () => {
      if (large === hi && hi.naturalWidth > img.naturalWidth) preview.src = url;
    };
    hi.src = url;
  }
  root.addEventListener('pointerover', ev => {
    if (ev.pointerType === 'touch' || !ev.target.matches('.poster img')) return;
    close();
    const img = target = ev.target;
    timer = setTimeout(() => show(img), 150);
  });
  root.addEventListener('pointerout', ev => { if (ev.target === target) close(); });
  root.addEventListener('pointercancel', close);
  window.addEventListener('scroll', close, true);
  window.addEventListener('resize', close);
  window.addEventListener('blur', close);
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
  return () => { if (target && (!target.isConnected || !target.matches(':hover'))) close(); };
}

function startCinema() {
  const first = [...entries.values()].find(e => e.list && e.row && e.p && e.a.closest('#tor-tbl')) ||
    [...entries.values()].find(e => e.list && e.row && e.p);
  if (!first || !/\/(tracker|viewforum|search)\.php$/.test(location.pathname)) return;
  const table = first.row.closest('table');
  if (!table) return;
  const host = document.createElement('div');
  table.before(host);
  const root = host.attachShadow({ mode: 'closed' });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const opts = (label, values) => `<select aria-label="${label}" data-field="${label}"><option value="">${label}</option>${values.map(v=>`<option>${v}</option>`).join('')}</select>`;
  root.innerHTML = `<style>${CINEMA_STYLE}</style>
    <button id="enter">▰ Cinema Mode</button>
    <section>
    <header><strong><b>◩</b> RuTracker</strong><span>Cinema Mode</span>
      <input id="query" type="search" aria-label="Search loaded titles" placeholder="Search loaded titles, directors, cast…">
      <button id="theme" title="Toggle light and dark theme">☼</button><button id="exit">Classic view</button></header>
    <nav><button data-type="" class="on">All</button><button data-type="movie">Movies</button><button data-type="series">TV Shows</button>
      <select id="size" class="push" aria-label="Poster size"><option value="large">Large posters</option><option value="medium">Medium posters</option><option value="compact">Compact posters</option></select>
      <button id="list" title="List view">☰</button><button id="grid" title="Grid view">⊞</button></nav>
    <div id="tools">
      <label>Year <input id="from" type="number" placeholder="from" min="1880" max="2100"> – <input id="to" aria-label="To year" type="number" placeholder="to" min="1880" max="2100"></label>
      <label>IMDb ≥ <input id="min" type="number" min="0" max="10" step=".1" placeholder="any"></label>
      ${opts('Genre', ['Action','Adventure','Animation','Biography','Comedy','Crime','Documentary','Drama','Family','Fantasy','History','Horror','Music','Mystery','Romance','Sci-Fi','Sport','Thriller','War','Western'])}
      ${opts('Quality',['4K','1080p','1080i','720p','480p'])}${opts('HDR',['HDR10','HDR10+','HDR','Dolby Vision','SDR'])}
      <button id="filters" aria-expanded="false">☷ Filters</button><button id="reset">Reset</button>
      <button id="group" class="push">Grouped</button>
      <select id="sort" aria-label="Sort by"><option>Page order</option><option>IMDb ↓</option><option>Newest first</option><option>Most seeders</option><option>Smallest file</option></select>
    </div>
    <div id="extra" hidden>${opts('Source',['REMUX','BluRay','BDRip','WEB-DL','WEBRip'])}${opts('Audio',['ATMOS','DTS-HD','TRUEHD','DD+','DTS','AC3'])}
      ${opts('Kodi',['Hide watched','Hide in Kodi','In Kodi only'])}
      <label>Max GB <input type="number" min="0" data-field="max"></label>
      <label>Min seeds <input type="number" min="0" data-field="seed"></label>
      <label>Min votes <input type="number" min="0" data-field="votes"></label></div>
    <main></main></section>`;
  const $ = s => root.querySelector(s);
  const all = s => [...root.querySelectorAll(s)];
  const checkPreview = installPosterPreview(root);
  const main = $('main'), section = $('section');
  const expanded = new Set(), meta = new Map(), pending = new Set();
  let active = settings.cinema, grouped = settings.cinemaGroup, grid = settings.cinemaGrid;
  let type = '', frame = 0, rows = new Map();
  const update = () => {
    if (active && !frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (!active) return;
      try { render(); } catch {
        // An unusual result row must never leave the user with an empty page.
        toggle(false);
        console.warn('Cinema Mode could not render this list. Restored Classic view.');
      }
    });
  };
  const save = values => chrome.storage.sync.set(values);
  function toggle(value) {
    active = value;
    section.hidden = !active;
    $('#enter').hidden = active;
    table.classList.toggle('rt-cinema-hidden', active);
    box?.classList.toggle('rt-cinema-hidden', active);
    if (active) {
      $('#from').value = yearMin || '';
      $('#to').value = yearMax || '';
      $('#min').value = minRating || '';
      update();
    } else {
      observer.disconnect();
      main.replaceChildren();
      checkPreview();
    }
  }

  // Visible cards drive lookups while the original rows are hidden.
  async function request(e) {
    if (!e.p) return;
    if (!e.state) want(e);
    const id = e.res?.id;
    if (!settings.posters || !id || meta.has(id) || pending.has(id) || pending.size >= 5) return;
    pending.add(id);
    const art = await send({type:'artwork', id, series:e.p.series});
    meta.set(id, art || {});
    pending.delete(id);
    update();
  }
  const observer = new IntersectionObserver(changes => {
    for (const x of changes) if (active && x.isIntersecting) {
      const e = rows.get(x.target.dataset.row);
      if (e) request(e);
    }
  }, {rootMargin:'350px'});
  const tags = r => [r.quality,r.source,r.hdr,r.audio].map((v,i) => v ? `<em class="t${i}">${esc(v)}</em>` : '').join('');
  const stats = r => `<div class="stat">${esc(r.size || '—')}<small>${r.seed ? '↑ '+r.seed+' seeds' : ''}</small></div>`;
  function action(e) {
    const b = e.sendButton;
    return (b ? `<button class="send" data-send="${e.idx}" title="${esc(b.title+' · '+e.text)}" ${b.disabled?'disabled':''}>${esc(b.textContent)}</button>` : '');
  }
  function link(e, label) {
    const url = new URL(e.a.href, location.href);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return esc(label);
    return `<a href="${esc(url.href)}" title="${esc(e.text)}">${esc(label)}</a>`;
  }
  function card(key, group) {
    const e = group[0], r = e.release, a = meta.get(e.res?.id) || {}, lib = e.library;
    const open = expanded.has(key);
    const poster = a.poster ? `<img referrerpolicy="no-referrer" loading="lazy" src="${esc(a.poster)}" alt="">` : '';
    const rating = e.res ? `<a class="stat rating" target="_blank" rel="noopener noreferrer" href="https://www.imdb.com/title/${esc(e.res.id)}/">★ ${e.res.rating.toFixed(1)}<small>${e.res.votes ? compact(e.res.votes)+' votes' : 'IMDb'}</small></a>` : '';
    const runtime = a.runtime?.replace(/^(\d+) min$/, (_, n) => n >= 60 ? Math.floor(n / 60) + 'h ' + n % 60 + 'm' : n + 'm');
    const by = [a.director || e.a.querySelector('.rt-director')?.textContent, runtime].filter(Boolean).join(' · ');
    return `<div class="card">
      ${settings.posters && e.p ? `<div class="poster"><span>◩</span>${poster}</div>` : ''}
      <div class="info"><div class="title">${link(e,r.title)} <span>${e.p?.year || ''}</span>
      ${lib ? `<em class="${lib.watched?'t1':'t0'}">✓ ${lib.watched?'Watched':'In Kodi'}</em>` : ''}</div>
      <div class="sub">${esc(by)}</div><div>${esc(a.genres?.join(' · '))}</div>
      <p title="${esc(a.description)}">${esc(a.description)}</p><div class="tags">${tags(r)}</div></div>
      <div class="actions">${rating}${stats(r)}
      <button data-open="${esc(key)}" aria-expanded="${open}">${group.length} release${group.length===1?'':'s'} ${open?'⌃':'⌄'}</button>
      ${action(e)}</div></div>
      ${open ? `<div class="versions">${a.cast ? `<p>Cast · ${esc(a.cast)}</p>` : ''}${group.map(v=>`<div class="version">${link(v,v.text)}${stats(v.release)}${action(v)}</div>`).join('')}</div>` : ''}`;
  }

  function render() {
    rows = new Map();
    const filter = Object.fromEntries(all('[data-field]').map(el=>[el.dataset.field,el.value]));
    const q = $('#query').value.trim().toLowerCase();
    const sort = $('#sort').selectedIndex;
    const visible = [];
    let waiting = false;
    for (const e of entries.values()) {
      if (!e.list || !e.row || !e.a.isConnected || e.row.closest('table') !== table) continue;
      rows.set(String(e.idx),e);
      e.release ||= cinemaRelease(e);
      const r = e.release;
      if (type && (!e.p || e.p.series !== (type === 'series'))) continue;
      if (e.p && ((+$('#from').value && (e.p.yearEnd || e.p.year) < +$('#from').value) ||
          (+$('#to').value && e.p.year > +$('#to').value))) continue;
      if (['Quality','Source','HDR','Audio'].some(k=>filter[k] && filter[k] !== r[k.toLowerCase()])) continue;
      if ((filter.max && (r.gb == null || r.gb > +filter.max)) || (filter.seed && !(+r.seed >= +filter.seed))) continue;
      const art = meta.get(e.res?.id);
      const searchMiss = q && ![e.text,art?.director,art?.cast,e.res?.title].join(' ').toLowerCase().includes(q);
      if (filter.Genre || searchMiss || filter.Kodi || filter.votes || +$('#min').value || sort===1) {
        if (e.p && !e.state) want(e);
        if (e.p && e.state !== 'done') waiting = true;
        if ((filter.Genre || searchMiss) && settings.posters && e.res?.id && !art) {
          request(e);
          waiting = true;
        }
      }
      if (searchMiss || (filter.Genre && !art?.genres?.includes(filter.Genre))) continue;
      if ((filter.Kodi==='Hide watched' && e.library?.watched) || (filter.Kodi==='Hide in Kodi' && e.library) ||
          (filter.Kodi==='In Kodi only' && !e.library)) continue;
      if ((filter.votes && !(e.res?.votes >= +filter.votes)) || (e.res && e.res.rating < +$('#min').value)) continue;
      visible.push(e);
    }
    visible.sort((a,b)=>[0,(b.res?.rating||0)-(a.res?.rating||0),(b.p?.year||0)-(a.p?.year||0),
      (+b.release.seed||0)-(+a.release.seed||0),(a.release.gb??Infinity)-(b.release.gb??Infinity)][sort] || a.idx-b.idx);
    const groups = cinemaGroups(visible,grouped);
    const old = new Map([...main.children].map(n=>[n.dataset.key,n]));
    let cursor = main.firstElementChild;
    for (const [key,group] of groups) {
      const el = old.get(key) || document.createElement('article');
      old.delete(key);
      el.dataset.key = key;
      el.dataset.row = group[0].idx;
      const html = card(key,group);
      if (el.lastHTML !== html) {
        el.innerHTML = html;
        el.lastHTML = html;
      }
      if (el !== cursor) main.insertBefore(el,cursor);
      cursor = el.nextElementSibling;
    }
    for (const el of old.values()) el.remove();
    main.dataset.empty = waiting ? 'Looking up titles…' : 'No matching results. Try Reset or load the next page.';
    observer.disconnect();
    for (const el of main.children) {
      const e = rows.get(el.dataset.row);
      if (e.p && (!e.state || (settings.posters && e.res?.id && !meta.has(e.res.id)))) observer.observe(el);
    }
    checkPreview();
    main.classList.toggle('grid',grid);
    section.dataset.size = $('#size').value;
    $('#group').textContent = grouped ? 'Grouped' : 'Separate';
    for (const [id,on] of [['group',grouped],['list',!grid],['grid',grid]]) {
      $('#'+id).classList.toggle('on',on);
      $('#'+id).setAttribute('aria-pressed',String(on));
    }
    for (const b of all('[data-type]')) b.classList.toggle('on',b.dataset.type===type);
  }
  root.addEventListener('error',ev=>{if(ev.target.tagName==='IMG')ev.target.hidden=true;},true);
  root.addEventListener('click',async ev=>{
    const b = ev.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.send != null) {
      const original = rows.get(d.send)?.sendButton;
      if (!original || original.disabled) return;
      b.disabled = true;
      const job = original.onclick(ev);
      update();
      try { await job; } finally { update(); }
      return;
    }
    if (d.open != null) {
      if (expanded.has(d.open)) expanded.delete(d.open); else expanded.add(d.open);
    }
    if (d.type != null) type = d.type;
    switch(b.id) {
      case 'enter': case 'exit': toggle(!active); save({cinema:active}); return;
      case 'list': case 'grid': grid = b.id==='grid'; save({cinemaGrid:grid}); break;
      case 'group': grouped = !grouped; save({cinemaGroup:grouped}); break;
      case 'theme': save({cinemaLight:!section.classList.contains('light')}); break;
      case 'filters':
        $('#extra').hidden = !$('#extra').hidden;
        b.setAttribute('aria-expanded',String(!$('#extra').hidden));
        break;
      case 'reset':
        for (const el of all('input, [data-field]')) el.value = '';
        $('#sort').selectedIndex = 0;
        type = '';
        break;
    }
    update();
  });
  root.addEventListener('input',ev=>{
    if (ev.target.id==='size') save({cinemaSize:ev.target.value});
    update();
  });
  $('#size').value = settings.cinemaSize;
  section.classList.toggle('light',settings.cinemaLight);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && 'cinemaLight' in changes) section.classList.toggle('light', !!changes.cinemaLight.newValue);
  });
  if (!settings.posters) $('[data-field="Genre"]').hidden = true;
  if (!helperUp || !settings.library) $('[data-field="Kodi"]').hidden = true;
  toggle(active);
  return update;
}

const CINEMA_STYLE = `
:host{display:block;min-width:0;text-align:left;white-space:normal;letter-spacing:normal}
*{box-sizing:border-box}
[hidden]{display:none!important}
section,#enter{--bg:#101216;--card:#191c22;--line:#333942;--fg:#f3f5fa;--sub:#abb5c3;--mint:#83e9c4;--blue:#95c8ff;--gold:#ffce54;--purple:#d6b4ff;
 color-scheme:dark;font:14px/1.45 "Segoe UI",Arial,sans-serif;color:var(--fg);background:var(--bg)}
section{padding:14px;border-radius:10px;container-type:inline-size}
section.light{color-scheme:light;--bg:#eff2f6;--card:white;--line:#cdd5df;--fg:#152132;--sub:#526478;--mint:#00694c;--blue:#165895;--gold:#925500;--purple:#754099}
button,select,input,#enter{color:inherit;background:var(--card);font:inherit;font-size:13px;padding:7px 10px;border:1px solid var(--line);border-radius:7px;min-width:0}
button,select,#enter{cursor:pointer}
button:hover,button.on,#enter{color:var(--mint);border-color:var(--mint)}
#enter{background:#15241f;margin:6px 0}
button:disabled{opacity:.65;cursor:default}
button.on{background:color-mix(in srgb,var(--mint) 12%,transparent)}
header,nav,#tools,#extra,.card,.version,.actions,.tags{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,nav{padding:6px 0 12px;border-bottom:1px solid var(--line)}
header{font-size:18px}strong{font-size:21px}b,.send{color:var(--mint)}
#query{flex:1;margin-left:12px;max-width:540px;min-width:160px}
#theme{font-size:19px;padding:3px 9px;margin-left:auto}
nav{padding:10px 0}
nav [data-type]{background:none!important;border:0;border-bottom:2px solid transparent;border-radius:0;font-size:16px;font-weight:600}
nav [data-type].on{border-color:var(--mint)}
.push{margin-left:auto}
#tools,#extra{padding:10px 0;gap:7px;font-size:13px}
#tools{position:sticky;top:0;z-index:2;background:var(--bg)}
label{white-space:nowrap}
input[type=number]{width:68px;padding:6px 4px}
main{--w:128px;display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
[data-size=medium] main{--w:96px}
[data-size=compact] main{--w:64px}
main:empty:before{content:attr(data-empty);padding:25px;text-align:center}
article{border:1px solid var(--line);border-radius:10px;background:var(--card);overflow:hidden;min-width:0}
.card{padding:10px;gap:17px;flex-wrap:nowrap}
.poster{width:var(--w);aspect-ratio:2/3;flex:none;position:relative;display:grid;place-items:center;background:var(--bg);border-radius:6px;overflow:hidden;color:var(--sub);font-size:30px}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .22s}
#preview{position:fixed;inset:auto;margin:0;padding:0;max-width:none;max-height:none;pointer-events:none;
  object-fit:contain;background:#101216;border:0;border-radius:9px;box-shadow:0 12px 46px #000a,0 0 0 1px #ffffff40}
#preview::backdrop{pointer-events:none;background:transparent}
.info{flex:1;min-width:0;overflow-wrap:anywhere}
.title{font-size:22px;line-height:1.24;font-weight:700;margin:2px 0 6px}
a{color:inherit;text-decoration:none}
a:hover{color:var(--mint);text-decoration:underline}
.title span,.sub,small,p{color:var(--sub);font-weight:400}
.title span{font-size:17px;margin:0 6px}
.sub{margin:3px 0}
p{margin:7px 0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.tags{gap:6px;margin-top:9px}
em{display:inline-block;font:600 12px/1.3 "Segoe UI",sans-serif;border:1px solid currentColor;border-radius:5px;padding:2px 6px;vertical-align:middle}
.t0{color:var(--mint)}.t1{color:var(--blue)}.t2,.rating{color:var(--gold)}.t3{color:var(--purple)}
.actions{justify-content:flex-end;flex:none}
.stat{display:block;text-align:center;min-width:90px;padding:8px 10px;border-left:1px solid var(--line);font-weight:600;font-size:16px;white-space:nowrap}
.rating{font-size:20px}
small{display:block;font-size:12px}
.send{font-size:21px;line-height:1;border-color:var(--mint);min-width:38px}
.versions{padding:0 14px 8px}
.version{padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.version a{flex:1;overflow-wrap:anywhere}
.grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,calc(var(--w) + 100px)),1fr));align-items:start}
.grid .card{display:block}
.grid .poster{width:100%;margin-bottom:10px}
.grid .title,[data-size=compact] .title{font-size:17px}
.grid .actions{justify-content:space-between;margin-top:10px;gap:5px}
.grid .stat{min-width:0;border:0;padding:2px;font-size:14px}
.grid p,[data-size=compact] .info p{display:none}
.grid .info{font-size:12px}
@container(max-width:980px){.card{display:grid;grid-template-columns:auto 1fr;gap:8px 14px}.poster{grid-row:1/3}.actions{justify-content:flex-start;gap:8px}.stat{padding:2px 6px;border:0;min-width:0}.title{font-size:19px}.card:not(:has(.poster)){grid-template-columns:1fr}}
@container(max-width:610px){.card{display:flex;flex-wrap:wrap}.poster{width:min(var(--w),30%)}.info{min-width:60%}.actions{width:100%;justify-content:space-between}.stat,.rating{font-size:14px}.title{font-size:16px}#tools{position:static}.sub,.info{font-size:12px}#query{margin:0;flex-basis:100%}.version a{flex-basis:100%}}
`;
