(() => {
  const titlePath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(tt\d+)\/?$/i;
  const heading = 'h1[data-testid="hero__pageTitle"], main h1';
  let link, lastPath, lastHeading;

  function titleQuery(h1, id) {
    let title;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(script.textContent); } catch { continue; }
      for (const node of [].concat(data?.['@graph'] || data)) {
        if (!node || !['Movie', 'TVSeries', 'TVMiniSeries', 'TVEpisode', 'VideoGame'].includes(node['@type'])) continue;
        const ref = node.url?.match?.(/\/title\/(tt\d+)/);
        if (ref && ref[1] !== id) continue;
        if (['TVEpisode', 'VideoGame'].includes(node['@type'])) return null;
        title = node;
        break;
      }
      if (title) break;
    }
    const type = title?.['@type'] || document.querySelector('meta[property="og:type"]')?.content;
    if (!['Movie', 'video.movie', 'TVSeries', 'TVMiniSeries', 'video.tv_show'].includes(type)) return null;
    const name = (h1.querySelector('span') || h1).textContent.trim().replace(/\s+/g, ' ');
    if (!name) return null;
    // For a series range (2008–2013 or 2022–), use only the premiere year.
    const release = h1.parentElement.querySelector('a[href*="/releaseinfo"]');
    const year = release?.textContent.match(/\b\d{4}\b/)?.[0] || title?.datePublished?.match?.(/^\d{4}/)?.[0];
    return year ? name + ' ' + year : name;
  }

  function update() {
    const path = location.pathname;
    const id = path.match(titlePath)?.[1];
    const h1 = id && document.querySelector(heading);
    lastPath = path;
    lastHeading = h1;
    const query = h1 && titleQuery(h1, id);
    if (!query) {
      link?.remove();
      link = null;
      return;
    }
    if (!link) link = document.createElement('a');
    link.className = 'rt-film-search';
    link.href = 'https://rutracker.org/forum/tracker.php?nm=' + encodeURIComponent(query);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (!link.textContent) link.textContent = 'Search RuTracker';
    link.title = 'Search RuTracker for ' + query;
    if (link.previousElementSibling !== h1) h1.after(link);
  }

  // IMDb can replace its heading during hydration and client-side navigation.
  const metadata = 'script[type="application/ld+json"], a[href*="/releaseinfo"], meta[property="og:type"]';
  function relevant(record) {
    const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (lastHeading?.contains(target) || target?.matches(metadata)) return true;
    for (const n of record.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(metadata) || (!lastHeading && (n.matches(heading) || n.querySelector(heading)))) return true;
    }
    return false;
  }

  let scheduled = false;
  new MutationObserver(records => {
    if (scheduled) return;
    if (lastPath === location.pathname && (!link || link.isConnected)
      && (!lastHeading || lastHeading.isConnected) && !records.some(relevant)) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; update(); }, 40);
  }).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  update();
})();
