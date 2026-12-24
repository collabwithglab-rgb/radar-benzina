/* theme.js — theme toggle (light/dark) */

/* ── Theme toggle ── */
(function() {
  const html = document.documentElement;
  const toggle = document.getElementById('themeToggle');
  const metaColor = document.getElementById('metaThemeColor');
  let saved = null;
  try { saved = localStorage.getItem('rb-theme'); } catch (_) {}
  if (saved) {
    html.setAttribute('data-theme', saved);
    if (metaColor) metaColor.content = saved === 'light' ? '#f8fafb' : '#0a0f1a';
  }
  if (!toggle) return;
  function syncLabel(theme) {
    toggle.setAttribute('aria-label', theme === 'light' ? 'Passa al tema scuro' : 'Passa al tema chiaro');
  }
  syncLabel(html.getAttribute('data-theme') || 'dark');
  toggle.addEventListener('click', () => {
    const current = html.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    try { localStorage.setItem('rb-theme', next); } catch (_) {}
    if (metaColor) metaColor.content = next === 'light' ? '#f8fafb' : '#0a0f1a';
    syncLabel(next);
    setTimeout(() => {
      if (typeof renderSparklines === 'function') renderSparklines();
      if (typeof drawTrendChart === 'function') {
        drawTrendChart(typeof activeTrendMode !== 'undefined' ? activeTrendMode : 'both');
      }
    }, 50);
  });
})();
