/* render-prices.js — rendering card prezzi, ticker, trend delta, trend badge.
   Dipende da: state.js (siteData), utils.js (prezzoTesto, esc, animatePrice),
               sparklines.js (renderSparklines). */

/* ── Info Ticker ── */
function renderTicker(d) {
  const track = document.getElementById('tickerTrack');
  if (!track || !d.medie) return;
  const items = [];
  items.push({ icon: '\u26FD', label: 'Benzina Sicilia', value: prezzoTesto(d.medie.benzina) + ' \u20AC/L' });
  items.push({ icon: '\u26FD', label: 'Gasolio Sicilia', value: prezzoTesto(d.medie.gasolio) + ' \u20AC/L' });
  if (d.medie.naz_benzina) items.push({ icon: '\uD83C\uDDEE\uD83C\uDDF9', label: 'Benzina Italia', value: prezzoTesto(d.medie.naz_benzina) + ' \u20AC/L' });
  if (d.medie.naz_gasolio) items.push({ icon: '\uD83C\uDDEE\uD83C\uDDF9', label: 'Gasolio Italia', value: prezzoTesto(d.medie.naz_gasolio) + ' \u20AC/L' });
  if (d.trend && d.trend.testo) items.push({ icon: '\uD83D\uDCC8', label: 'Trend', value: d.trend.testo });
  if (d.risparmio) {
    if (d.risparmio.benzina) items.push({ icon: '\uD83D\uDCB0', label: 'Risparmio benzina', value: d.risparmio.benzina.toFixed(2).replace('.', ',') + ' \u20AC ogni 50 \u20AC' });
    if (d.risparmio.gasolio) items.push({ icon: '\uD83D\uDCB0', label: 'Risparmio gasolio', value: d.risparmio.gasolio.toFixed(2).replace('.', ',') + ' \u20AC ogni 50 \u20AC' });
  }
  if (dataPrezzi(d)) items.push({ icon: '\uD83D\uDD52', label: 'Prezzi del', value: dataPrezzi(d) });
  items.push({ icon: '\uD83D\uDEE1\uFE0F', label: '', value: 'Zero tracking \u00B7 Zero pubblicit\u00E0' });

  let html = '';
  for (let rep = 0; rep < 2; rep++) {
    items.forEach((item, i) => {
      html += '<span class="ticker-item"><span class="ti-icon">' + item.icon + '</span>';
      if (item.label) html += '<span class="ti-label">' + esc(item.label) + '</span>';
      html += '<span class="ti-value">' + esc(item.value) + '</span></span>';
      if (i < items.length - 1) html += '<span class="ticker-sep">\u2022</span>';
    });
    if (rep === 0) html += '<span class="ticker-sep" style="margin:0 24px">\u2022</span>';
  }
  track.innerHTML = html;
}

/* ── Trend delta ── */
function renderTrendDelta(d) {
  const el = document.getElementById('trendDelta');
  if (!el || !d.trend) return;
  const parts = [];
  if (d.trend.benzina_pct != null && !isNaN(d.trend.benzina_pct)) {
    const p = d.trend.benzina_pct;
    const sign = p > 0 ? '+' : (p < 0 ? '' : '\u00B1');
    parts.push('<span class="td-b">Benz ' + sign + p.toFixed(1) + '%</span>');
  }
  if (d.trend.gasolio_pct != null && !isNaN(d.trend.gasolio_pct)) {
    const p = d.trend.gasolio_pct;
    const sign = p > 0 ? '+' : (p < 0 ? '' : '\u00B1');
    parts.push('<span class="td-g">Gas ' + sign + p.toFixed(1) + '%</span>');
  }
  if (parts.length) {
    el.innerHTML = parts.join(' &middot; ');
    el.classList.add('loaded');
  }
}

/* ── Price cards with counter animation ── */
function renderPriceCards(d) {
  if (!d.medie) return;

  const elB = document.getElementById('priceBenzina');
  const elG = document.getElementById('priceGasolio');
  animatePrice(elB, prezzoTesto(d.medie.benzina));
  animatePrice(elG, prezzoTesto(d.medie.gasolio));

  renderTrendBadge('badgeBenzina', d.trend ? d.trend.benzina_pct : null);
  renderTrendBadge('badgeGasolio', d.trend ? d.trend.gasolio_pct : null);

  // FIX 3 — diff era una stringa (output di toFixed), il confronto diff > 0 funzionava
  // solo per coercizione implicita JS. Ora usiamo diffNum (number) per il confronto.
  const subB = document.getElementById('subBenzina');
  const subG = document.getElementById('subGasolio');
  if (subB) {
    if (d.medie.naz_benzina != null && d.medie.benzina != null) {
      const diffNum = (d.medie.benzina - d.medie.naz_benzina) * 100;
      subB.textContent = 'vs Italia: ' + (diffNum > 0 ? '+' : '') + diffNum.toFixed(1) + ' cent';
    } else {
      // Fallback onesto quando la media nazionale non e' disponibile:
      // evita che "Caricamento dati..." (default HTML) resti visibile all'infinito.
      subB.textContent = 'Mediana Sicilia';
    }
  }
  if (subG) {
    if (d.medie.naz_gasolio != null && d.medie.gasolio != null) {
      const diffNum = (d.medie.gasolio - d.medie.naz_gasolio) * 100;
      subG.textContent = 'vs Italia: ' + (diffNum > 0 ? '+' : '') + diffNum.toFixed(1) + ' cent';
    } else {
      subG.textContent = 'Mediana Sicilia';
    }
  }

  const dateStr = dataPrezzi(d);
  const dateB = document.getElementById('dateBenzina');
  const dateG = document.getElementById('dateGasolio');
  if (dateB) dateB.textContent = dateStr ? 'Prezzi del ' + dateStr : '';
  if (dateG) dateG.textContent = dateStr ? 'Prezzi del ' + dateStr : '';

  const stampB = document.getElementById('stampBenzina');
  const stampG = document.getElementById('stampGasolio');
  if (stampB && dateStr) stampB.textContent = dateStr;
  if (stampG && dateStr) stampG.textContent = dateStr;

  renderSparklines();
}

function renderTrendBadge(elId, pct) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (pct == null || Math.abs(pct) < 0.3) {
    el.textContent = 'STABILE';
    el.className = 'price-card-badge badge-stable';
  } else if (pct > 0) {
    el.textContent = '\u2191 +' + pct.toFixed(1) + '%';
    el.className = 'price-card-badge badge-up';
  } else {
    el.textContent = '\u2193 ' + pct.toFixed(1) + '%';
    el.className = 'price-card-badge badge-down';
  }
}
