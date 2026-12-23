const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(require.resolve('../paging.js'), 'utf8'), ctx);
const links = (...urls) => ({ querySelectorAll: () => urls.map(url => ({ getAttribute: () => url })) });
const base = 'https://rutracker.org/forum/';

test('choose nearest forward offset and preserve encoded search', () => {
  const next = ctx.nextResultsPage(links('?start=200', '?start=50', '?start=100&nm=%D4#results',
    'https://example.com/forum/tracker.php?start=51', 'viewtopic.php?t=1&start=52'),
    base + 'tracker.php?start=50');
  assert.equal(next, base + 'tracker.php?start=100&nm=%D4');
});

test('stay in the same forum and stop at the last page', () => {
  const page = base + 'viewforum.php?f=7&start=50';
  assert.equal(ctx.nextResultsPage(links('?f=8&start=100', '?f=7&start=0', '?f=7&start=bad'), page), null);
  assert.equal(ctx.nextResultsPage(links('?f=7&start=100'), page), base + 'viewforum.php?f=7&start=100');
});
