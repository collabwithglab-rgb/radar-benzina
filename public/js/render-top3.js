/* render-top3.js — rendering Top 3 Sicilia + gestione tab benzina/gasolio.
   Dipende da: utils.js (prezzoTesto, esc). */

function renderTop3(d) {
  const panelB = document.getElementById('top3Benzina');
  const panelG = document.getElementById('top3Gasolio');
  if (!panelB || !panelG) return;

  function stationRow(s, type, isFirst) {
    // NB: il ramo incerto e' gia' gestito dal ternary esterno, quindi `isFirst`
    // qui implica automaticamente !s.incerto. Rimosso `&& !s.incerto` ridondante.
    const pillClass = s.incerto
      ? 'pill-incerto'
      : (isFirst
          ? 'pill-winner'
          : (s.affidabile
              ? 'pill-affidabile'
              : (s.osm_ok === false ? 'pill-nv' : (type === 'b' ? 'pill-b' : 'pill-d'))));
    const glowClass = s.incerto ? 'glow-red' : (isFirst ? 'glow-gold' : (s.affidabile ? 'glow-green' : (s.osm_ok === false ? 'glow-orange' : '')));
    let badges = '';
    if (s.incerto) badges += '<span class="b-incerto" title="Prezzo sospetto per la provincia. Escluso dalle medie.">INCERTO</span>';
    else if (isFirst) badges += '<span class="b-winner" title="Primo posto nella Top 3 Sicilia.">WINNER</span>';
    else if (s.affidabile) badges += '<span class="b-affidabile" title="Dati stabili negli ultimi 90 giorni.">AFFIDABILE</span>';
    if (s.osm_ok === false) badges += '<span class="b-nv" title="Non trovato su OpenStreetMap entro 200m.">NON VERIFICATO</span>';
    if (s.giorni_fa != null && s.giorni_fa >= 2) {
      const cls = s.giorni_fa >= 10 ? 'b-f10' : s.giorni_fa >= 7 ? 'b-f7' : s.giorni_fa >= 5 ? 'b-f5' : 'b-f2';
      const txt = s.giorni_fa >= 10 ? '10+gg fa' : s.giorni_fa + 'gg fa';
      badges += '<span class="' + cls + '" title="Giorni dall\u2019ultima comunicazione.">' + txt + '</span>';
    }
    if (s.comune) badges += '<span class="b-zona" title="Comune">\ud83d\udccd ' + esc(s.comune) + '</span>';

    const stNavLinks = typeof s.lat === 'number' && typeof s.lon === 'number'
      ? '<div class="top3-nav"><a class="nav-link nav-gm" href="https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon + '" target="_blank" rel="noopener">Google</a><a class="nav-link nav-am" href="https://maps.apple.com/?q=' + s.lat + ',' + s.lon + '" target="_blank" rel="noopener">Apple</a><a class="nav-link nav-wz" href="https://waze.com/ul?ll=' + s.lat + ',' + s.lon + '&navigate=yes" target="_blank" rel="noopener">Waze</a></div>'
      : '';

    return '<div class="top3-row ' + glowClass + '"><span class="pill ' + (type === 'b' ? 'pill-b' : 'pill-d') + ' ' + pillClass + '">' + prezzoTesto(s.prezzo) + '&nbsp;\u20AC</span><div class="top3-info"><span class="top3-name">' + esc(s.bandiera) + ' <span class="top3-badges">' + badges + '</span></span><div class="top3-addr">' + esc(s.indirizzo) + '</div>' + stNavLinks + '</div></div>';
  }

  let htmlB = '';
  if (d.top3_benzina && d.top3_benzina.length) {
    d.top3_benzina.forEach((s, i) => { htmlB += stationRow(s, 'b', i === 0); });
  }
  panelB.innerHTML = htmlB || '<div class="top3-empty">Nessun dato disponibile</div>';

  let htmlG = '';
  if (d.top3_gasolio && d.top3_gasolio.length) {
    d.top3_gasolio.forEach((s, i) => { htmlG += stationRow(s, 'g', i === 0); });
  }
  panelG.innerHTML = htmlG || '<div class="top3-empty">Nessun dato disponibile</div>';
}

/* ── Top 3 tab handlers ── */
(function() {
  document.querySelectorAll('.top3-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.top3-tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.top3-panel').forEach(p => p.classList.remove('active'));
      const panel = btn.dataset.tab === 'benzina' ? 'top3Benzina' : 'top3Gasolio';
      document.getElementById(panel).classList.add('active');
    });
  });
})();
