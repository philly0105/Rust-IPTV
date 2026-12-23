// Paints the first frame in the saved theme (index.html loads this blocking,
// before the app's module script; CSP is script-src 'self', so it cannot be
// inline). Mirrors src/shell/theme.tsx, which stays the source of truth once
// it loads: same localStorage keys, 'system' resolves dark unless the OS asks
// for light, OLED only while dark, UI scale clamped to 0.9-1.25 times the
// window's share. Also paints the room the app was last in (src/shell/ambient.ts),
// so a launch does not start in one colour and turn to another.
(function () {
  var html = document.documentElement;
  // index.html has one theme-color per OS colour scheme; both get the app's colour, so the one
  // the browser picks matches the theme the user chose.
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  var COLORS = { dark: '#1b2a21', light: '#324238', oled: '#000000' };
  function color(resolved, oled) {
    var room = html.style.getPropertyValue('--color-bg').trim();
    return room || (resolved === 'light' ? COLORS.light : oled ? COLORS.oled : COLORS.dark);
  }
  function sync() {
    var value = color(html.getAttribute('data-theme'), html.hasAttribute('data-oled'));
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', value);
  }
  try {
    var stored = localStorage.getItem('tsrust.theme');
    var prefersLight = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    var resolved = stored === 'light' || stored === 'dark' ? stored : prefersLight ? 'light' : 'dark';
    var a = {};
    try {
      a = JSON.parse(localStorage.getItem('tsrust.appearance') || '{}') || {};
    } catch (e) {
      a = {};
    }
    var oled = a.oledBlack === true && resolved === 'dark';
    html.setAttribute('data-theme', resolved);
    if (oled) html.setAttribute('data-oled', '');
    if (/^(amber|teal|violet|rose|lime|sky|coral)$/.test(a.accent)) html.setAttribute('data-accent', a.accent);
    if (a.density === 'comfortable' || a.density === 'compact') html.setAttribute('data-density', a.density);
    // One rem in px: 16, growing with the window from 1440 px wide to 21, and 24 on a 4K screen at
    // 100 % (theme.tsx viewportScaleFactor).
    var w = window.innerWidth;
    var rem = w >= 3000 && window.innerHeight >= 1600 ? 24 : Math.round(Math.min(21, Math.max(16, 16 + (w - 1440) * 0.0045)) / 0.25) * 0.25;
    var scale = typeof a.uiScale === 'number' && isFinite(a.uiScale) ? Math.min(1.25, Math.max(0.9, a.uiScale)) : 1;
    html.style.setProperty('--ui-scale', String(Math.round((scale * rem * 10000) / 15) / 10000));
    // The room the app was last in, when it was worked out for the theme this launch is in.
    var room = JSON.parse(localStorage.getItem('tsrust.room') || 'null');
    if (room && room.tokens && room.theme === (oled ? 'oled' : resolved)) {
      for (var token in room.tokens) {
        var value = room.tokens[token];
        if (/^[a-z0-9-]+$/.test(token) && /^(#[0-9a-f]{6}|rgb\([0-9. /]+\))$/.test(value)) html.style.setProperty('--color-' + token, value);
      }
    }
  } catch (e) {
    // Storage blocked: the dark default in index.html stands.
  }
  // Also when storage is blocked: the page is dark then, whatever the OS scheme.
  sync();
  // Keeps the browser chrome colour in step when the theme or the room changes later.
  if (metas.length && typeof MutationObserver === 'function') {
    new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ['data-theme', 'data-oled', 'style'] });
  }
})();
