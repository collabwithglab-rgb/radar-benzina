/* utils.js — helpers puri condivisi (animazioni, escape, price format) */

/* ── Animated number counter ── */
function animateValue(el, target, suffix, duration, formatter) {
  const start = performance.now();
  const isFloat = target % 1 !== 0;
  const decimals = isFloat ? 4 : 0;
  function step(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = eased * target;
    el.textContent = (formatter ? formatter(current) : current.toFixed(decimals)) + suffix;
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ── Price counter animation ── */
function animatePrice(el, targetStr) {
  if (!el) return;
  const numVal = parseFloat(targetStr);
  if (isNaN(numVal)) { el.innerHTML = targetStr + '<span class="eur">\u20AC/L</span>'; return; }
  const start = performance.now();
  const duration = 1200;
  function step(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 4);
    const current = eased * numVal;
    el.innerHTML = current.toFixed(3) + '<span class="eur">\u20AC/L</span>';
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ── XSS sanitizer ── */
const _escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
function esc(s) { return String(s).replace(/[&<>"']/g, c => _escMap[c]); }

/* ── Prezzo con i 3 decimali esposti alla pompa, senza arrotondare ── */
function prezzoTesto(v) {
  if (v == null || isNaN(v)) return '---';
  return Number(v).toFixed(3);
}

/* ── Date dello storico ── */
function giorniTra(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/* Righe degli ultimi N giorni di calendario (non le ultime N righe:
   se manca qualche aggiornamento le due cose non coincidono). */
function storicoUltimi(storico, giorni) {
  if (!storico || !storico.length) return [];
  var fine = storico[storico.length - 1].data;
  return storico.filter(function(r) { return giorniTra(r.data, fine) < giorni; });
}

/* "ieri" solo se il confronto è davvero con il giorno prima, altrimenti "18/12". */
function giornoConfronto(prev, curr) {
  if (giorniTra(prev.data, curr.data) === 1) return 'ieri';
  var p = prev.data.split('-');
  return p[2] + '/' + p[1];
}

/* Il MIMIT pubblica ogni mattina i prezzi del giorno prima: questa è la data
   dei prezzi, non quella in cui il sito si è aggiornato. */
function dataPrezzi(d, esteso) {
  var u = d && d.mimit && d.mimit.data_ultimo;
  if (!u) return (d && d.orario) || '';
  if (!esteso) return u;
  var p = u.split('/');
  return new Date(Date.UTC(+p[2], p[1] - 1, +p[0])).toLocaleDateString('it-IT',
    { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}
