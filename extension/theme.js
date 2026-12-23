// Runs at document_start: put the Cinema Mode colors on the whole page before it paints (see theme.css).
// Cinema Mode's ☼ and the ☼ in the site menu share one setting, cinemaLight.
function applyTheme(s) {
  const html = document.documentElement;
  html.classList.toggle('rt-theme', s.siteTheme !== false);
  html.classList.toggle('rt-light', !!s.cinemaLight);
}

function addThemeButton() {
  const nav = document.getElementById('main-nav');
  if (!nav || nav.querySelector('.rt-theme-btn')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rt-theme-btn';
  b.textContent = '☼';
  b.title = 'Toggle light and dark theme';
  b.onclick = () => chrome.storage.sync.set({ cinemaLight: !document.documentElement.classList.contains('rt-light') });
  nav.prepend(b);
}

chrome.storage.sync.get({ siteTheme: true, cinemaLight: false }).then(applyTheme);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync' || !('siteTheme' in changes || 'cinemaLight' in changes)) return;
  const html = document.documentElement;
  applyTheme({
    siteTheme: 'siteTheme' in changes ? changes.siteTheme.newValue : html.classList.contains('rt-theme'),
    cinemaLight: 'cinemaLight' in changes ? changes.cinemaLight.newValue : html.classList.contains('rt-light'),
  });
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addThemeButton);
else addThemeButton();
