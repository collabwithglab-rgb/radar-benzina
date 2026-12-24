/* search.js — motore di ricerca: autocomplete, filtri, risultati.
   Dipende da: state.js (searchInput, siciliaData, activeFilter),
               data-loader.js (loadSicilia), utils.js (esc, prezzoTesto),
               ui-input.js (stopPlaceholderRotation — risolto a call-time). */

const searchClear = document.getElementById('searchClear');
const searchResults = document.getElementById('searchResults');
const autocompleteDropdown = document.getElementById('autocompleteDropdown');
const soloAffidabiliCb = document.getElementById('soloAffidabili');
const soloPreferitoCb = document.getElementById('soloPreferiti');

// Settings panel (fuel radio, freshness radio, reset)
const searchSettingsBtn = document.getElementById('searchSettingsBtn');
const settingsPanel = document.getElementById('settingsPanel');
const settingsFuelGroup = document.getElementById('settingsFuelGroup');
const settingsFreshGroup = document.getElementById('settingsFreshGroup');
const settingsResetBtn = document.getElementById('settingsResetBtn');

// GPS "Trova vicino a me"
const gpsBtn = document.getElementById('gpsBtn');
const sfGpsFab = document.getElementById('sfGpsFab');
const gpsBtnLabel = document.getElementById('gpsBtnLabel');
const gpsRadius = document.getElementById('gpsRadius');
const gpsRadiusPresets = document.querySelectorAll('.chip-r');
const gpsRadiusSlider = document.getElementById('gpsRadiusSlider');
const gpsRadiusValue = document.getElementById('gpsRadiusValue');
const gpsRadiusClose = document.getElementById('gpsRadiusClose');

const GPS_DEFAULT_RADIUS = 5; // km — urban/peri-urban realistic default
const GPS_MAX_RADIUS = 25;
let gpsRadiusKm = GPS_DEFAULT_RADIUS;
let maxGiorniFa = null; // null = nessun filtro freschezza

let searchTimer = null;
let acIdx = -1; // active autocomplete index
let srKbIdx = -1; // keyboard-focused result card index
let gpsMode = false;
let gpsCoords = null; // { lat, lon }
let gpsSortByPrice = false;
try { gpsSortByPrice = localStorage.getItem('rb-sort-pref') === 'price'; } catch(e) {}
let gpsSimulated = false; // true = centro comune stimato (no GPS reale)
let simComune = null;     // nome comune del centroide simulato

/* ── Normalization (case + accents, single pass cached) ── */
function normStr(s) {
  if (!s) return '';
  return s.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ── Levenshtein distance ≤1 check (fast early exit) ──
   Usata per fallback "typo-tolerant" su query singolo-token >=4 char. */
function withinEditDistance1(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < la && j < lb) {
    if (a[i] !== b[j]) {
      if (++diff > 1) return false;
      if (la > lb) i++;
      else if (lb > la) j++;
      else { i++; j++; }
    } else { i++; j++; }
  }
  return diff + (la - i) + (lb - j) <= 1;
}

// Cache pre-normalizzate (lazy, popolate alla prima autocomplete).
let _acIndex = null;
function buildAcIndex() {
  if (_acIndex || !siciliaData) return;
  _acIndex = siciliaData.stazioni.map(s => ({
    ref: s,
    nb: normStr(s.bandiera),
    nc: normStr(s.comune),
    na: normStr(s.indirizzo),
    np: normStr(s.provincia)
  }));
}

/* ── Render singola stazione nella lista risultati ──
   distLabel: stringa già formattata (es. "850 m") o null se non in GPS mode. */
function srItemHtml(s, idx, distLabel) {
  const isBenz = s.carburante === 'benzina';
  const pillClass = isBenz ? 'sr-pill-b' : 'sr-pill-g';
  const fuelClass = isBenz ? 'sr-fuel-b' : 'sr-fuel-g';
  const fuelLabel = isBenz ? 'Benzina' : 'Gasolio';
  let badges = '';
  if (s.incerto) badges += '<span class="b-incerto">INCERTO</span>';
  else if (s.affidabile) badges += '<span class="b-affidabile">AFFIDABILE</span>';
  if (s.osm_ok === false) badges += '<span class="b-nv">NON VERIFICATO</span>';
  if (s.giorni_fa != null && s.giorni_fa >= 2) {
    const cls = s.giorni_fa >= 10 ? 'b-f10' : s.giorni_fa >= 7 ? 'b-f7' : s.giorni_fa >= 5 ? 'b-f5' : 'b-f2';
    badges += '<span class="' + cls + '">' + (s.giorni_fa >= 10 ? '10+gg' : s.giorni_fa + 'gg') + '</span>';
  }
  if (distLabel) badges += '<span class="sr-dist">' + esc(distLabel) + '</span>';
  const hasCoord = typeof s.lat === 'number' && typeof s.lon === 'number';
  const navHtml = hasCoord
    ? '<div class="sr-nav"><a class="nav-link nav-gm" href="https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon + '" target="_blank" rel="noopener">Google</a><a class="nav-link nav-am" href="https://maps.apple.com/?q=' + s.lat + ',' + s.lon + '" target="_blank" rel="noopener">Apple</a><a class="nav-link nav-wz" href="https://waze.com/ul?ll=' + s.lat + ',' + s.lon + '&navigate=yes" target="_blank" rel="noopener">Waze</a></div>'
    : '';
  const favId = String(s.id || s.idimpianto || '');
  const isFav = favId && window.RadarFavorites ? RadarFavorites.has(favId) : false;
  const starHtml = favId ? '<button class="sr-fav-btn' + (isFav ? ' is-fav' : '') + '" data-fav-id="' + esc(favId) + '" type="button" aria-label="' + (isFav ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti') + '">' + (isFav ? '\u2605' : '\u2606') + '</button>' : '';
  return '<div class="sr-item' + (s.incerto ? ' sr-incerto' : '') + '" data-station-id="' + esc(String(s.id || '')) + '" data-fuel="' + (isBenz ? 'benzina' : 'gasolio') + '" style="--sr-idx:' + idx + '">'
    + '<span class="sr-pill ' + pillClass + '">' + prezzoTesto(s.prezzo) + ' \u20AC</span>'
    + '<div class="sr-info">'
    + '<span class="sr-name"><span class="sr-brand">' + esc(s.bandiera || 'Stazione') + '</span> <span class="sr-fuel ' + fuelClass + '">' + fuelLabel + '</span>'
    + (badges ? ' <span class="sr-badges">' + badges + '</span>' : '')
    + '</span>'
    + '<div class="sr-addr">' + esc(s.indirizzo) + ', ' + esc(s.comune) + ' (' + esc(s.provincia) + ')</div>'
    + '</div>'
    + navHtml
    + starHtml
    + '</div>';
}

/* ── Settings panel: fuel + freshness radio, affidabili toggle ── */
function _markActive(group, value) {
  if (!group) return;
  group.querySelectorAll('label.settings-radio').forEach(lbl => {
    const input = lbl.querySelector('input');
    const isSel = input && input.value === value;
    lbl.classList.toggle('is-active', !!isSel);
    if (input) input.checked = !!isSel;
  });
}

function updateSettingsDotIndicator() {
  if (!searchSettingsBtn) return;
  let count = 0;
  if (activeFilter !== 'all') count++;
  if (soloAffidabiliCb && soloAffidabiliCb.checked) count++;
  if (soloPreferitoCb && soloPreferitoCb.checked) count++;
  if (maxGiorniFa != null) count++;
  searchSettingsBtn.classList.toggle('has-filters', count > 0);
  const dot = searchSettingsBtn.querySelector('.ss-dot');
  if (dot) dot.textContent = count > 0 ? String(count) : '';
}

if (settingsFuelGroup) {
  settingsFuelGroup.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.name === 'fuel') {
      activeFilter = t.value;
      _markActive(settingsFuelGroup, t.value);
      updateSettingsDotIndicator();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(dispatchSearch, 80);
    }
  });
  // Sync the UI on load with the global state (which might be overridden by Area Personale)
  _markActive(settingsFuelGroup, activeFilter);
  updateSettingsDotIndicator();
}

if (settingsFreshGroup) {
  settingsFreshGroup.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.name === 'fresh') {
      maxGiorniFa = t.value === 'all' ? null : parseInt(t.value, 10);
      _markActive(settingsFreshGroup, t.value);
      updateSettingsDotIndicator();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(dispatchSearch, 80);
    }
  });
}

if (soloAffidabiliCb) {
  // Sync on load from Area Personale
  try {
    if (localStorage.getItem('rb-classifica-hide-incerti') === '1') {
      soloAffidabiliCb.checked = true;
    }
  } catch(e) {}

  soloAffidabiliCb.addEventListener('change', () => {
    // Save bidirectionally to Area Personale
    try {
      localStorage.setItem('rb-classifica-hide-incerti', soloAffidabiliCb.checked ? '1' : '0');
    } catch(e) {}
    updateSettingsDotIndicator();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(dispatchSearch, 80);
  });
}

if (soloPreferitoCb) {
  soloPreferitoCb.addEventListener('change', () => {
    updateSettingsDotIndicator();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(dispatchSearch, 80);
  });
}

document.addEventListener('fav:changed', () => {
  if (soloPreferitoCb && soloPreferitoCb.checked) dispatchSearch();
});

function resetFilters() {
  activeFilter = 'all';
  maxGiorniFa = null;
  if (soloAffidabiliCb) {
    soloAffidabiliCb.checked = false;
    try { localStorage.setItem('rb-classifica-hide-incerti', '0'); } catch(e) {}
  }
  if (soloPreferitoCb) soloPreferitoCb.checked = false;
  _markActive(settingsFuelGroup, 'all');
  _markActive(settingsFreshGroup, 'all');
  updateSettingsDotIndicator();
}

if (settingsResetBtn) {
  settingsResetBtn.addEventListener('click', () => {
    resetFilters();
    dispatchSearch();
  });
}

/* ── Toggle settings panel via gear icon ── */
function closeSettings() {
  if (!settingsPanel || settingsPanel.hidden) return;
  settingsPanel.hidden = true;
  if (searchSettingsBtn) {
    searchSettingsBtn.classList.remove('is-open');
    searchSettingsBtn.setAttribute('aria-expanded', 'false');
  }
}
function openSettings() {
  if (!settingsPanel) return;
  hideAutocomplete();
  settingsPanel.hidden = false;
  if (searchSettingsBtn) {
    searchSettingsBtn.classList.add('is-open');
    searchSettingsBtn.setAttribute('aria-expanded', 'true');
  }
}
if (searchSettingsBtn) {
  searchSettingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (settingsPanel.hidden) openSettings(); else closeSettings();
  });
}

/* ── "Vicino a me" scorciatoia nel pannello filtri ──
   Delega al gpsBtn esistente per evitare duplicazione della logica GPS. */
const settingsGpsBtn = document.getElementById('settingsGpsBtn');
const settingsGpsLabel = document.getElementById('settingsGpsLabel');
if (settingsGpsBtn) {
  settingsGpsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSettings();
    if (gpsBtn) gpsBtn.click();
  });
}
function syncSettingsGpsState() {
  if (!settingsGpsBtn) return;
  settingsGpsBtn.classList.toggle('is-active', !!gpsMode);
  settingsGpsBtn.setAttribute('aria-pressed', gpsMode ? 'true' : 'false');
  if (settingsGpsLabel) settingsGpsLabel.textContent = gpsMode ? 'Vicino a me \u2022 attiva' : 'Vicino a me';
}

function _syncGpsFab() {
  if (!sfGpsFab) return;
  sfGpsFab.classList.toggle('is-active', !!gpsMode);
  sfGpsFab.classList.toggle('is-loading', !!(gpsBtn && gpsBtn.classList.contains('loading')));
  sfGpsFab.setAttribute('aria-pressed', gpsMode ? 'true' : 'false');
  sfGpsFab.setAttribute('aria-label', gpsMode ? 'Disattiva GPS' : 'Attiva GPS');
}

// Se la focus mode è aperta con lo sheet ridotto (apertura "pulita"), portarlo
// a 'mid' quando arrivano risultati da un'azione esplicita (GPS/Invio/autocomplete).
// NON va chiamata sul typing debounced: combatterebbe un collapse manuale.
function _ensureSheetVisible() {
  if (window.RadarFocus && RadarFocus.isOpen
      && window.RadarSheet && RadarSheet.getState() === 'collapsed') {
    // On mobile, delay to let the keyboard fully close before expanding
    if (window.innerWidth < 900) {
      setTimeout(function () {
        if (window.RadarSheet && RadarSheet.getState() === 'collapsed') {
          RadarSheet.setState('mid');
        }
      }, 350);
      return;
    }
    RadarSheet.setState('mid');
  }
}
document.addEventListener('click', (e) => {
  if (!settingsPanel || settingsPanel.hidden) return;
  if (e.target.closest('#settingsPanel') || e.target.closest('#searchSettingsBtn')) return;
  closeSettings();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSettings();
});

/* ── Search input handlers ── */
if (searchInput) {
searchInput.addEventListener('input', () => {
  searchClear.classList.toggle('is-visible', !!searchInput.value);
  clearTimeout(searchTimer);
  // Exit GPS mode immediately on first keystroke: prevents stale gpsMode
  // flag causing _trySimulatedCenter to bail out, and keeps UI consistent
  // (radius panel, map circle, button state) with the new text search.
  if (gpsMode) exitGpsMode({ keepResults: false });
  const q = searchInput.value.trim();
  if (q.length >= 2) {
    showAutocomplete(q);
    searchTimer = setTimeout(doSearch, 140);
  } else if (q.length === 1) {
    showAutocomplete(q);
    searchResults.replaceChildren();
  } else {
    hideAutocomplete();
    searchResults.replaceChildren();
    if (window.RadarMap) window.RadarMap.clear();
  }
  acIdx = -1;
});

searchInput.addEventListener('focus', () => {
  if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('input');
});
searchInput.addEventListener('click', () => {
  if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('input');
});

function _srKbSet(cards, idx) {
  cards.forEach((c, i) => c.classList.toggle('sr-kb', i === idx));
  srKbIdx = idx;
  if (cards[idx]) cards[idx].scrollIntoView({ block: 'nearest' });
}

searchInput.addEventListener('keydown', (e) => {
  const items = autocompleteDropdown.querySelectorAll('.ac-item');
  const acOpen = items.length && autocompleteDropdown.classList.contains('open');
  if (e.key === 'ArrowDown' && acOpen) {
    e.preventDefault();
    acIdx = Math.min(acIdx + 1, items.length - 1);
    items.forEach((it, i) => { it.classList.toggle('ac-active', i === acIdx); it.setAttribute('aria-selected', i === acIdx ? 'true' : 'false'); });
    if (items[acIdx]) searchInput.setAttribute('aria-activedescendant', items[acIdx].id);
  } else if (e.key === 'ArrowUp' && acOpen) {
    e.preventDefault();
    acIdx = Math.max(acIdx - 1, 0);
    items.forEach((it, i) => { it.classList.toggle('ac-active', i === acIdx); it.setAttribute('aria-selected', i === acIdx ? 'true' : 'false'); });
    if (items[acIdx]) searchInput.setAttribute('aria-activedescendant', items[acIdx].id);
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !acOpen) {
    const cards = Array.from(searchResults.querySelectorAll('.sr-item'));
    if (!cards.length) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown'
      ? Math.min(srKbIdx + 1, cards.length - 1)
      : Math.max(srKbIdx - 1, 0);
    _srKbSet(cards, next);
  } else if (e.key === 'Enter') {
    if (!acOpen && srKbIdx >= 0) {
      const cards = Array.from(searchResults.querySelectorAll('.sr-item'));
      const card = cards[srKbIdx];
      if (card) {
        e.preventDefault();
        const id = card.dataset.stationId;
        if (window.RadarSheet && RadarSheet.getState() === 'full') RadarSheet.setState('mid');
        if (id && window.RadarMap && RadarMap.focusStation) RadarMap.focusStation(id);
        return;
      }
    }
    // Enter: se c'è una suggestion selezionata usala, altrimenti chiudi il
    // dropdown e forza un doSearch finale (la tastiera mobile si chiude con blur).
    e.preventDefault();
    if (acOpen && acIdx >= 0) {
      const sel = items[acIdx];
      if (sel) {
        searchInput.value = sel.dataset.val || sel.textContent;
        searchClear.classList.add('is-visible');
      }
    }
    hideAutocomplete();
    // Try simulated GPS center FIRST — if it activates, skip doSearch
    // so the map only does one fitBounds (on the commune circle).
    var simActivated = _trySimulatedCenter();
    if (!simActivated) doSearch(true);
    if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open(simActivated ? 'search' : 'search');
    try { searchInput.blur(); } catch (_) {}
    _ensureSheetVisible();
  } else if (e.key === 'Escape' && acOpen) {
    hideAutocomplete();
  }
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.classList.remove('is-visible');
  searchResults.replaceChildren();
  hideAutocomplete();
  if (gpsMode) exitGpsMode({ keepResults: false });
  else if (window.RadarMap) window.RadarMap.clear();
});

// Prefill from Area Personale
try {
  const prefill = sessionStorage.getItem('rb-search-prefill');
  if (prefill) {
    sessionStorage.removeItem('rb-search-prefill');
    searchInput.value = prefill;
    searchClear.classList.add('is-visible');
    setTimeout(() => {
      if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('search');
      doSearch(true);
    }, 100);
  }
} catch (e) {}

} // end if (searchInput)

/* ── Autocomplete ── */
function hideAutocomplete() {
  if (!searchInput) return;
  autocompleteDropdown.classList.remove('open');
  autocompleteDropdown.replaceChildren();
  acIdx = -1;
  searchInput.setAttribute('aria-expanded', 'false');
  searchInput.removeAttribute('aria-activedescendant');
}

function showAutocomplete(q) {
  if (!siciliaData) {
    const loadEl = document.createElement('div');
    loadEl.className = 'ac-loading';
    loadEl.textContent = 'Caricamento…';
    autocompleteDropdown.replaceChildren(loadEl);
    autocompleteDropdown.classList.add('open');
    loadSicilia().then(() => { if (siciliaData) showAutocomplete(q); });
    return;
  }
  buildAcIndex();

  const qn = normStr(q);
  if (!qn) { hideAutocomplete(); return; }
  const tokens = qn.split(' ').filter(Boolean);
  const firstTok = tokens[0];

  // Score per tipo: prefix=3, word-start=2, substring=1, fuzzy=0.5
  function scoreField(field) {
    if (!field) return 0;
    if (field.startsWith(firstTok)) return 3;
    if ((' ' + field).indexOf(' ' + firstTok) >= 0) return 2;
    if (field.indexOf(firstTok) >= 0) return 1;
    return 0;
  }

  const bandiere = new Map();
  const comuni = new Map();
  const stazioni = [];
  let anyMatch = false;

  for (let i = 0; i < _acIndex.length; i++) {
    const it = _acIndex[i];
    const hay = it.nb + ' ' + it.nc + ' ' + it.na + ' ' + it.np;
    const allIn = tokens.every(t => hay.indexOf(t) >= 0);
    if (!allIn) continue;
    anyMatch = true;

    if (it.ref.bandiera) {
      const key = it.ref.bandiera;
      const cur = bandiere.get(key) || { text: key, type: 'bandiera', icon: '\u26FD', count: 0, score: 0 };
      cur.count++;
      cur.score = Math.max(cur.score, scoreField(it.nb));
      bandiere.set(key, cur);
    }
    if (it.ref.comune) {
      const key = it.ref.comune;
      const cur = comuni.get(key) || { text: key, type: 'comune', icon: '\uD83D\uDCCD', count: 0, sub: it.ref.provincia, score: 0 };
      cur.count++;
      cur.score = Math.max(cur.score, scoreField(it.nc));
      comuni.set(key, cur);
    }
    // Raccogli stazioni individuali solo se match forte (prefix o word-start).
    if (stazioni.length < 40) {
      const sStaz = Math.max(scoreField(it.nb), scoreField(it.nc), scoreField(it.na));
      if (sStaz >= 2) {
        stazioni.push({
          text: (it.ref.bandiera || 'Stazione') + ' \u00B7 ' + (it.ref.comune || ''),
          sub: it.ref.indirizzo || '',
          type: 'stazione',
          icon: '\u26FD',
          score: sStaz,
          val: ((it.ref.bandiera || '') + ' ' + (it.ref.comune || '')).trim()
        });
      }
    }
  }

  // Fuzzy fallback: nessun match esatto e query single-token >=4 char → Levenshtein ≤1.
  if (!anyMatch && tokens.length === 1 && firstTok.length >= 4) {
    const seenB = new Set(), seenC = new Set();
    for (let i = 0; i < _acIndex.length; i++) {
      const it = _acIndex[i];
      if (it.ref.bandiera && !seenB.has(it.ref.bandiera)) {
        const bw = it.nb.split(' ');
        if (bw.some(w => w.length >= 3 && withinEditDistance1(w, firstTok))) {
          seenB.add(it.ref.bandiera);
          const cur = bandiere.get(it.ref.bandiera) || { text: it.ref.bandiera, type: 'bandiera', icon: '\u26FD', count: 0, score: 0.5, fuzzy: true };
          cur.count++; bandiere.set(it.ref.bandiera, cur);
        }
      }
      if (it.ref.comune && !seenC.has(it.ref.comune)) {
        const cw = it.nc.split(' ');
        if (cw.some(w => w.length >= 3 && withinEditDistance1(w, firstTok))) {
          seenC.add(it.ref.comune);
          const cur = comuni.get(it.ref.comune) || { text: it.ref.comune, type: 'comune', icon: '\uD83D\uDCCD', count: 0, sub: it.ref.provincia, score: 0.5, fuzzy: true };
          cur.count++; comuni.set(it.ref.comune, cur);
        }
      }
    }
  }

  const byScoreCount = (a, b) => (b.score - a.score) || (b.count - a.count);
  const rankedB = [...bandiere.values()].sort(byScoreCount).slice(0, 3);
  const rankedC = [...comuni.values()].sort(byScoreCount).slice(0, 3);
  const rankedS = stazioni.sort((a, b) => b.score - a.score).slice(0, 3);

  const merged = [...rankedB, ...rankedC, ...rankedS]
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 8);

  if (!merged.length) { hideAutocomplete(); return; }

  function highlightMatch(text) {
    const idx = text.toLowerCase().indexOf(firstTok);
    if (idx < 0) return esc(text);
    return esc(text.substring(0, idx)) + '<mark>' + esc(text.substring(idx, idx + firstTok.length)) + '</mark>' + esc(text.substring(idx + firstTok.length));
  }

  let html = '';
  merged.forEach((s, i) => {
    const typeClass = 'ac-type-' + s.type;
    const typeLabel = s.type === 'bandiera' ? 'Marchio' : s.type === 'comune' ? 'Comune' : 'Stazione';
    const val = s.val || s.text;
    html += '<div class="ac-item' + (s.fuzzy ? ' ac-fuzzy' : '') + '" id="ac-item-' + i + '" role="option" aria-selected="false" data-val="' + esc(val) + '">';
    html += '<span class="ac-item-icon">' + s.icon + '</span>';
    html += '<span class="ac-item-text">' + highlightMatch(s.text) + '</span>';
    if (s.sub) html += '<span class="ac-item-sub">' + esc(s.sub) + '</span>';
    html += '<span class="ac-item-type ' + typeClass + '">' + typeLabel + '</span>';
    html += '</div>';
  });

  autocompleteDropdown.innerHTML = html;
  autocompleteDropdown.classList.add('open');
  searchInput.setAttribute('aria-expanded', 'true');

  autocompleteDropdown.querySelectorAll('.ac-item').forEach(item => {
    item.addEventListener('click', () => {
      searchInput.value = item.dataset.val;
      searchClear.classList.add('is-visible');
      hideAutocomplete();
      // Try simulated GPS center FIRST
      var simActivated = _trySimulatedCenter();
      if (!simActivated) doSearch(true);
      if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('autocomplete');
      _ensureSheetVisible();
      if (!simActivated) searchInput.focus({ preventScroll: true });
    });
  });
}


/* ── Main search ── */
function doSearch(fitMap) {
  if (gpsMode) exitGpsMode({ keepResults: true });
  // NON chiamare hideAutocomplete() qui: doSearch viene invocato via debounce 140ms
  // dal listener 'input', e se chiudessimo il dropdown ad ogni keystroke l'utente
  // vedrebbe il dropdown lampeggiare. Il dropdown si chiude da solo su: click fuori
  // (.search-box), click su suggerimento, Esc, o click sul pulsante clear.
  const q = searchInput.value.trim().toLowerCase();
  if (q.length < 2) { searchResults.innerHTML = ''; return; }
  if (!siciliaData) {
    // Stato "caricamento"; se loadSicilia fallisce evitiamo loop ricorsivo e
    // mostriamo un messaggio di errore invece di richiamare doSearch a vuoto.
    searchResults.innerHTML = '<div class="sr-empty"><div class="price-skeleton" style="width:140px;height:14px;margin:0 auto 8px"></div>Caricamento stazioni...</div>';
    loadSicilia().then(() => {
      if (siciliaData) doSearch();
      else searchResults.innerHTML = '<div class="sr-empty"><div style="font-size:28px;margin-bottom:6px;opacity:.5">&#9888;&#65039;</div>Impossibile caricare l\u2019elenco stazioni.<div style="font-size:11px;margin-top:4px;opacity:.7">Ricarica la pagina per riprovare.</div></div>';
    });
    return;
  }

  const terms = q.split(/\s+/);
  let results = siciliaData.stazioni.filter(s => {
    // FIX 4 — Campi null/undefined venivano concatenati come stringa "null" o "undefined",
    // causando falsi positivi se l'utente cercava "null". filter(Boolean) li esclude.
    const hay = [s.bandiera, s.comune, s.indirizzo, s.provincia].filter(Boolean).join(' ').toLowerCase();
    return terms.every(t => hay.includes(t));
  });

  if (activeFilter === 'benzina') results = results.filter(s => s.carburante === 'benzina');
  else if (activeFilter === 'gasolio') results = results.filter(s => s.carburante === 'gasolio');

  if (soloAffidabiliCb && soloAffidabiliCb.checked) results = results.filter(s => s.affidabile && !s.incerto);

  if (maxGiorniFa != null) results = results.filter(s => (s.giorni_fa == null ? Infinity : s.giorni_fa) <= maxGiorniFa);

  if (soloPreferitoCb && soloPreferitoCb.checked && window.RadarFavorites) {
    const _favSet = new Set(RadarFavorites.getAll());
    results = results.filter(s => _favSet.has(String(s.id || s.idimpianto || '')));
  }

  results.sort((a, b) => {
    if (a.incerto !== b.incerto) return a.incerto ? 1 : -1;
    const aAff = a.affidabile ? 1 : 0;
    const bAff = b.affidabile ? 1 : 0;
    if (aAff !== bAff) return bAff - aAff;
    return a.prezzo - b.prezzo;
  });

  const isFocusOpen = window.RadarFocus && window.RadarFocus.isOpen;
  const isDesktop = window.matchMedia('(min-width:900px)').matches;
  const isMobile = window.innerWidth <= 767;
  const cap = (isFocusOpen && isDesktop) ? 80 : isMobile ? 20 : 30;
  const shown = results.slice(0, cap);

  let html = '';
  if (results.length > 0) {
    html += '<div class="sr-count">' + results.length + ' risultat' + (results.length === 1 ? 'o' : 'i') + (results.length > cap ? ' (primi ' + cap + ')' : '') + '</div>';
  }
  shown.forEach((s, idx) => { html += srItemHtml(s, idx, null); });
  if (!results.length) html = '<div class="sr-empty"><div style="font-size:28px;margin-bottom:6px;opacity:.5">&#128270;</div>Nessuna stazione trovata per &ldquo;' + esc(q) + '&rdquo;<div style="font-size:11px;margin-top:4px;opacity:.7">Prova con il nome del comune o della bandiera</div></div>';
  const htmlSnapshot = html;
  requestAnimationFrame(() => { searchResults.innerHTML = htmlSnapshot; });

  // Sync mappa con risultati ricerca testuale.
  // IMPORTANTE: passare `results` (tutti) e non `shown` (primi 30 sort-by-prezzo).
  // Col filtro "all" `shown` tende ad essere quasi solo gasolio (più economico),
  // quindi la mappa mostrerebbe solo marker verdi. Con `results` il raggruppamento
  // per coord (_groupStations) produce correttamente marker dual benzina+gasolio.
  // fitMap=true solo su Enter/autocomplete-click (non per ogni keystroke debounced).
  if (window.RadarMap) {
    if (results.length) window.RadarMap.showSearchResults(results, activeFilter, !!fitMap);
    else window.RadarMap.clear();
  }
}

/* ── Close autocomplete on outside click ── */
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-box')) hideAutocomplete();
});

/* ── Hover card → evidenzia pin corrispondente sulla mappa (desktop).
   mouseenter/leave non bubblano: delega in capture phase su searchResults. */
if (searchResults) {
  searchResults.addEventListener('mouseover', (e) => {
    const card = e.target.closest('.sr-item');
    if (!card) return;
    const id = card.dataset.stationId;
    if (id && window.RadarMap && RadarMap.highlight) RadarMap.highlight(id, true);
  });
  searchResults.addEventListener('mouseout', (e) => {
    const card = e.target.closest('.sr-item');
    if (!card) return;
    // Evita flicker se il mouse resta dentro la stessa card (figli interni).
    if (card.contains(e.relatedTarget)) return;
    const id = card.dataset.stationId;
    if (id && window.RadarMap && RadarMap.highlight) RadarMap.highlight(id, false);
  });

  searchResults.addEventListener('click', (e) => {
    const simToRealBtn = e.target.closest('.sim-to-real-gps-btn');
    if (simToRealBtn) {
      if (typeof exitGpsMode === 'function') exitGpsMode({ keepResults: true });
      if (typeof handleGpsClick === 'function') handleGpsClick();
      return;
    }
    const sortBtn = e.target.closest('.gst-btn');
    if (sortBtn) {
      gpsSortByPrice = sortBtn.dataset.sort === 'price';
      renderGpsResults();
      return;
    }
    const simInfoBtn = e.target.closest('.sr-sim-info-btn');
    if (simInfoBtn) {
      const parent = simInfoBtn.closest('.sr-sim-note');
      if (parent) parent.classList.toggle('is-open');
      return;
    }
    if (e.target.closest('a, .sr-fav-btn')) return;
    const card = e.target.closest('.sr-item');
    if (!card) return;
    const id = card.dataset.stationId;
    if (!id) return;
    if (window.RadarSheet && RadarSheet.getState() === 'full') RadarSheet.setState('mid');
    if (window.RadarMap) {
      if (RadarMap.highlight) {
        RadarMap.highlight(id, true);
        setTimeout(() => { if (window.RadarMap && RadarMap.highlight) RadarMap.highlight(id, false); }, 1500);
      }
      if (RadarMap.focusStation) RadarMap.focusStation(id);
    }
  });

  // Resetta l'indice tastiera ogni volta che i risultati vengono re-renderizzati.
  new MutationObserver(() => { srKbIdx = -1; }).observe(searchResults, { childList: true });
}

/* ── GPS "Vicino a me" ───────────────────────────────────────────────
   Calcolo distanze in Vanilla JS (Haversine), nessuna API esterna.
   Strategia: distanza precalcolata una sola volta al fix GPS,
   lo slider filtra per soglia senza ricalcolare (O(n) vs O(n*tick)). */

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function formatDist(km) {
  if (km == null) return '';
  if (km < 1) return Math.round(km * 1000) + ' m';
  if (km < 10) return km.toFixed(1) + ' km';
  return Math.round(km) + ' km';
}

// Bounding box Sicilia (stesso principio del processor.py: margine generoso).
function isInSicily(lat, lon) {
  return lat >= 36.3 && lat <= 38.6 && lon >= 11.9 && lon <= 15.9;
}

function precomputeDistances() {
  if (!gpsCoords || !siciliaData) return;
  siciliaData.stazioni.forEach(s => {
    if (typeof s.lat === 'number' && typeof s.lon === 'number') {
      s._distKm = haversineKm(gpsCoords.lat, gpsCoords.lon, s.lat, s.lon);
    } else {
      s._distKm = null;
    }
  });
}

function exitGpsMode(opts) {
  opts = opts || {};

  gpsMode = false;
  gpsCoords = null;
  gpsSimulated = false;
  simComune = null;
  gpsRadiusKm = GPS_DEFAULT_RADIUS;
  if (gpsBtn) gpsBtn.classList.remove('active', 'loading');
  if (gpsBtnLabel) gpsBtnLabel.textContent = 'Vicino a me';
  if (gpsBtn) gpsBtn.setAttribute('aria-pressed', 'false');
  if (gpsRadius) gpsRadius.hidden = true;
  // reset preset highlight sul default
  gpsRadiusPresets.forEach(c => c.classList.toggle('active', parseInt(c.dataset.km, 10) === GPS_DEFAULT_RADIUS));
  if (siciliaData && siciliaData.stazioni) {
    siciliaData.stazioni.forEach(s => { if ('_distKm' in s) delete s._distKm; });
  }
  try { gpsSortByPrice = localStorage.getItem('rb-sort-pref') === 'price'; } catch(e) { gpsSortByPrice = false; }
  if (!opts.keepResults) searchResults.replaceChildren();
  if (window.RadarMap) window.RadarMap.clear();
  syncSettingsGpsState();
  _syncGpsFab();
}

// Dispatcher: ricerca testo o ricerca GPS a seconda del mode corrente.
function dispatchSearch() {
  if (gpsMode) renderGpsResults();
  else doSearch(true);
}

function renderGpsResults() {
  if (!gpsMode || !gpsCoords || !siciliaData) return;
  const radius = gpsRadiusKm || GPS_DEFAULT_RADIUS;
  updateGpsChipLabel(radius);

  const outsideSicily = !isInSicily(gpsCoords.lat, gpsCoords.lon);

  let results = siciliaData.stazioni.filter(s => s._distKm != null && s._distKm <= radius);

  if (activeFilter === 'benzina') results = results.filter(s => s.carburante === 'benzina');
  else if (activeFilter === 'gasolio') results = results.filter(s => s.carburante === 'gasolio');

  if (soloAffidabiliCb && soloAffidabiliCb.checked) {
    results = results.filter(s => s.affidabile && !s.incerto);
  }

  if (maxGiorniFa != null) results = results.filter(s => (s.giorni_fa == null ? Infinity : s.giorni_fa) <= maxGiorniFa);

  if (soloPreferitoCb && soloPreferitoCb.checked && window.RadarFavorites) {
    const _favSet = new Set(RadarFavorites.getAll());
    results = results.filter(s => _favSet.has(String(s.id || s.idimpianto || '')));
  }

  if (gpsSortByPrice) {
    results.sort((a, b) => {
      if (a.incerto !== b.incerto) return a.incerto ? 1 : -1;
      return a.prezzo - b.prezzo;
    });
  } else {
    results.sort((a, b) => {
      if (a.incerto !== b.incerto) return a.incerto ? 1 : -1;
      if (Math.abs(a._distKm - b._distKm) > 0.05) return a._distKm - b._distKm;
      return a.prezzo - b.prezzo;
    });
  }

  const isFocusOpen2 = window.RadarFocus && window.RadarFocus.isOpen;
  const isDesktop2 = window.matchMedia('(min-width:900px)').matches;
  const isMobile2 = window.innerWidth <= 767;
  const cap2 = (isFocusOpen2 && isDesktop2) ? 80 : isMobile2 ? 20 : 30;
  const shown = results.slice(0, cap2);

  // Sync mappa: utente + cerchio + marker (tutti i risultati nel raggio,
  // non solo i primi mostrati) così l'utente vede la densità reale.
  if (window.RadarMap) {
    window.RadarMap.showGps(gpsCoords, radius, outsideSicily ? [] : results, activeFilter, { simulated: gpsSimulated });
  }

  let html = '';
  if (outsideSicily) {
    html = '<div class="sr-empty"><div style="font-size:28px;margin-bottom:6px;opacity:.7">\uD83D\uDCCD</div>Sembra che tu sia fuori dalla Sicilia.<div style="font-size:11px;margin-top:4px;opacity:.7">Radar Benzina copre solo la Sicilia. Prova la ricerca per comune o bandiera.</div></div>';
    searchResults.innerHTML = html;
    return;
  }

  if (!results.length) {
    html = '<div class="sr-empty"><div style="font-size:28px;margin-bottom:6px;opacity:.5">\uD83D\uDCCD</div>Nessuna stazione entro ' + radius + '&nbsp;km.<div style="font-size:11px;margin-top:4px;opacity:.7">Tocca un raggio pi\u00F9 ampio qui sopra.</div></div>';
    searchResults.innerHTML = html;
    return;
  }

  if (gpsSimulated && simComune) {
    html += '<div class="sr-sim-note">' +
      '<div class="sr-sim-note-inner">' +
        '<div class="sr-sim-note-icon">📍</div>' +
        '<div class="sr-sim-note-text">Centro di <strong>' + esc(simComune) + '</strong> &middot; stimata (no GPS)</div>' +
        '<button class="sr-sim-info-btn" type="button" aria-label="Come funziona">' +
          '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg>' +
        '</button>' +
      '</div>' +
      '<div class="sr-sim-note-desc">' +
        'Poiché non stai utilizzando la posizione GPS, ti mostriamo le stazioni più vicine al centro di <strong>' + esc(simComune) + '</strong>. Le distanze sono indicative.' +
        '<div style="margin-top: 12px; margin-bottom: 4px;">' +
          '<button class="rs-gps-btn sim-to-real-gps-btn" type="button"><span class="rs-gps-icon">📍</span> Usa la mia posizione reale</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  html += '<div class="sr-count sr-count--gps">'
    + '<span>' + results.length + ' stazion' + (results.length === 1 ? 'e' : 'i') + ' entro ' + radius + '&nbsp;km' + (results.length > cap2 ? ' (prime ' + cap2 + ')' : '') + '</span>'
    + '<div class="gst-wrap">'
    + '<button class="gst-btn' + (gpsSortByPrice ? '' : ' gst-active') + '" data-sort="dist" type="button">Distanza</button>'
    + '<button class="gst-btn' + (gpsSortByPrice ? ' gst-active' : '') + '" data-sort="price" type="button">Prezzo</button>'
    + '</div></div>';

  shown.forEach((s, idx) => { html += srItemHtml(s, idx, formatDist(s._distKm)); });

  const htmlSnapshot = html;
  requestAnimationFrame(() => { searchResults.innerHTML = htmlSnapshot; });
}

const mapPermissionPopup = document.getElementById('mapPermissionPopup');
const mapPermissionTitle = document.getElementById('mapPermissionTitle');
const mapPermissionDesc = document.getElementById('mapPermissionDesc');
const mapPermissionClose = document.getElementById('mapPermissionClose');

function hidePermissionPopup() {
  if (mapPermissionPopup) mapPermissionPopup.hidden = true;
}
function showPermissionPopup(title, body) {
  if (!mapPermissionPopup) return;
  if (mapPermissionTitle) mapPermissionTitle.textContent = title;
  if (mapPermissionDesc) mapPermissionDesc.textContent = body;
  mapPermissionPopup.hidden = false;
}
if (mapPermissionClose) {
  mapPermissionClose.addEventListener('click', hidePermissionPopup);
}

function gpsError(err) {
  let msg = 'Impossibile ottenere la tua posizione.';
  let hint = 'Controlla le autorizzazioni del browser e riprova.';
  let popupTitle = null, popupBody = null;
  if (err && err.code === 1) {
    msg = 'Hai negato l\u2019accesso alla posizione.';
    hint = 'Abilita la geolocalizzazione nelle impostazioni del browser per usare questa funzione.';
    popupTitle = 'Posizione bloccata';
    popupBody = 'Per usare \u00ABVicino a me\u00BB abilita la geolocalizzazione dalle impostazioni del browser, poi ricarica la pagina.';
  } else if (err && err.code === 2) {
    msg = 'Posizione non disponibile.';
    hint = 'Verifica che il GPS o la localizzazione del dispositivo siano attivi.';
    popupTitle = 'GPS non disponibile';
    popupBody = 'Attiva la localizzazione di sistema (GPS o servizi di posizione) e riprova.';
  } else if (err && err.code === 3) {
    msg = 'Richiesta scaduta.';
    hint = 'Riprova tra qualche secondo, magari spostandoti in un punto con segnale migliore.';
  } else if (err && err.message === 'data_unavailable') {
    msg = 'Elenco stazioni non disponibile.';
    hint = 'Ricarica la pagina e riprova.';
  } else if (err && err.message === 'unsupported') {
    msg = 'Il tuo browser non supporta la geolocalizzazione.';
    hint = 'Prova con la ricerca per comune o bandiera.';
    popupTitle = 'Geolocalizzazione non supportata';
    popupBody = 'Il tuo browser non supporta questa funzione. Prova la ricerca per comune o marchio.';
  }
  searchResults.innerHTML = '<div class="sr-empty"><div style="font-size:28px;margin-bottom:6px;opacity:.6">\uD83D\uDCCD</div>' + msg + '<div style="font-size:11px;margin-top:4px;opacity:.7">' + hint + '</div></div>';
  if (popupTitle && popupBody) showPermissionPopup(popupTitle, popupBody);
}



/* ── Centro comune senza GPS ──────────────────────────────────────────
   Centroide = media lat/lon delle stazioni del comune cercato (dati già
   in siciliaData, zero geocoding esterno §2). Non si finge GPS reale:
   marker/cerchio ambra + etichetta "posizione stimata" (§1 onestà). */
function comuneCentroid(comuneQuery) {
  if (!siciliaData) return null;
  const qn = normStr(comuneQuery);
  if (!qn) return null;
  const byComune = new Map();
  for (const s of siciliaData.stazioni) {
    if (typeof s.lat !== 'number' || typeof s.lon !== 'number') continue;
    if (!s.comune) continue;
    if (normStr(s.comune).indexOf(qn) < 0) continue;
    const k = s.comune;
    const g = byComune.get(k) || { comune: k, n: 0, lat: 0, lon: 0 };
    g.n++; g.lat += s.lat; g.lon += s.lon;
    byComune.set(k, g);
  }
  if (!byComune.size) return null;
  let best = null;
  for (const g of byComune.values()) if (!best || g.n > best.n) best = g;
  return { comune: best.comune, lat: best.lat / best.n, lon: best.lon / best.n };
}

function _srGuide(title, hint) {
  // Stessa estetica di .sr-empty ma costruita via DOM (testo statico, no innerHTML).
  const wrap = document.createElement('div');
  wrap.className = 'sr-empty';
  const ic = document.createElement('div');
  ic.style.cssText = 'font-size:28px;margin-bottom:6px;opacity:.6';
  ic.textContent = '📍';
  const t = document.createTextNode(title);
  const sub = document.createElement('div');
  sub.style.cssText = 'font-size:11px;margin-top:4px;opacity:.7';
  sub.textContent = hint;
  wrap.appendChild(ic);
  wrap.appendChild(t);
  wrap.appendChild(sub);
  searchResults.replaceChildren(wrap);
}

/* ── Auto-activate simulated center after text search ──
   Called BEFORE doSearch on Enter/autocomplete-click. If GPS is off and the
   query matches a known comune, synchronously enters simulated GPS mode.
   If already in GPS mode (e.g. user searches a second comune), resets the
   existing GPS state before re-activating for the new comune.
   Returns true if activated (caller should skip doSearch). */
function _trySimulatedCenter() {
  var q = searchInput ? searchInput.value : '';
  if (!q || q.trim().length < 2) return false;
  if (!siciliaData) return false;
  var c = comuneCentroid(q);
  if (!c) return false;
  // Reset existing GPS state cleanly before re-entering for new comune.
  // keepResults=true + no map clear: we're about to overwrite both immediately.
  if (gpsMode) {
    gpsMode = false; gpsCoords = null; gpsSimulated = false; simComune = null;
  }

  // Activate synchronously — data is already loaded
  gpsMode = true; gpsSimulated = true; simComune = c.comune;
  gpsCoords = { lat: c.lat, lon: c.lon };
  precomputeDistances();
  if (searchInput) { searchInput.value = ''; searchClear.classList.remove('is-visible'); }
  if (gpsBtn) { gpsBtn.classList.add('active'); gpsBtn.setAttribute('aria-pressed', 'true'); }
  if (gpsRadius) gpsRadius.hidden = false;
  setRadiusKm(GPS_DEFAULT_RADIUS, true);
  if (typeof stopPlaceholderRotation === 'function') stopPlaceholderRotation();
  syncSettingsGpsState();
  _syncGpsFab();
  if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('search');
  renderGpsResults();
  return true;
}
async function handleGpsClick() {
    if (gpsMode) {
      if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('gps');
      exitGpsMode({ keepResults: false });
      return;
    }

    // 1. Capture user gesture IMMEDIATELY prima di qualsiasi manipolazione del DOM.
    //    (Se RadarFocus.open sposta il gpsBtn nel DOM, Safari perde il trust del click e non mostra il prompt!)
    let gpsPromise = null;
    if ('geolocation' in navigator) {
      gpsPromise = new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 300000
        });
      });
    }

    if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('gps');
    hidePermissionPopup();
    
    if (!gpsPromise) { gpsError({ message: 'unsupported' }); return; }

    gpsBtn.classList.add('loading');
    _syncGpsFab();
    hideAutocomplete();

    try {

      // 2. Avvia in parallelo il caricamento dati
      const dataPromise = loadSicilia();

      // 3. Attendi la risoluzione di entrambi
      const [position] = await Promise.all([gpsPromise, dataPromise]);
      if (!siciliaData) throw new Error('data_unavailable');

      gpsCoords = { lat: position.coords.latitude, lon: position.coords.longitude };
      precomputeDistances();

      // Entra in GPS mode: pulisci il testo di ricerca per evitare stati misti.
      if (searchInput.value) { searchInput.value = ''; searchClear.classList.remove('is-visible'); }

      gpsMode = true;
      gpsBtn.classList.remove('loading');
      gpsBtn.classList.add('active');
      gpsBtn.setAttribute('aria-pressed', 'true');
      gpsRadius.hidden = false;
      setRadiusKm(GPS_DEFAULT_RADIUS, true);
      updateGpsChipLabel(gpsRadiusKm);
      if (typeof stopPlaceholderRotation === 'function') stopPlaceholderRotation();
      syncSettingsGpsState();

      _syncGpsFab();
      renderGpsResults();
      _ensureSheetVisible();
    } catch (e) {
      gpsBtn.classList.remove('loading');
      _syncGpsFab();
      gpsError(e);
    }
}

if (gpsBtn) gpsBtn.addEventListener('click', handleGpsClick);
if (sfGpsFab) sfGpsFab.addEventListener('click', handleGpsClick);

/* ── Radius: presets + slider, sincronizzati ── */
function _setSliderFill(km) {
  if (!gpsRadiusSlider) return;
  const pct = Math.max(0, Math.min(100, ((km - 1) / (GPS_MAX_RADIUS - 1)) * 100));
  gpsRadiusSlider.style.setProperty('--pct', pct.toFixed(1) + '%');
  gpsRadiusSlider.value = String(km);
}

function setRadiusKm(km, silent) {
  km = Math.max(1, Math.min(GPS_MAX_RADIUS, Math.round(km)));
  gpsRadiusKm = km;
  gpsRadiusPresets.forEach(c => c.classList.toggle('active', parseInt(c.dataset.km, 10) === km));
  _setSliderFill(km);
  if (gpsRadiusValue) gpsRadiusValue.textContent = km + ' km';
  updateGpsChipLabel(km);
  if (!silent && gpsMode) renderGpsResults();
}

gpsRadiusPresets.forEach(chip => {
  // Capture phase: vediamo l'evento PRIMA di qualsiasi altro listener.
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    // Difensivo: chiudi sempre il settings panel se aperto. Se per qualche
    // motivo è sopra il chip (z-index race condition), il prossimo click va
    // dritto al chip.
    if (typeof closeSettings === 'function') closeSettings();
    const km = parseInt(chip.dataset.km, 10);
    if (Number.isFinite(km)) setRadiusKm(km);
  }, true);
  // Pointerdown fallback: se Leaflet/qualunque overlay mangia il click event
  // ma non il pointerdown, almeno settiamo il raggio.
  chip.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
});

if (gpsRadiusSlider) {
  // Input: aggiornamento visivo immediato; i risultati si aggiornano on debounce
  let sliderDebounce = null;
  gpsRadiusSlider.addEventListener('input', (e) => {
    e.stopPropagation();
    const km = parseInt(gpsRadiusSlider.value, 10) || GPS_DEFAULT_RADIUS;
    gpsRadiusKm = km;
    _setSliderFill(km);
    if (gpsRadiusValue) gpsRadiusValue.textContent = km + ' km';
    gpsRadiusPresets.forEach(c => c.classList.toggle('active', parseInt(c.dataset.km, 10) === km));
    updateGpsChipLabel(km);
    clearTimeout(sliderDebounce);
    sliderDebounce = setTimeout(() => { if (gpsMode) renderGpsResults(); }, 120);
  });
  // Prevent touch gestures on the slider from being intercepted by the sheet
  gpsRadiusSlider.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });
  gpsRadiusSlider.addEventListener('touchmove', (e) => { e.stopPropagation(); }, { passive: true });
}

function updateGpsChipLabel(radius) {
  if (!gpsBtnLabel) return;
  gpsBtnLabel.textContent = gpsMode ? (radius + ' km') : 'Vicino a me';
}

if (gpsRadiusClose) {
  gpsRadiusClose.addEventListener('click', (e) => {
    e.stopPropagation();
    exitGpsMode({ keepResults: false });
  });
}

// Master catch-all: isola il box raggio dal mondo esterno (document handlers).
// BUBBLE PHASE (default, NO terzo arg true): l'evento prima arriva al chip/slider
// (AT_TARGET dove i loro listener girano), poi bubbla verso l'alto e qui viene
// fermato. Se usassimo capture phase, stopPropagation su un antenato bloccherebbe
// l'evento PRIMA che raggiunga il chip → i chip smetterebbero di rispondere.
// Applichiamo a entrambi: #gpsRadius (il box) E #sfRadiusSlot (contenitore esterno,
// padding scoperto tra header e box).
// Leaflet ascolta su .leaflet-container che è sibling DOM dello slot (non ancestor),
// quindi non riceve gli eventi del box anche senza capture phase — bubble basta.
function _isolateRadiusBox(el) {
  if (!el) return;
  const stop = (e) => { e.stopPropagation(); };
  el.addEventListener('pointerdown', stop);
  el.addEventListener('mousedown',   stop);
  el.addEventListener('click',       stop);
  el.addEventListener('dblclick',    stop);
  el.addEventListener('contextmenu', stop);
  el.addEventListener('wheel',       stop, { passive: true });
  el.addEventListener('touchstart',  stop, { passive: true });
}
_isolateRadiusBox(gpsRadius);
_isolateRadiusBox(document.getElementById('sfRadiusSlot'));
