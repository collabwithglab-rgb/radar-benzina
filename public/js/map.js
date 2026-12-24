/* map.js — mappa interattiva stazioni (Leaflet self-hosted).
   Dipendenze: window.L (leaflet), dati passati come argomenti (no stato globale leaky).
   API pubblica: window.RadarMap = { init, showGps, showSearchResults, clear }. */

(function () {
  let map = null;
  let stationsLayer = null;
  let userLayer = null;
  let tileLayer = null;
  let userCircle = null;
  let lastGpsCenter = null; // { lat, lon } — per decidere se auto-fit bounds
  const markerIndex = new Map(); // stationId (string) → Leaflet marker (per highlight da lista)
  let lastHighlighted = null;

  const SICILY_CENTER = [37.75, 14.25];
  const SICILY_ZOOM = 7;

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') || 'dark';
  }

  /* Sfondo mappa. Predefinito: OpenStreetMap, nessuna chiave richiesta.
     Chi vuole la grafica CARTO inserisce la propria chiave gratuita dal pannello
     nella mappa: resta solo nel suo browser. Mai scrivere chiavi in questo file. */
  const CARTO_LS_KEY = 'rb-carto-key';
  const CARTO_KEY_RE = /^[A-Za-z0-9._~-]{8,200}$/;
  let cartoRejected = false; // chiave rifiutata in questa sessione: si resta su OSM

  function cartoKey() {
    if (cartoRejected) return '';
    try {
      const k = localStorage.getItem(CARTO_LS_KEY) || '';
      return CARTO_KEY_RE.test(k) ? k : '';
    } catch (e) { return ''; }
  }

  function tileUrl(key) {
    if (!key) return 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const style = currentTheme() === 'light' ? 'voyager' : 'dark_all';
    return 'https://{s}.basemaps.cartocdn.com/rastertiles/' + style + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(key);
  }

  function _updateAttribution(key) {
    const el = document.querySelector('.map-attribution');
    if (!el) return;
    const link = (href, txt) => {
      const a = document.createElement('a');
      a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = txt;
      return a;
    };
    el.removeAttribute('aria-hidden');
    el.textContent = '\u00A9 ';
    el.appendChild(link('https://www.openstreetmap.org/copyright', 'OpenStreetMap'));
    if (key) {
      el.appendChild(document.createTextNode(' \u00B7 \u00A9 '));
      el.appendChild(link('https://carto.com/attributions', 'CARTO'));
    }
  }

  let currentTileUrl = null;
  function applyTiles() {
    if (!map) return;
    const key = cartoKey();
    const url = tileUrl(key);
    map.getContainer().classList.toggle('map-uses-osm', !key);
    _updateAttribution(key);
    if (tileLayer && currentTileUrl === url) return;
    if (tileLayer) { map.removeLayer(tileLayer); tileLayer = null; }
    currentTileUrl = url;
    const layer = L.tileLayer(url, {
      subdomains: key ? 'abcd' : 'abc',
      maxZoom: 19,
      attribution: ''
    });
    if (key) {
      // Se CARTO rifiuta la chiave nessuna mattonella si carica: si torna a OSM.
      let ok = false, errors = 0;
      layer.on('tileload', () => { ok = true; });
      layer.on('tileerror', () => {
        errors++;
        if (ok || errors < 3 || tileLayer !== layer) return;
        cartoRejected = true;
        applyTiles();
        _setKeyStatus('CARTO non ha accettato la chiave: uso la mappa OpenStreetMap. Controlla di averla copiata tutta e che sia valida per questo sito.', true);
      });
    }
    tileLayer = layer.addTo(map);
  }

  /* ── Pannello "la tua chiave CARTO" con mini tutorial ── */
  let keyStatusEl = null;
  function _setKeyStatus(msg, isError) {
    if (!keyStatusEl) return;
    keyStatusEl.textContent = msg;
    keyStatusEl.classList.toggle('is-error', !!isError);
  }

  function buildKeyPanel() {
    const wrap = document.getElementById('mapWrap');
    if (!wrap || document.getElementById('mapKeyBtn')) return;
    const el = (tag, cls, txt) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (txt) n.textContent = txt;
      return n;
    };

    const btn = el('button', 'map-key-btn', '\uD83C\uDFA8 Stile mappa');
    btn.type = 'button';
    btn.id = 'mapKeyBtn';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'mapKeyPanel');

    const panel = el('div', 'map-key-panel');
    panel.id = 'mapKeyPanel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'mapKeyTitle');

    const close = el('button', 'map-key-close', '\u00D7');
    close.type = 'button';
    close.setAttribute('aria-label', 'Chiudi');

    const title = el('strong', 'map-key-title', 'Sblocca la mappa CARTO');
    title.id = 'mapKeyTitle';
    const intro = el('p', '', "La mappa funziona gi\u00E0 cos\u00EC, con OpenStreetMap. Se vuoi la grafica pi\u00F9 pulita di CARTO, ti serve una chiave tua: \u00E8 gratuita.");

    const steps = el('ol');
    const s1 = el('li', '', 'Apri ');
    const a = el('a', 'xlink', 'carto.com/basemaps/apikey');
    a.href = 'https://carto.com/basemaps/apikey';
    a.target = '_blank';
    a.rel = 'noopener';
    s1.appendChild(a);
    steps.appendChild(s1);
    steps.appendChild(el('li', '', 'Chiedi la chiave con la tua email: CARTO te la invia per posta.'));
    steps.appendChild(el('li', '', 'Se ti chiede su quale sito la userai, scrivi ' + location.hostname));
    steps.appendChild(el('li', '', 'Copia la chiave, incollala qui sotto e tocca Salva.'));

    const form = el('form', 'map-key-form');
    const input = el('input');
    input.type = 'text';
    input.id = 'mapKeyInput';
    input.placeholder = 'Incolla qui la tua chiave';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'La tua chiave CARTO');
    const save = el('button', 'map-key-save', 'Salva');
    save.type = 'submit';
    form.appendChild(input);
    form.appendChild(save);

    const remove = el('button', 'map-key-remove', 'Togli la chiave e torna a OpenStreetMap');
    remove.type = 'button';
    keyStatusEl = el('p', 'map-key-status');
    keyStatusEl.setAttribute('role', 'status');
    const note = el('p', 'map-key-note', 'La chiave resta salvata solo in questo browser e viene inviata solo a CARTO.');

    [close, title, intro, steps, form, keyStatusEl, remove, note].forEach(n => panel.appendChild(n));
    wrap.appendChild(btn);
    wrap.appendChild(panel);

    const hasKey = () => { try { return !!localStorage.getItem(CARTO_LS_KEY); } catch (e) { return false; } };
    const toggle = open => {
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      remove.hidden = !hasKey();
      if (open) input.focus({ preventScroll: true }); else btn.focus({ preventScroll: true });
    };
    btn.addEventListener('click', () => toggle(panel.hidden));
    close.addEventListener('click', () => toggle(false));
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); toggle(false); } });

    form.addEventListener('submit', e => {
      e.preventDefault();
      const k = input.value.trim();
      if (!CARTO_KEY_RE.test(k)) {
        _setKeyStatus('Questa non sembra una chiave valida: ricontrolla di averla copiata tutta, senza spazi.', true);
        return;
      }
      try { localStorage.setItem(CARTO_LS_KEY, k); } catch (err) {
        _setKeyStatus('Il browser non permette di salvare la chiave (navigazione privata?).', true);
        return;
      }
      input.value = '';
      cartoRejected = false;
      remove.hidden = false;
      _setKeyStatus("Chiave salvata. Se sulla mappa leggi \u00ABAPI key required\u00BB, la chiave non \u00E8 corretta.", false);
      applyTiles();
    });
    remove.addEventListener('click', () => {
      try { localStorage.removeItem(CARTO_LS_KEY); } catch (err) {}
      cartoRejected = false;
      remove.hidden = true;
      _setKeyStatus('Chiave rimossa.', false);
      applyTiles();
    });
  }

  function hideOverlay() {
    const o = document.getElementById('mapOverlay');
    if (o) o.classList.add('hidden');
  }
  function showOverlay() {
    const o = document.getElementById('mapOverlay');
    if (o) o.classList.remove('hidden');
  }

  function _esc(s) {
    const m = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => m[c]);
  }
  function _prezzoTesto(v) {
    if (v == null || isNaN(v)) return '---';
    return Number(v).toFixed(3);
  }
  function _fmtDist(km) {
    if (km == null) return '';
    if (km < 1) return Math.round(km * 1000) + ' m';
    if (km < 10) return km.toFixed(1) + ' km';
    return Math.round(km) + ' km';
  }

  function _badges(s) {
    let b = '';
    if (s.incerto) b += '<span class="b-incerto">INCERTO</span>';
    else if (s.affidabile) b += '<span class="b-affidabile">AFFIDABILE</span>';
    if (s.osm_ok === false) b += '<span class="b-nv">NON VERIFICATO</span>';
    if (s.giorni_fa != null && s.giorni_fa >= 2) {
      const cls = s.giorni_fa >= 10 ? 'b-f10' : s.giorni_fa >= 7 ? 'b-f7' : s.giorni_fa >= 5 ? 'b-f5' : 'b-f2';
      b += '<span class="' + cls + '">' + (s.giorni_fa >= 10 ? '10+gg' : s.giorni_fa + 'gg') + '</span>';
    }
    return b;
  }

  /* ── Popup HTML: gruppo stazione (può contenere benzina e/o gasolio) ── */
  function _popupHtmlGroup(g) {
    let h = '<div class="mp-pop">';
    const _favId = g.items && g.items[0] ? String(g.items[0].id || g.items[0].idimpianto || '') : '';
    const _isFav = _favId && window.RadarFavorites && RadarFavorites.has(_favId);
    h += '<div class="mp-pop-head">';
    h += '<span class="mp-pop-name">' + _esc(g.bandiera || 'Stazione') + '</span>';
    if (g._distKm != null) h += '<span class="mp-pop-dist">\uD83D\uDCCD ' + _fmtDist(g._distKm) + '</span>';
    if (_favId) h += '<button class="mp-pop-fav-btn' + (_isFav ? ' is-fav' : '') + '" data-fav-id="' + _esc(_favId) + '" type="button" aria-label="' + (_isFav ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti') + '">' + (_isFav ? '\u2605' : '\u2606') + '</button>';
    h += '</div>';
    h += '<div class="mp-pop-addr">' + _esc(g.indirizzo || '') + '<br>' + _esc(g.comune || '') + ' (' + _esc(g.provincia || '') + ')</div>';

    // Una riga per ciascun carburante disponibile
    h += '<div class="mp-pop-fuels">';
    ['benzina', 'gasolio'].forEach(fuel => {
      const item = g.items.find(i => i.carburante === fuel);
      if (!item) return;
      const pillClass = fuel === 'benzina' ? 'sr-pill-b' : 'sr-pill-g';
      const label = fuel === 'benzina' ? 'Benzina' : 'Gasolio';
      h += '<div class="mp-pop-fuel">';
      h += '<span class="mp-pop-fuel-label">\u26FD ' + label + '</span>';
      h += '<span class="mp-pop-pill ' + pillClass + '">' + _prezzoTesto(item.prezzo) + ' \u20AC</span>';
      const b = _badges(item);
      if (b) h += '<span class="mp-pop-fuel-badges">' + b + '</span>';
      h += '</div>';
    });
    h += '</div>';

    if (typeof g.lat === 'number' && typeof g.lon === 'number') {
      h += '<div class="mp-pop-nav">';
      h += '<a class="nav-gm" href="https://www.google.com/maps/search/?api=1&query=' + g.lat + ',' + g.lon + '" target="_blank" rel="noopener">Google</a>';
      h += '<a class="nav-am" href="https://maps.apple.com/?q=' + g.lat + ',' + g.lon + '" target="_blank" rel="noopener">Apple</a>';
      h += '<a class="nav-wz" href="https://waze.com/ul?ll=' + g.lat + ',' + g.lon + '&navigate=yes" target="_blank" rel="noopener">Waze</a>';
      h += '</div>';
    }
    h += '<div class="mp-pop-report-wrap"><a class="mp-pop-report" href="https://tally.so/r/XxBoMP" target="_blank" rel="noopener">\u26A0\uFE0F Segnala errore</a></div>';
    h += '</div>';
    return h;
  }

  /* ── Marker HTML (divIcon) con pump emoji + colore per carburante +
         etichetta prezzi (visibile a zoom alto via CSS). ── */
  function _markerHtml(g) {
    const hasB = g.items.some(i => i.carburante === 'benzina');
    const hasG = g.items.some(i => i.carburante === 'gasolio');
    const anyIncerto = g.items.some(i => i.incerto);
    let cls = 'mp-mkr';
    if (anyIncerto) cls += ' mp-mkr-incerto';
    else if (hasB && hasG) cls += ' mp-mkr-dual';
    else if (hasB) cls += ' mp-mkr-benzina';
    else cls += ' mp-mkr-gasolio';

    const hasFav = window.RadarFavorites && g.items.some(function (it) {
      const id = it.id || it.idimpianto;
      return id != null && RadarFavorites.has(id);
    });
    if (hasFav) cls += ' mp-mkr-fav';

    const itemB = g.items.find(i => i.carburante === 'benzina');
    const itemG = g.items.find(i => i.carburante === 'gasolio');
    let lbl = '<div class="mp-mkr-label" aria-hidden="true">';
    if (itemB) lbl += '<span class="mp-mkr-price mp-mkr-price-b">' + _prezzoTesto(itemB.prezzo) + '\u00A0\u20AC</span>';
    if (itemG) lbl += '<span class="mp-mkr-price mp-mkr-price-g">' + _prezzoTesto(itemG.prezzo) + '\u00A0\u20AC</span>';
    lbl += '</div>';

    const innerCls = 'mp-mkr-inner' + (hasFav ? ' has-fav' : '');
    return '<div class="' + innerCls + '"><div class="' + cls + '"><span class="mp-mkr-pump" aria-hidden="true">\u26FD</span></div>' + lbl + '</div>';
  }

  /* ── Raggruppa per stazione fisica (stesse coord+bandiera) ── */
  function _groupStations(list) {
    const groups = new Map();
    list.forEach(s => {
      if (typeof s.lat !== 'number' || typeof s.lon !== 'number') return;
      const key = s.lat.toFixed(5) + ',' + s.lon.toFixed(5) + '|' + (s.bandiera || '') + '|' + (s.indirizzo || '');
      if (!groups.has(key)) {
        groups.set(key, {
          lat: s.lat, lon: s.lon,
          bandiera: s.bandiera, indirizzo: s.indirizzo, comune: s.comune, provincia: s.provincia,
          items: [], _distKm: s._distKm
        });
      }
      const g = groups.get(key);
      g.items.push(s);
      if (s._distKm != null && (g._distKm == null || s._distKm < g._distKm)) g._distKm = s._distKm;
    });
    return [...groups.values()];
  }

  function _renderStations(stations, fuelFilter) {
    if (!map) return { shown: 0, total: 0 };
    stationsLayer.clearLayers();
    markerIndex.clear();
    lastHighlighted = null;
    const valid = (stations || []).filter(s => typeof s.lat === 'number' && typeof s.lon === 'number');
    const cap = 500;
    const list = valid.length > cap ? valid.slice(0, cap) : valid;
    const popupMaxW = Math.min(300, Math.max(220, (window.innerWidth || 360) - 40));

    // Se il filtro è "all", raggruppiamo per stazione fisica; altrimenti ogni riga è già un singolo carburante.
    const groups = fuelFilter === 'all' || fuelFilter == null ? _groupStations(list) : list.map(s => ({
      lat: s.lat, lon: s.lon, bandiera: s.bandiera, indirizzo: s.indirizzo, comune: s.comune, provincia: s.provincia,
      items: [s], _distKm: s._distKm
    }));

    groups.forEach(g => {
      const icon = L.divIcon({
        className: 'mp-mkr-wrap',
        html: _markerHtml(g),
        iconSize: [30, 30],
        iconAnchor: [15, 15]
      });
      const m = L.marker([g.lat, g.lon], { icon, riseOnHover: true, keyboard: false });
      const _isDesktop = window.matchMedia('(min-width:900px)').matches;
      m.bindPopup(_popupHtmlGroup(g), {
        closeButton: true,
        autoPan: true,
        maxWidth: popupMaxW,
        autoPanPaddingTopLeft: L.point(_isDesktop ? 440 : 20, 80),
        autoPanPaddingBottomRight: L.point(20, 20)
      });
      const stationIds = g.items
        ? g.items.map(it => String(it.id || it.idimpianto)).filter(Boolean)
        : [];
      m.on('click', function () {
        document.dispatchEvent(new CustomEvent('map:pin-click', { detail: { stationIds } }));
      });
      m.addTo(stationsLayer);
      // Indicizza marker per TUTTI gli item del gruppo (benzina+gasolio allo
      // stesso impianto hanno id diversi ma mappa allo stesso marker).
      if (g.items) g.items.forEach(it => {
        const id = it.id || it.idimpianto;
        if (id != null) markerIndex.set(String(id), m);
      });
    });
    return { shown: groups.length, total: valid.length };
  }

  function highlight(stationId, on) {
    if (stationId == null) return;
    const m = markerIndex.get(String(stationId));
    if (!m) return;
    const el = m.getElement();
    if (!el) return;
    if (on) {
      if (lastHighlighted && lastHighlighted !== el) lastHighlighted.classList.remove('mp-mkr-hover');
      el.classList.add('mp-mkr-hover');
      try { m.setZIndexOffset(1000); } catch (e) {}
      lastHighlighted = el;
    } else {
      el.classList.remove('mp-mkr-hover');
      try { m.setZIndexOffset(0); } catch (e) {}
      if (lastHighlighted === el) lastHighlighted = null;
    }
  }

  function setFavMarker(stationId, on) {
    const m = markerIndex.get(String(stationId));
    if (!m) return;
    const el = m.getElement();
    if (!el) return;
    const inner = el.querySelector('.mp-mkr-inner');
    const mkr = el.querySelector('.mp-mkr');
    if (inner) inner.classList.toggle('has-fav', on);
    if (mkr) mkr.classList.toggle('mp-mkr-fav', on);
  }

  document.addEventListener('fav:changed', function (e) {
    setFavMarker(e.detail.id, e.detail.isFav);
  });

  function _showCapNotice(shown, total) {
    const el = document.getElementById('mapCapNotice');
    if (!el) return;
    if (total > shown) {
      el.textContent = 'Mostrate ' + shown + ' stazioni su ' + total + '. Restringi la ricerca per vederle tutte.';
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  function init() {
    if (map) return map;
    const el = document.getElementById('stationMap');
    if (!el || typeof L === 'undefined') return null;

    map = L.map(el, {
      center: SICILY_CENTER,
      zoom: SICILY_ZOOM,
      minZoom: 6,
      maxZoom: 18,
      zoomControl: true,
      attributionControl: false,
      // Accessibilità + UX: scroll zoom solo dopo click (evita catch dello scroll pagina)
      scrollWheelZoom: false,
      touchZoom: true,
      // Canvas renderer: performance migliore con molti marker e meno reflow.
      preferCanvas: true
    });
    map.on('focus', () => map.scrollWheelZoom.enable());
    map.on('blur', () => map.scrollWheelZoom.disable());

    let _resizeT;
    window.addEventListener('resize', () => {
      clearTimeout(_resizeT);
      _resizeT = setTimeout(() => { try { map.invalidateSize(false); } catch (e) {} }, 120);
    }, { passive: true });

    applyTiles();
    stationsLayer = L.layerGroup().addTo(map);
    userLayer = L.layerGroup().addTo(map);

    // Price labels visibili solo a zoom alto (dove c'è spazio per leggerli
    // senza sovrapposizioni). Soglia: z >= 14 (quartiere/strada).
    // Sotto: cluster troppo densi → toglie leggibilità.
    const updatePriceLabels = () => {
      const z = map.getZoom();
      const show = z >= 14;
      el.classList.toggle('mp-show-labels', show);
    };
    map.on('zoomend', updatePriceLabels);
    updatePriceLabels();

    // Reagisci a cambio tema (light/dark) ri-applicando i tiles.
    new MutationObserver(() => applyTiles())
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // Invalidate size: se il container cambia dimensioni (es. dopo reveal animation)
    // il map potrebbe avere dimensioni sbagliate. Un invalidate a 100ms basta.
    setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 150);

    return map;
  }

  function showGps(coords, radiusKm, stations, fuelFilter, opts) {
    if (!map) init();
    if (!map) return;
    const sim = !!(opts && opts.simulated);

    const isNewCenter = !lastGpsCenter
      || Math.abs(lastGpsCenter.lat - coords.lat) > 1e-5
      || Math.abs(lastGpsCenter.lon - coords.lon) > 1e-5;

    const isDesktop = window.matchMedia('(min-width:900px)').matches;
    const adaptiveMaxZoom =
      (radiusKm >= 20 ? 10 :
      radiusKm >= 10 ? 11 :
      radiusKm >= 5 ? 12 :
      radiusKm >= 3 ? 13 : 14) + (isDesktop ? 1 : 0);

    // Fast path: centro invariato (cambio chip 3/5/10/25 km o slider).
    // Ricrea SOLO il cerchio (rimuovi + aggiungi nuovo): forza repaint canvas
    // pulito senza fare affidamento su Leaflet.setRadius (che ha edge case
    // con preferCanvas). Marker user resta in userLayer → niente lampeggio.
    // fitBounds SEMPRE (no check contains) con animazione 0.5s fluida: copre
    // tutti i casi limite e mantiene il comportamento prevedibile.
    if (!isNewCenter && userCircle) {

      try { userLayer.removeLayer(userCircle); } catch (e) {}
      userCircle = L.circle([coords.lat, coords.lon], {
        radius: radiusKm * 1000,
        color: sim ? '#22c55e' : '#3b82f6',
        weight: 1.5,
        opacity: .55,
        fillColor: sim ? '#22c55e' : '#3b82f6',
        fillOpacity: .08,
        interactive: false
      }).addTo(userLayer);
      const r2 = _renderStations(stations, fuelFilter);
      _showCapNotice(r2.shown, r2.total);
      hideOverlay();
      try { map.invalidateSize(false); } catch (e) {}
      try {
        map.fitBounds(userCircle.getBounds(), {
          padding: [30, 30],
          animate: true,
          maxZoom: adaptiveMaxZoom,
          duration: 0.5
        });
      } catch (e) {
        map.setView([coords.lat, coords.lon], adaptiveMaxZoom);
      }
      return;
    }


    // Slow path: prima attivazione GPS o cambio coordinate utente. Ricrea tutto.
    userLayer.clearLayers();

    const userIcon = L.divIcon({
      className: 'user-marker-wrap',
      html: '<div class="user-marker' + (sim ? ' user-marker--sim' : '') + '"></div>',
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });
    L.marker([coords.lat, coords.lon], { icon: userIcon, interactive: false, keyboard: false }).addTo(userLayer);

    userCircle = L.circle([coords.lat, coords.lon], {
      radius: radiusKm * 1000,
      color: sim ? '#22c55e' : '#3b82f6',
      weight: 1.5,
      opacity: .55,
      fillColor: sim ? '#22c55e' : '#3b82f6',
      fillOpacity: .08,
      interactive: false
    }).addTo(userLayer);

    const r = _renderStations(stations, fuelFilter);
    _showCapNotice(r.shown, r.total);
    hideOverlay();

    // Invalidate size prima del fit: se il container è cambiato (responsive),
    // bounds vecchie producono zoom sbagliato e "cerchio a metà".
    try { map.invalidateSize(false); } catch (e) {}

    try {
      map.fitBounds(userCircle.getBounds(), {
        padding: [30, 30],
        animate: true,
        maxZoom: adaptiveMaxZoom,
        duration: 0.6
      });
    } catch (e) {
      map.setView([coords.lat, coords.lon], adaptiveMaxZoom);
    }
    lastGpsCenter = { lat: coords.lat, lon: coords.lon };
  }

  function showSearchResults(stations, fuelFilter, autoFit) {
    if (autoFit === undefined) autoFit = true;
    if (!map) init();
    if (!map) return;
    userLayer.clearLayers();
    userCircle = null;
    try { map.invalidateSize(false); } catch (e) {}
    const r = _renderStations(stations, fuelFilter);
    _showCapNotice(r.shown, r.total);
    if (!r.shown) { showOverlay(); return; }
    hideOverlay();
    if (!autoFit) return;
    const bounds = [];
    stations.forEach(s => {
      if (typeof s.lat === 'number' && typeof s.lon === 'number') bounds.push([s.lat, s.lon]);
    });
    if (bounds.length === 1) {
      map.setView(bounds[0], 14, { animate: true });
    } else if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14, animate: true });
    }
  }

  function clear() {
    if (!map) return;
    stationsLayer.clearLayers();
    userLayer.clearLayers();
    userCircle = null;
    lastGpsCenter = null;
    _showCapNotice(0, 0);
    map.setView(SICILY_CENTER, SICILY_ZOOM, { animate: true });
    showOverlay();
  }

  // Init lazy al primo paint disponibile.
  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }
  ready(() => { try { buildKeyPanel(); init(); } catch (e) { console.warn('Map init failed:', e); } });

  const mapContainer = document.getElementById('stationMap');
  if (mapContainer) {
    mapContainer.addEventListener('click', function () {
      const overlay = document.getElementById('mapOverlay');
      if (overlay && !overlay.classList.contains('hidden')) {
        if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('map');
      }
    });
  }

  function focusStation(stationId) {
    const m = markerIndex.get(String(stationId));
    if (!m || !map) return;
    document.dispatchEvent(new CustomEvent('map:pin-click', { detail: { stationIds: [String(stationId)] } }));
    try {
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 14), { animate: true });
      m.openPopup();
    } catch (e) {}
  }

  window.RadarMap = { init, showGps, showSearchResults, clear, highlight, setFavMarker, focusStation,
    invalidate() { if (map) try { map.invalidateSize(false); } catch (e) {} } };
})();
