/* a11y-prefs.js — controller della pagina Accessibilità / Area personale.
   Chiavi a11y (il Reset le azzera): rb-fontscale, rb-motion, rb-contrast,
     rb-theme-variant.
   Personalizzazione (NON resettate — sorgente unica condivisa col resto del sito):
     rb-home-zone (card comune), rb-classifica-hide-incerti (filtro classifica),
     rb-fuel-pref (default tab classifica), rb-start-page (redirect avvio).
   Applica live. Nessun innerHTML. Solo display di valori già pubblicati in
   data.json (§3.4/§4.5: nessun ricalcolo di medie/top3).
   Non tocca rb-theme né i preferiti/ricerche (feature esistenti). */
(function () {
  var root = document.documentElement;

  function get(k, def) {
    try { return localStorage.getItem(k) || def; } catch (e) { return def; }
  }
  function set(k, v) {
    try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {}
  }
  /* Toggle on/off: stato visivo coerente (aria-pressed + label).
     Solo textContent, nessun innerHTML. */
  function setToggle(el, on) {
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    el.textContent = on ? 'Attivo' : 'Attiva';
  }

  /* Evita transition storm quando si cambiano le impostazioni */
  function withNoTransition(fn) {
    var style = document.createElement('style');
    style.textContent = '* { transition: none !important; }';
    document.head.appendChild(style);
    fn();
    window.getComputedStyle(document.documentElement).opacity; // Force layout flush sicuro al 100%
    requestAnimationFrame(function() {
      requestAnimationFrame(function() {
        if(style.parentNode) style.parentNode.removeChild(style);
      });
    });
  }

  /* ---- Micro feedback "Salvato" (B6) ---- */
  var _savedTimer = null;
  function flashSaved(msg) {
    var el = document.getElementById('apSaved');
    if (!el) return;
    el.textContent = typeof msg === 'string' ? msg : 'Salvato';
    el.style.display = '';
    el.style.opacity = '1';
    if (_savedTimer) clearTimeout(_savedTimer);
    _savedTimer = setTimeout(function () {
      el.style.opacity = '0';
      setTimeout(function () { el.style.display = 'none'; el.style.opacity = '1'; }, 350);
    }, 1200);
  }

  /* ---- Importazione Preferenze da URL ---- */
  try {
    var params = new URLSearchParams(window.location.search);
    var imp = params.get('import_prefs');
    if (imp) {
      var parsed = JSON.parse(decodeURIComponent(atob(imp)));
      var allowedPrefs = {
        'rb-theme': 1, 'rb-fontscale': 1, 'rb-motion': 1, 'rb-contrast': 1,
        'rb-theme-variant': 1, 'rb-dyslexia': 1, 'rb-spacing': 1, 'rb-colorblind': 1,
        'rb-essential': 1, 'rb-no-glass': 1, 'rb-highlight-links': 1, 'rb-left-align': 1,
        'rb-accent': 1, 'rb-layout-compact': 1, 'rb-simple-bg': 1, 'rb-sysfont': 1,
        'rb-no-radarino': 1, 'rb-start-page': 1, 'rb-sort-pref': 1, 'rb-default-fuel': 1
      };
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (var k in parsed) {
          if (Object.prototype.hasOwnProperty.call(allowedPrefs, k) && typeof parsed[k] === 'string' && parsed[k].length <= 64) {
            try { localStorage.setItem(k, parsed[k]); } catch(e) {}
          }
        }
      }
      try { sessionStorage.setItem('ap-imported', '1'); } catch(e) {}
      window.location.replace(window.location.pathname);
      return;
    }
    if (sessionStorage.getItem('ap-imported') === '1') {
      sessionStorage.removeItem('ap-imported');
      setTimeout(function() { flashSaved('Impostazioni importate con successo!'); }, 500);
    }
  } catch(e) {
    if (window.location.search.indexOf('import_prefs') !== -1) {
      window.location.replace(window.location.pathname);
      return;
    }
  }

  function applyFont(v) {
    if (v === '70' || v === '90' || v === '112' || v === '125') root.style.fontSize = v + '%';
    else root.style.fontSize = '';
  }
  function initSeg(groupId, key, def, onApply) {
    var grp = document.getElementById(groupId);
    if (!grp) return;
    var cur = get(key, def);
    var btns = grp.querySelectorAll('button[data-val]');
    function sync(val) {
      for (var i = 0; i < btns.length; i++) {
        btns[i].setAttribute('aria-pressed', btns[i].dataset.val === val ? 'true' : 'false');
      }
    }
    sync(cur);
    grp.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-val]');
      if (!b) return;
      var val = b.dataset.val;
      withNoTransition(function() {
        (val === def) ? set(key, null) : set(key, val);
        sync(val);
        onApply(val);
      });
      flashSaved();
    });
    /* B7 — navigazione frecce ←/→ tra i pulsanti del segmented control. */
    grp.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var arr = Array.prototype.slice.call(btns);
      var idx = arr.indexOf(document.activeElement);
      if (idx === -1) return;
      e.preventDefault();
      var next = e.key === 'ArrowRight'
        ? (idx + 1) % arr.length
        : (idx - 1 + arr.length) % arr.length;
      arr[next].focus();
    });
  }

  initSeg('apFont', 'rb-fontscale', '100', applyFont);

  /* ---- Variante tema (Standard / Morbido / OLED) — ortogonale a rb-theme ---- */
  function applyVariant(v) {
    if (v === 'soft' || v === 'oled') root.setAttribute('data-theme-variant', v);
    else root.removeAttribute('data-theme-variant');
  }
  initSeg('apVariant', 'rb-theme-variant', 'default', applyVariant);

  /* ---- Colore Principale (Accent) ---- */
  function applyAccent(v) {
    if (v === 'blue' || v === 'purple' || v === 'amber') root.setAttribute('data-rb-accent', v);
    else root.removeAttribute('data-rb-accent');
  }
  initSeg('apAccent', 'rb-accent', 'default', applyAccent);

  /* ---- Carburante preferito (rb-fuel-pref) — sorgente unica letta da
         render-classifica.js e search.js. 'entrambi' = default storico → rimuove la chiave.
         Solo persistenza: l'effetto si applica al prossimo render classifica. ---- */
  initSeg('apFuelPref', 'rb-fuel-pref', 'entrambi', function () {});

  /* ---- Ordinamento GPS Preferito ---- */
  initSeg('apSortPref', 'rb-sort-pref', 'dist', function () {});

  /* ---- Riduci animazioni (toggle) ---- */
  var mot = document.getElementById('apMotion');
  if (mot) {
    var motOn = get('rb-motion', '') === 'reduce';
    setToggle(mot, motOn);
    mot.addEventListener('click', function () {
      motOn = !motOn;
      withNoTransition(function() {
        setToggle(mot, motOn);
        if (motOn) { set('rb-motion', 'reduce'); root.setAttribute('data-rb-motion', 'reduce'); }
        else { set('rb-motion', null); root.removeAttribute('data-rb-motion'); }
      });
      flashSaved();
    });
  }

  /* ---- Alto contrasto (toggle) ---- */
  var con = document.getElementById('apContrast');
  if (con) {
    var conOn = get('rb-contrast', '') === 'high';
    setToggle(con, conOn);
    con.addEventListener('click', function () {
      conOn = !conOn;
      withNoTransition(function() {
        setToggle(con, conOn);
        if (conOn) { set('rb-contrast', 'high'); root.setAttribute('data-rb-contrast', 'high'); }
        else { set('rb-contrast', null); root.removeAttribute('data-rb-contrast'); }
      });
      flashSaved();
    });
  }

  /* ---- Dislessia (toggle) ---- */
  var dys = document.getElementById('apDyslexia');
  if (dys) {
    var dysOn = get('rb-dyslexia', '') === 'true';
    setToggle(dys, dysOn);
    dys.addEventListener('click', function () {
      dysOn = !dysOn;
      withNoTransition(function() {
        setToggle(dys, dysOn);
        if (dysOn) { set('rb-dyslexia', 'true'); root.setAttribute('data-rb-dyslexia', 'true'); }
        else { set('rb-dyslexia', null); root.removeAttribute('data-rb-dyslexia'); }
      });
      flashSaved();
    });
  }

  /* ---- Spaziatura (toggle) ---- */
  var spc = document.getElementById('apSpacing');
  if (spc) {
    var spcOn = get('rb-spacing', '') === 'wide';
    setToggle(spc, spcOn);
    spc.addEventListener('click', function () {
      spcOn = !spcOn;
      withNoTransition(function() {
        setToggle(spc, spcOn);
        if (spcOn) { set('rb-spacing', 'wide'); root.setAttribute('data-rb-spacing', 'wide'); }
        else { set('rb-spacing', null); root.removeAttribute('data-rb-spacing'); }
      });
      flashSaved();
    });
  }

  /* ---- Daltonismo (toggle) ---- */
  var cbl = document.getElementById('apColorblind');
  if (cbl) {
    var cblOn = get('rb-colorblind', '') === 'true';
    setToggle(cbl, cblOn);
    cbl.addEventListener('click', function () {
      cblOn = !cblOn;
      withNoTransition(function() {
        setToggle(cbl, cblOn);
        if (cblOn) { set('rb-colorblind', 'true'); root.setAttribute('data-rb-colorblind', 'true'); }
        else { set('rb-colorblind', null); root.removeAttribute('data-rb-colorblind'); }
      });
      flashSaved();
    });
  }

  /* ---- Nascondi incerti — chiave UNICA condivisa con render-classifica.js
         ('1' = nascondi, '0'/assente = mostra). Default: mostra (§1 trasparenza). ---- */
  var hi = document.getElementById('apHideIncerti');
  if (hi) {
    var hiOn = get('rb-classifica-hide-incerti', '') === '1';
    setToggle(hi, hiOn);
    hi.addEventListener('click', function () {
      hiOn = !hiOn;
      withNoTransition(function() {
        setToggle(hi, hiOn);
        set('rb-classifica-hide-incerti', hiOn ? '1' : '0');
      });
      flashSaved();
    });
  }

  /* ---- Dati Essenziali ---- */
  var ess = document.getElementById('apEssential');
  if (ess) {
    var essOn = get('rb-essential', '') === 'true';
    setToggle(ess, essOn);
    ess.addEventListener('click', function () {
      essOn = !essOn;
      withNoTransition(function() {
        setToggle(ess, essOn);
        if (essOn) { set('rb-essential', 'true'); root.setAttribute('data-rb-essential', 'true'); }
        else { set('rb-essential', null); root.removeAttribute('data-rb-essential'); }
      });
      flashSaved();
    });
  }

  /* ---- No Glass ---- */
  var ngl = document.getElementById('apNoGlass');
  if (ngl) {
    var nglOn = get('rb-no-glass', '') === 'true';
    setToggle(ngl, nglOn);
    ngl.addEventListener('click', function () {
      nglOn = !nglOn;
      withNoTransition(function() {
        setToggle(ngl, nglOn);
        if (nglOn) { set('rb-no-glass', 'true'); root.setAttribute('data-rb-no-glass', 'true'); }
        else { set('rb-no-glass', null); root.removeAttribute('data-rb-no-glass'); }
      });
      flashSaved();
    });
  }

  /* ---- Highlight Links ---- */
  var hll = document.getElementById('apHighlightLinks');
  if (hll) {
    var hllOn = get('rb-highlight-links', '') === 'true';
    setToggle(hll, hllOn);
    hll.addEventListener('click', function () {
      hllOn = !hllOn;
      withNoTransition(function() {
        setToggle(hll, hllOn);
        if (hllOn) { set('rb-highlight-links', 'true'); root.setAttribute('data-rb-highlight-links', 'true'); }
        else { set('rb-highlight-links', null); root.removeAttribute('data-rb-highlight-links'); }
      });
      flashSaved();
    });
  }

  /* ---- Left Align ---- */
  var lfa = document.getElementById('apLeftAlign');
  if (lfa) {
    var lfaOn = get('rb-left-align', '') === 'true';
    setToggle(lfa, lfaOn);
    lfa.addEventListener('click', function () {
      lfaOn = !lfaOn;
      withNoTransition(function() {
        setToggle(lfa, lfaOn);
        if (lfaOn) { set('rb-left-align', 'true'); root.setAttribute('data-rb-left-align', 'true'); }
        else { set('rb-left-align', null); root.removeAttribute('data-rb-left-align'); }
      });
      flashSaved();
    });
  }

    /* ---- Layout Compatto ---- */
  var cmp = document.getElementById('apCompact');
  if (cmp) {
    var cmpOn = get('rb-layout-compact', '') === 'true';
    setToggle(cmp, cmpOn);
    cmp.addEventListener('click', function () {
      cmpOn = !cmpOn;
      withNoTransition(function() {
        setToggle(cmp, cmpOn);
        if (cmpOn) { set('rb-layout-compact', 'true'); root.setAttribute('data-rb-layout', 'compact'); }
        else { set('rb-layout-compact', null); root.removeAttribute('data-rb-layout'); }
      });
      flashSaved();
    });
  }

  /* ---- Nascondi Radarino ---- */
  var norad = document.getElementById('apNoRadarino');
  if (norad) {
    var noradOn = get('rb-no-radarino', '') === 'true';
    setToggle(norad, noradOn);
    norad.addEventListener('click', function () {
      noradOn = !noradOn;
      withNoTransition(function() {
        setToggle(norad, noradOn);
        if (noradOn) { set('rb-no-radarino', 'true'); root.setAttribute('data-rb-no-radarino', 'true'); }
        else { set('rb-no-radarino', null); root.removeAttribute('data-rb-no-radarino'); }
      });
      flashSaved();
    });
  }

  /* ---- Sfondo Semplice ---- */
  var sbg = document.getElementById('apSimpleBg');
  if (sbg) {
    var sbgOn = get('rb-simple-bg', '') === 'true';
    setToggle(sbg, sbgOn);
    sbg.addEventListener('click', function () {
      sbgOn = !sbgOn;
      withNoTransition(function() {
        setToggle(sbg, sbgOn);
        if (sbgOn) { set('rb-simple-bg', 'true'); root.setAttribute('data-rb-simple-bg', 'true'); }
        else { set('rb-simple-bg', null); root.removeAttribute('data-rb-simple-bg'); }
      });
      flashSaved();
    });
  }

  /* ---- Font di Sistema ---- */
  var sysf = document.getElementById('apSysFont');
  if (sysf) {
    var sysfOn = get('rb-sysfont', '') === 'true';
    setToggle(sysf, sysfOn);
    sysf.addEventListener('click', function () {
      sysfOn = !sysfOn;
      withNoTransition(function() {
        setToggle(sysf, sysfOn);
        if (sysfOn) { set('rb-sysfont', 'true'); root.setAttribute('data-rb-sysfont', 'true'); }
        else { set('rb-sysfont', null); root.removeAttribute('data-rb-sysfont'); }
      });
      flashSaved();
    });
  }

  /* ---- Avvio Potenziato (start-page) ---- */
  var spSel = document.getElementById('apStartPageSelect');
  if (spSel) {
    var spVal = get('rb-start-page', 'home');
    // Seleziona il valore salvato (se presente) oppure 'home'
    var found = false;
    for (var i = 0; i < spSel.options.length; i++) {
      if (spSel.options[i].value === spVal) { found = true; break; }
    }
    spSel.value = found ? spVal : 'home';
    
    spSel.addEventListener('change', function () {
      var v = spSel.value;
      if (v === 'home') set('rb-start-page', null);
      else set('rb-start-page', v);
      flashSaved();
    });
  }

  /* ---- B7: OS prefers-* hints (suggerimento, non forzante — §6.6 opt-in) ---- */
  (function () {
    try {
      var mqMotion   = window.matchMedia('(prefers-reduced-motion: reduce)');
      var mqContrast = window.matchMedia('(prefers-contrast: more)');
      var motHint = document.getElementById('apMotionHint');
      var conHint = document.getElementById('apContrastHint');
      if (motHint && mqMotion.matches && get('rb-motion', '') !== 'reduce') {
        motHint.style.display = '';
      }
      if (conHint && mqContrast.matches && get('rb-contrast', '') !== 'high') {
        conHint.style.display = '';
      }
    } catch (e) {}
  })();

  /* ---- Card comune di riferimento — selezione presentazionale da
         sicilia_completa.json (tutta la Sicilia, 3097+ stazioni).
         Precedente: search.js:528-552 usa lo stesso pattern filter+sort.
         NON ricalcola medie/top3 (§3.4/§4.5 intatti).
         INCERTO mostrato come avviso onesto (§1, §3.6 intatti). ---- */
  var selZone = document.getElementById('apHomeZone');
  var cardEl  = document.getElementById('apHomeCard');
  if (selZone && cardEl) {
    var HOME_KEY = 'rb-home-zone';
    var stateEl  = document.getElementById('apHomeState');

    function showState(msg) { if (stateEl) { stateEl.textContent = msg; stateEl.style.display = ''; } }
    function hideState()    { if (stateEl) stateEl.style.display = 'none'; }
    function showLoading()  { showState('Carico l’elenco dei comuni…'); }
    function hideLoading()  { hideState(); }
    function showLoadError(){ showState('Elenco comuni non disponibile ora. Riprova più tardi.'); }

    function fmtPrice(p) {
      return (typeof prezzoTesto === 'function') ? prezzoTesto(p) : Number(p).toFixed(3);
    }

    /* Title Case per display (il comune in sicilia_completa è MAIUSCOLO). */
    function titleCase(s) {
      return String(s).toLowerCase().replace(/(^|[\s'\-])([a-zà-ü])/g,
        function (_, sep, ch) { return sep + ch.toUpperCase(); });
    }

    /* Lista deduplicata di tutti i comuni siciliani da siciliaData.stazioni.
       Chiave interna UPPERCASE, label Title Case per display. */
    function comuniList() {
      var seen = {};
      var out  = [];
      var st   = (typeof siciliaData !== 'undefined' && siciliaData && siciliaData.stazioni) ? siciliaData.stazioni : [];
      for (var i = 0; i < st.length; i++) {
        var raw = st[i].comune;
        if (!raw) continue;
        var key = String(raw).trim().toUpperCase();
        if (seen[key]) continue;
        seen[key] = 1;
        out.push({ key: key, label: titleCase(key) });
      }
      out.sort(function (a, b) { return a.label.localeCompare(b.label, 'it'); });
      return out;
    }

    /* Stazione più economica per comune+carburante da sicilia_completa.
       Selezione presentazionale identica a search.js:528-552.
       Include incerte (sicilia_completa.include_incerto:true) — flag §1. */
    function cheapest(comuneKey, fuel) {
      var best = null;
      var st   = (typeof siciliaData !== 'undefined' && siciliaData && siciliaData.stazioni) ? siciliaData.stazioni : [];
      for (var i = 0; i < st.length; i++) {
        var s = st[i];
        if (s.carburante !== fuel) continue;
        if (String(s.comune).trim().toUpperCase() !== comuneKey) continue;
        if (typeof s.prezzo !== 'number') continue;
        if (!best || s.prezzo < best.prezzo) best = s;
      }
      return best;
    }

    function maxPrice(comuneKey, fuel) {
      var highest = null;
      var st   = (typeof siciliaData !== 'undefined' && siciliaData && siciliaData.stazioni) ? siciliaData.stazioni : [];
      for (var i = 0; i < st.length; i++) {
        var s = st[i];
        if (s.carburante !== fuel) continue;
        if (String(s.comune).trim().toUpperCase() !== comuneKey) continue;
        if (typeof s.prezzo !== 'number') continue;
        if (!highest || s.prezzo > highest.prezzo) highest = s;
      }
      return highest;
    }

    function fuelRow(label, s) {
      var row  = document.createElement('div');
      row.className = 'ap-hc-row';
      var left = document.createElement('div');
      var fl   = document.createElement('div');
      fl.className = 'ap-hc-fuel';
      fl.textContent = label;
      left.appendChild(fl);
      var meta = document.createElement('div');
      meta.className = 'ap-hc-meta';
      if (s) {
        var bits = [];
        if (s.bandiera) bits.push(s.bandiera);
        if (s.comune)   bits.push(titleCase(s.comune));
        meta.textContent = bits.join(' · ');
      } else {
        meta.textContent = 'nessun dato disponibile';
      }
      left.appendChild(meta);
      row.appendChild(left);
      var price = document.createElement('div');
      price.className = 'ap-hc-price';
      price.textContent = s ? ('da ' + fmtPrice(s.prezzo) + ' €') : '—';
      row.appendChild(price);
      return row;
    }

    function renderCard(comuneKey) {
      cardEl.textContent = '';
      cardEl.hidden = true;
      if (!comuneKey || typeof siciliaData === 'undefined' || !siciliaData || !siciliaData.stazioni) return;
      var b = cheapest(comuneKey, 'benzina');
      var g = cheapest(comuneKey, 'gasolio');
      if (!b && !g) {
        var none = document.createElement('div');
        none.className = 'ap-hc-meta';
        none.textContent = 'Nessuna stazione disponibile per questo comune.';
        cardEl.appendChild(none);
        cardEl.hidden = false;
        return;
      }
      var name = document.createElement('div');
      name.className = 'ap-hc-name';
      name.textContent = titleCase(comuneKey);
      cardEl.appendChild(name);
      /* Rispetta carburante preferito nell'ordine di visualizzazione. */
      var pref = get('rb-fuel-pref', 'entrambi');
      if (pref === 'gasolio') {
        cardEl.appendChild(fuelRow('Gasolio', g));
        cardEl.appendChild(fuelRow('Benzina', b));
      } else {
        cardEl.appendChild(fuelRow('Benzina', b));
        cardEl.appendChild(fuelRow('Gasolio', g));
      }
      if ((b && b.incerto) || (g && g.incerto)) {
        var w = document.createElement('div');
        w.className = 'ap-hc-warn';
        w.textContent = 'Attenzione: il prezzo più basso è segnalato come incerto. Verificalo in stazione.';
        cardEl.appendChild(w);
      }

      /* Risparmio di Rete */
      var maxB = maxPrice(comuneKey, 'benzina');
      var maxG = maxPrice(comuneKey, 'gasolio');
      var savingsText = [];
      if (b && maxB && maxB.prezzo > b.prezzo) {
        savingsText.push('Benzina: ' + (maxB.prezzo - b.prezzo).toFixed(3) + '€/L');
      }
      if (g && maxG && maxG.prezzo > g.prezzo) {
        savingsText.push('Gasolio: ' + (maxG.prezzo - g.prezzo).toFixed(3) + '€/L');
      }
      if (savingsText.length > 0) {
        var sav = document.createElement('div');
        sav.className = 'ap-hc-meta';
        sav.style.marginTop = '12px';
        sav.style.color = 'var(--accent, #22c55e)';
        sav.style.fontWeight = '600';
        sav.innerHTML = '&#128176; <strong>Risparmio massimo in città:</strong><br>' + savingsText.join(' &nbsp;|&nbsp; ');
        cardEl.appendChild(sav);
      }

      var lnk = document.createElement('a');
      lnk.className = 'ap-hc-link';
      lnk.href = '/#ricerca';
      lnk.textContent = 'Cerca tutte le stazioni del comune →';
      lnk.addEventListener('click', function () {
        try { sessionStorage.setItem('rb-search-prefill', titleCase(comuneKey)); } catch (e) {}
      });
      cardEl.appendChild(lnk);
      if (typeof siteData !== 'undefined' && siteData && siteData.orario) {
        var dt = document.createElement('div');
        dt.className = 'ap-hc-meta';
        dt.style.marginTop = '8px';
        dt.textContent = 'Prezzi del ' + dataPrezzi(siteData);
        cardEl.appendChild(dt);
      }
      cardEl.hidden = false;
    }

    function fillOptions() {
      if (selZone.dataset.filled) return;
      var list = comuniList();
      if (!list.length) { showLoadError(); return; }
      selZone.dataset.filled = '1';
      selZone.textContent = '';
      var ph = document.createElement('option');
      ph.value = ''; ph.textContent = 'Scegli un comune…';
      selZone.appendChild(ph);
      var savedRaw = get(HOME_KEY, '');
      var savedKey = savedRaw ? savedRaw.trim().toUpperCase() : '';
      var matched  = '';
      for (var i = 0; i < list.length; i++) {
        var o = document.createElement('option');
        o.value       = list[i].key;   /* chiave UPPERCASE — salvata in localStorage */
        o.textContent = list[i].label; /* Title Case — mostrata all'utente */
        if (list[i].key === savedKey) { o.selected = true; matched = list[i].key; }
        selZone.appendChild(o);
      }
      hideLoading();
      
      if (typeof renderFavorites === 'function') renderFavorites();

      if (matched) {
        if (matched !== savedRaw) set(HOME_KEY, matched); /* normalizza vecchio valore Title Case */
        renderCard(matched);
      }
    }

    selZone.addEventListener('change', function () {
      var v = selZone.value;
      set(HOME_KEY, v ? v : null);
      renderCard(v);
      if (v) flashSaved();
    });

    function whenData(cb, tries) {
      if (typeof siciliaData !== 'undefined' && siciliaData && siciliaData.stazioni) { cb(); return; }
      if (tries <= 0) { showLoadError(); return; }
      setTimeout(function () { whenData(cb, tries - 1); }, 250);
    }
    /* accessibilita.html ha use_search:false — search.js non gira — loadSicilia()
       non viene mai chiamata. La invochiamo qui. Il promise-lock in data-loader.js
       evita fetch doppi se l'utente naviga avanti/indietro. */
    if (typeof loadSicilia === 'function') {
      showLoading();
      loadSicilia().then(function () { whenData(fillOptions, 40); });
    } else {
      whenData(fillOptions, 40);
    }

    /* ---- Render Preferiti ---- */
    function renderFavorites() {
      var fg = document.getElementById('apFavGroup');
      var fl = document.getElementById('apFavList');
      if (!fg || !fl) return;
      if (typeof window.RadarFavorites === 'undefined') return;

      var favs = window.RadarFavorites.getAll();
      if (favs.length === 0) {
        fg.style.display = 'none';
        return;
      }
      fg.style.display = '';
      fl.textContent = '';
      
      var st = (typeof siciliaData !== 'undefined' && siciliaData && siciliaData.stazioni) ? siciliaData.stazioni : [];
      var stMap = {};
      for (var j=0; j<st.length; j++) {
        var sid = String(st[j].id || st[j].idimpianto || '');
        if (sid && !stMap[sid]) stMap[sid] = st[j];
      }

      for (var j=0; j<favs.length; j++) {
        var id = favs[j];
        var s = stMap[id];
        if (!s) continue;
        
        var row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.justifyContent = 'space-between';
        row.style.background = 'var(--surface, rgba(255,255,255,.05))';
        row.style.padding = '12px 16px';
        row.style.borderRadius = '12px';
        row.style.border = '1px solid var(--border, rgba(255,255,255,.1))';

        var info = document.createElement('div');
        var name = document.createElement('div');
        name.style.fontWeight = '600';
        name.textContent = s.bandiera + ' - ' + titleCase(s.comune);
        var addr = document.createElement('div');
        addr.style.fontSize = '12px';
        addr.style.color = 'var(--text2, #666)';
        addr.textContent = s.indirizzo || '';
        info.appendChild(name);
        info.appendChild(addr);

        var action = document.createElement('button');
        action.innerHTML = '&times;';
        action.style.background = 'transparent';
        action.style.border = 'none';
        action.style.fontSize = '24px';
        action.style.color = 'var(--red, #ef4444)';
        action.style.cursor = 'pointer';
        action.onclick = (function(fid) {
          return function() {
            window.RadarFavorites.remove(fid);
            renderFavorites();
            document.dispatchEvent(new CustomEvent('fav:changed', { detail: { id: fid, isFav: false } }));
          };
        })(id);

        row.appendChild(info);
        row.appendChild(action);
        fl.appendChild(row);
      }
      
      if (fl.children.length === 0) fg.style.display = 'none';
    }
    document.addEventListener('fav:changed', renderFavorites);
  }

  /* ---- Reset (chiavi a11y + variante tema) — NON tocca rb-theme/preferiti/ricerche ---- */
  var rst = document.getElementById('apReset');
  if (rst) {
    rst.addEventListener('click', function () {
      withNoTransition(function() {
        set('rb-fontscale', null); set('rb-motion', null); set('rb-contrast', null);
        set('rb-theme-variant', null); set('rb-dyslexia', null); set('rb-spacing', null); set('rb-colorblind', null);
        set('rb-essential', null); set('rb-no-glass', null); set('rb-highlight-links', null); set('rb-left-align', null);
        set('rb-accent', null); set('rb-layout-compact', null); set('rb-simple-bg', null); set('rb-sysfont', null); set('rb-no-radarino', null);
        root.style.fontSize = '';
        root.removeAttribute('data-rb-motion');
        root.removeAttribute('data-rb-contrast');
        root.removeAttribute('data-theme-variant');
        root.removeAttribute('data-rb-dyslexia');
        root.removeAttribute('data-rb-spacing');
        root.removeAttribute('data-rb-colorblind');
        root.removeAttribute('data-rb-essential');
        root.removeAttribute('data-rb-no-glass');
        root.removeAttribute('data-rb-highlight-links');
        root.removeAttribute('data-rb-left-align');
        root.removeAttribute('data-rb-accent');
        root.removeAttribute('data-rb-layout');
        root.removeAttribute('data-rb-simple-bg');
        root.removeAttribute('data-rb-sysfont');
        root.removeAttribute('data-rb-no-radarino');
        var f = document.getElementById('apFont');
        if (f) {
          var bs = f.querySelectorAll('button[data-val]');
          for (var i = 0; i < bs.length; i++)
            bs[i].setAttribute('aria-pressed', bs[i].dataset.val === '100' ? 'true' : 'false');
        }
        var vg = document.getElementById('apVariant');
        if (vg) {
          var vbs = vg.querySelectorAll('button[data-val]');
          for (var j = 0; j < vbs.length; j++)
            vbs[j].setAttribute('aria-pressed', vbs[j].dataset.val === 'default' ? 'true' : 'false');
        }
        if (mot) { motOn = false; setToggle(mot, false); }
        if (con) { conOn = false; setToggle(con, false); }
        if (dys) { dysOn = false; setToggle(dys, false); }
        if (spc) { spcOn = false; setToggle(spc, false); }
        if (cbl) { cblOn = false; setToggle(cbl, false); }
        if (ess) { essOn = false; setToggle(ess, false); }
        if (ngl) { nglOn = false; setToggle(ngl, false); }
        if (hll) { hllOn = false; setToggle(hll, false); }
        if (lfa) { lfaOn = false; setToggle(lfa, false); }
        if (cmp) { cmpOn = false; setToggle(cmp, false); }
        if (sbg) { sbgOn = false; setToggle(sbg, false); }
        if (sysf) { sysfOn = false; setToggle(sysf, false); }
        if (norad) { noradOn = false; setToggle(norad, false); }
        var ag = document.getElementById('apAccent');
        if (ag) {
          var abs = ag.querySelectorAll('button[data-val]');
          for (var k = 0; k < abs.length; k++)
            abs[k].setAttribute('aria-pressed', abs[k].dataset.val === 'default' ? 'true' : 'false');
        }
      });
    });
  }

  var hrst = document.getElementById('apHardReset');
  if (hrst) {
    hrst.addEventListener('click', function() {
      if (confirm("Sei sicuro di voler eliminare tutti i dati salvati su questo dispositivo? L'operazione è irreversibile.")) {
        try { localStorage.clear(); } catch(e) {}
        location.reload();
      }
    });
  }

  /* ---- Esportazione Preferenze ---- */
  var expBtn = document.getElementById('apExportPrefs');
  if (expBtn) {
    expBtn.addEventListener('click', function() {
      try {
        var prefs = {};
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf('rb-') === 0 && k !== 'rb-app-version' && k !== 'rb-app-build') {
            prefs[k] = localStorage.getItem(k);
          }
        }
        var payload = btoa(encodeURIComponent(JSON.stringify(prefs)));
        var link = window.location.origin + window.location.pathname + '?import_prefs=' + payload;
        
        navigator.clipboard.writeText(link).then(function() {
          flashSaved('Link copiato negli appunti!');
        }).catch(function() {
          alert('Errore: impossibile copiare il link. Seleziona manualmente questo URL:\n\n' + link);
        });
      } catch (e) {
        alert('Errore durante la generazione del link.');
      }
    });
  }

  /* ---- Ricerca Live ---- */
  var searchInput = document.getElementById('apSearchInput');
  var searchEmpty = document.getElementById('apSearchEmpty');
  var searchClear = document.getElementById('apSearchClear');
  
  if (searchInput) {
    function runSearch() {
      var q = searchInput.value.trim().toLowerCase();
      if (searchClear) searchClear.style.display = q.length > 0 ? 'flex' : 'none';
      
      var groups = document.querySelectorAll('.ap-group');
      var titles = document.querySelectorAll('.faq-group-title');
      var visibleCount = 0;
      
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        if (g.id === 'apSearchGroup') continue;
        var text = g.textContent.toLowerCase();
        var isFav = g.id === 'apFavGroup';
        var hasFavs = isFav && document.getElementById('apFavList') && document.getElementById('apFavList').children.length > 0;
        
        if (text.indexOf(q) !== -1) {
          if (!isFav || hasFavs) {
            g.style.display = '';
            visibleCount++;
          }
        } else {
          g.style.display = 'none';
        }
      }
      
      for (var j = 0; j < titles.length; j++) {
        titles[j].style.display = q ? 'none' : '';
      }
      
      if (searchEmpty) {
        searchEmpty.style.display = (visibleCount === 0 && q) ? '' : 'none';
      }
    }

    searchInput.addEventListener('input', runSearch);
    
    if (searchClear) {
      searchClear.addEventListener('click', function() {
        searchInput.value = '';
        searchInput.focus();
        runSearch();
      });
    }
  }
})();
