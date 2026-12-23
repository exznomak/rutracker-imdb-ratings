const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'imdb.js'), 'utf8');

function page({ name = 'Dune', type = 'Movie', year = '2021', release, pathname = '/title/tt1160419/' } = {}) {
  const script = { textContent: JSON.stringify({ '@type': type, datePublished: year }) };
  const h1 = {
    textContent: name, querySelector: () => null,
    parentElement: { querySelector: () => release ? { textContent: release } : null },
    after(link) { this.link = link; link.previousElementSibling = this; },
  };
  const document = {
    querySelector: selector => selector.startsWith('h1') ? h1 : null,
    querySelectorAll: () => [script],
    createElement: () => ({}),
  };
  vm.runInNewContext(source, { location: { pathname }, document, MutationObserver: class { observe() {} } });
  return h1.link;
}

test('IMDb film search opens the title and year in a separate tab', () => {
  const link = page();
  assert.equal(link.href, 'https://rutracker.org/forum/tracker.php?nm=Dune%202021');
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
});

test('localized titles and punctuation stay in one search parameter even without a year', () => {
  const name = 'Кино & Café #2 + ?';
  const link = page({ name, year: '', pathname: '/de/title/tt1234567/' });
  assert.deepEqual([...new URL(link.href).searchParams], [['nm', name]]);
});

test('series and miniseries use the premiere date when there is no visible year', () => {
  for (const type of ['TVSeries', 'TVMiniSeries']) {
    const link = page({ type, name: 'Breaking Bad', year: '2008-01-20' });
    assert.equal(link.href, 'https://rutracker.org/forum/tracker.php?nm=Breaking%20Bad%202008');
    assert.equal(link.target, '_blank');
  }
});

test('completed and ongoing series include only the first year of the displayed range', () => {
  for (const release of ['2008–2013', '2008–', '2008 - 2013']) {
    const link = page({ type: 'TVSeries', name: 'Breaking Bad', release });
    assert.equal(new URL(link.href).searchParams.get('nm'), 'Breaking Bad 2008');
  }
});

test('no search link on secondary pages, episodes or games', () => {
  assert.equal(page({ pathname: '/title/tt1234567/reviews/' }), undefined);
  for (const type of ['TVEpisode', 'VideoGame']) assert.equal(page({ type }), undefined);
});
