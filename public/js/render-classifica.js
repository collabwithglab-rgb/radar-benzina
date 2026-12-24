/* render-classifica.js — Classifica completa: podio Sicilia, insight bar, zone.
   Dipende da: utils.js (prezzoTesto, esc), data-loader.js (siteData).
   Chiamato da renderAll() in app.js — no-op se #classificaZones assente.

   DATA INVARIANTS (vedi CLAUDE.md §3.4 e §4.5):
   Tutto deriva da data.json. Mai da sicilia_completa.json.
   I gap/confronti sono presentazionali, non ricalcolano top3 né medie.
*/
(function(){
  var STATE = { fuel: 'benzina', hideIncerti: false };
  var LS_KEY = 'rb-classifica-hide-incerti';
  var _reapplyZoneFilter = null;

  window.renderClassifica = function(d){
    var container = document.getElementById('classificaZones');
    if (!container) return;
    if (!d || !d.zone) return;

    try { STATE.hideIncerti = localStorage.getItem(LS_KEY) === '1'; } catch(e){}

    /* Carburante preferito (rb-fuel-pref) — SOLO default del tab visibile.
       Nessun ricalcolo: sceglie quale lista GIÀ pubblicata mostrare per prima
       (§4.5/§1: numeri invariati). Assente/non valido = 'benzina' (comportamento storico). */
    try {
      var _fp = localStorage.getItem('rb-fuel-pref');
      if (_fp === 'benzina' || _fp === 'gasolio') STATE.fuel = _fp;
    } catch(e){}
    document.querySelectorAll('.ccp-btn').forEach(function(b){
      var on = b.dataset.fuel === STATE.fuel;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    _setText('classificaDate', dataPrezzi(d) || '—');
    var nStations = Math.max(
      (d.medie && d.medie.n_stazioni_benzina) || 0,
      (d.medie && d.medie.n_stazioni_gasolio) || 0
    );
    _setText('classificaStationsCount', String(nStations));
    if (d.run_hash) {
      var hashContainer = document.getElementById('classificaHash');
      if (hashContainer) {
        hashContainer.textContent = '';
        var hashEl = document.createElement('span');
        hashEl.className = 'footer-hash';
        hashEl.title = 'run_hash — clicca per vedere e copiare';
        hashEl.textContent = 'hash';
        hashEl.setAttribute('role', 'button');
        hashEl.addEventListener('click', function(){
          if (navigator.clipboard) navigator.clipboard.writeText(d.run_hash).catch(function(){});
          hashEl.textContent = d.run_hash;
          hashEl.classList.add('hash-expanded', 'hash-copied');
          setTimeout(function(){
            hashEl.textContent = 'hash';
            hashEl.classList.remove('hash-expanded', 'hash-copied');
          }, 3000);
        });
        hashContainer.appendChild(hashEl);
      }
    }

    _renderPodium(d);
    _renderPodiumStats(d);
    _renderInsightBar(d);
    _renderZones(d, container);
    _wireFuelTabs(d, container);
    _wireToggle(d, container);
    _wireSearch(d, container);
  };

  /* ── Podio Sicilia (Top 3 isola) ── */
  function _renderPodium(d){
    var wrap = document.getElementById('siciliaPodium');
    if (!wrap) return;
    var top = STATE.hideIncerti
      ? (STATE.fuel === 'benzina' ? d.top3_benzina_affidabile : d.top3_gasolio_affidabile) || []
      : (STATE.fuel === 'benzina' ? d.top3_benzina : d.top3_gasolio) || [];
    var frag = document.createDocumentFragment();
    var medals = ['🥇', '🥈', '🥉'];
    var labels = ['1° posto', '2° posto', '3° posto'];
    if (!top.length){
      var p = document.createElement('p');
      p.className = 'cl-empty';
      p.textContent = 'Top 3 non disponibile oggi.';
      frag.appendChild(p);
    } else {
      top.slice(0,3).forEach(function(s, i){
        frag.appendChild(_buildPodiumCard(s, STATE.fuel, i+1, medals[i], labels[i]));
      });
    }
    wrap.replaceChildren(frag);

    if (typeof window.updateRadarinoBanner === 'function' && top.length > 0) {
      var first = top[0];
      var firstId = first.id || first.comune + first.prezzo;
      if (window._radarinoClassificaLastState !== firstId) {
        window._radarinoClassificaLastState = firstId;
        var bannerMsgs = [];
        var fName = STATE.fuel === 'benzina' ? 'La benzina' : 'Il gasolio';
        
        if (first.prezzo < 1.65) {
          bannerMsgs.push("Incredibile! A " + esc(first.comune || 'questa stazione') + " " + fName.toLowerCase() + " costa solo " + first.prezzo.toFixed(3) + "€! Corri a fare il pieno! 🏎️");
        }
        bannerMsgs.push("Oggi il re del risparmio per " + fName.toLowerCase() + " è " + esc(first.bandiera || 'un distributore indipendente') + " a " + esc(first.comune || 'questo indirizzo') + "! 👑");
        
        if (top.length >= 3) {
          var provCount = {};
          top.slice(0,3).forEach(function(s) {
            if (s.provincia) provCount[s.provincia] = (provCount[s.provincia] || 0) + 1;
          });
          var dominatingProv = Object.keys(provCount).find(function(p) { return provCount[p] >= 2; });
          if (dominatingProv) {
            bannerMsgs.push("La provincia di " + esc(dominatingProv) + " sta dominando il podio oggi! Bravi! 🏆");
          }
        }
        
        window.updateRadarinoBanner(bannerMsgs);
      }
    }
  }

  function _buildPodiumCard(s, fuel, rank, medal, label){
    var c = document.createElement('article');
    c.className = 'podium-card rank-' + rank;
    c.setAttribute('data-fuel', fuel);

    var medalEl = document.createElement('div');
    medalEl.className = 'podium-medal';
    medalEl.setAttribute('aria-hidden','true');
    medalEl.textContent = medal;
    c.appendChild(medalEl);

    var rankPill = document.createElement('span');
    rankPill.className = 'podium-rank-pill';
    rankPill.textContent = label;
    c.appendChild(rankPill);

    var pill = document.createElement('span');
    pill.className = 'podium-pill';
    var num = document.createElement('span');
    num.textContent = prezzoTesto(s.prezzo);
    pill.appendChild(num);
    var eur = document.createElement('span');
    eur.className = 'pp-eur';
    eur.textContent = '€/L';
    pill.appendChild(eur);
    c.appendChild(pill);

    var brand = document.createElement('div');
    brand.className = 'podium-brand';
    brand.textContent = s.bandiera || 'Senza marchio';
    c.appendChild(brand);

    var meta = document.createElement('div');
    meta.className = 'podium-meta';
    var badges = _buildBadges(s);
    if (badges) meta.appendChild(badges);
    if (s.comune){
      var com = document.createElement('span');
      com.className = 'podium-comune';
      com.textContent = '📍 ' + _toTitle(s.comune);
      meta.appendChild(com);
    }
    c.appendChild(meta);

    var addr = document.createElement('a');
    addr.className = 'podium-addr';
    addr.href = _mapsUrl(s);
    addr.target = '_blank';
    addr.rel = 'noopener';
    addr.textContent = s.indirizzo || '';
    c.appendChild(addr);

    if (typeof s.lat === 'number' && typeof s.lon === 'number'){
      var navWrap = document.createElement('div');
      navWrap.className = 'podium-nav-wrap';
      var navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'podium-nav-toggle';
      navBtn.textContent = 'Naviga ↓';
      navBtn.setAttribute('aria-expanded','false');
      navBtn.addEventListener('click', function(){
        var open = navWrap.classList.toggle('is-open');
        navBtn.textContent = open ? 'Naviga ↑' : 'Naviga ↓';
        navBtn.setAttribute('aria-expanded', String(open));
      });
      navWrap.appendChild(navBtn);
      navWrap.appendChild(_buildNavLinks(s.lat, s.lon, 'podium-nav'));
      c.appendChild(navWrap);
    }
    return c;
  }

  /* ── Riga statistiche sotto podio ── */
  function _renderPodiumStats(d){
    var wrap = document.getElementById('podiumStats');
    if (!wrap) return;
    var f = STATE.fuel;
    var med = d.medie || {};
    var risp = d.risparmio || {};
    var sicVal = f === 'benzina' ? med.benzina : med.gasolio;
    var itaVal = f === 'benzina' ? med.naz_benzina : med.naz_gasolio;
    var rispVal = f === 'benzina' ? risp.benzina : risp.gasolio;

    var frag = document.createDocumentFragment();
    if (sicVal != null) frag.appendChild(_statItem('Mediana Sicilia', prezzoTesto(sicVal) + ' €/L'));
    if (itaVal != null){ frag.appendChild(_sep()); frag.appendChild(_statItem('Italia', prezzoTesto(itaVal) + ' €/L')); }
    if (rispVal != null){ frag.appendChild(_sep()); frag.appendChild(_statItem('Risparmio fino a', '€ ' + Number(rispVal).toFixed(2) + ' su 50€')); }
    wrap.replaceChildren(frag);
  }
  function _statItem(label, value){
    var s = document.createElement('span');
    s.className = 'ps-item';
    var l = document.createElement('span');
    l.textContent = label;
    var v = document.createElement('span');
    v.className = 'ps-num';
    v.textContent = value;
    s.appendChild(l);
    s.appendChild(document.createTextNode(' '));
    s.appendChild(v);
    return s;
  }
  function _sep(){
    var s = document.createElement('span');
    s.className = 'ps-sep';
    s.setAttribute('aria-hidden','true');
    s.textContent = '·';
    return s;
  }

  /* ── Insight bar: 3 chip ── */
  function _renderInsightBar(d){
    var bar = document.getElementById('insightBar');
    if (!bar) return;
    var frag = document.createDocumentFragment();

    var tr = d.trend || {};
    var tb = tr.benzina_pct, tg = tr.gasolio_pct;
    var trendClass = '';
    if (tb != null && tg != null){
      var avg = (tb + tg) / 2;
      if (avg > 0.3) trendClass = 'is-up';
      else if (avg < -0.3) trendClass = 'is-down';
    }
    frag.appendChild(_chip(tr.icona || '📈', 'Trend 7gg', _fmtTrend(tb) + ' benz · ' + _fmtTrend(tg) + ' gas', trendClass));

    var f = STATE.fuel;
    var top3 = f === 'benzina' ? d.top3_benzina : d.top3_gasolio;
    var medVal = f === 'benzina' ? (d.medie||{}).benzina : (d.medie||{}).gasolio;
    if (top3 && top3[0] && medVal){
      var diff = medVal - top3[0].prezzo;
      if (diff > 0.005){
        frag.appendChild(_chip('🏆', 'Top vs media', '−' + diff.toFixed(3) + ' €/L', 'is-down'));
      }
    }

    var m = d.mimit || {};
    var mimitClass = '';
    if (m.stale) mimitClass = 'is-alert';
    else if (m.giorni_fa != null && m.giorni_fa >= 1) mimitClass = 'is-warn';
    var mimitTxt = m.data_ultimo ? m.data_ultimo : '—';
    var mimitLabel = m.stale ? 'Dati non aggiornati' : (m.giorni_fa >= 1 ? 'Aggiornati al' : 'MIMIT · oggi');
    frag.appendChild(_chip('🕐', mimitLabel, mimitTxt, mimitClass));

    bar.replaceChildren(frag);
  }
  function _chip(icon, label, value, cls){
    var c = document.createElement('span');
    c.className = 'insight-chip' + (cls ? ' ' + cls : '');
    var i = document.createElement('span');
    i.className = 'insight-chip-icon';
    i.setAttribute('aria-hidden','true');
    i.textContent = icon;
    c.appendChild(i);
    var l = document.createElement('span');
    l.textContent = label + ' ';
    c.appendChild(l);
    var v = document.createElement('strong');
    v.textContent = value;
    c.appendChild(v);
    return c;
  }
  function _fmtTrend(pct){
    if (pct == null) return 'n/d';
    if (pct > 0.3) return '↑' + Math.abs(pct).toFixed(1) + '%';
    if (pct < -0.3) return '↓' + Math.abs(pct).toFixed(1) + '%';
    return 'stabile';
  }

  /* ── Zone con mini-stat header ── */
  function _getStations(zone, fuel){
    var list = zone[fuel] || [];
    if (STATE.hideIncerti) list = list.filter(function(s){ return s.affidabile; });
    return list.slice(0, 3);
  }

  function _renderZones(d, container){
    var fragment = document.createDocumentFragment();
    var hasAny = false;
    (d.zone||[]).forEach(function(zone){
      fragment.appendChild(_buildZoneCard(zone, d.medie || {}));
      if ((zone.benzina||[]).length || (zone.gasolio||[]).length) hasAny = true;
    });
    if (!hasAny){
      var msg = document.createElement('p');
      msg.className = 'cl-empty';
      msg.textContent = 'Dati zone non disponibili oggi.';
      container.replaceChildren(msg);
      return;
    }
    container.replaceChildren(fragment);
  }

  function _buildZoneCard(zone, medie){
    var localFuel = STATE.fuel;

    var article = document.createElement('article');
    article.className = 'cl-zone-card reveal visible';
    article.id = 'zone-' + _slug(zone.nome);

    /* ── Header ── */
    var head = document.createElement('header');
    head.className = 'cl-zone-head';

    /* top row: badge + per-card fuel pill */
    var headTop = document.createElement('div');
    headTop.className = 'cl-zone-head-top';

    var h2 = document.createElement('h2');
    h2.className = 'cl-zone-name';
    var nb = document.createElement('span');
    nb.className = 'zona-badge';
    nb.textContent = '📍 ' + _toTitle(zone.nome);
    h2.appendChild(nb);
    headTop.appendChild(h2);

    var fuelPill = document.createElement('div');
    fuelPill.className = 'czs-fuel-pill';
    fuelPill.setAttribute('role','group');
    fuelPill.setAttribute('aria-label','Tipo carburante');
    var fuelBtns = {};
    ['benzina','gasolio'].forEach(function(f){
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'czs-fuel-btn' + (f === localFuel ? ' active' : '');
      btn.setAttribute('data-fuel', f);
      btn.textContent = f === 'benzina' ? 'Benz' : 'Gas';
      btn.setAttribute('aria-pressed', String(f === localFuel));
      fuelBtns[f] = btn;
      fuelPill.appendChild(btn);
    });
    headTop.appendChild(fuelPill);
    head.appendChild(headTop);

    /* stat row (rebuilt on fuel change) */
    var statWrap = document.createElement('div');
    head.appendChild(statWrap);

    article.appendChild(head);

    /* ── List ── */
    var ol = document.createElement('ol');
    ol.className = 'cl-zone-list';
    article.appendChild(ol);

    /* ── Render helpers ── */
    function renderStat(fuel){
      statWrap.textContent = '';
      var allSts = STATE.hideIncerti ? (zone[fuel] || []).filter(function(s){ return s.affidabile; }) : (zone[fuel] || []);
      if (!allSts.length) return;
      var prices = allSts.map(function(s){ return s.prezzo; }).filter(function(p){ return typeof p === 'number'; });
      if (!prices.length) return;
      var best = Math.min.apply(null, prices);
      var medFuel = fuel === 'benzina' ? medie.benzina : medie.gasolio;
      var stat = document.createElement('div');
      stat.className = 'cl-zone-stat';
      var bestEl = document.createElement('span');
      bestEl.appendChild(document.createTextNode('Da '));
      var bestNum = document.createElement('span');
      bestNum.className = 'czs-best';
      bestNum.textContent = prezzoTesto(best) + ' €';
      bestEl.appendChild(bestNum);
      stat.appendChild(bestEl);
      if (medFuel){
        var gap = best - medFuel;
        var gapEl = document.createElement('span');
        gapEl.className = 'czs-gap ' + (gap < 0 ? 'below' : 'above');
        gapEl.textContent = (gap < 0 ? '−' : '+') + Math.abs(gap).toFixed(3) + ' € vs Sicilia';
        stat.appendChild(gapEl);
      }
      statWrap.appendChild(stat);
    }

    function renderList(fuel){
      ol.textContent = '';
      var sts = _getStations(zone, fuel);
      if (!sts.length){ article.classList.add('is-empty'); return; }
      article.classList.remove('is-empty');
      var ranks = ['🥇','🥈','🥉'];
      sts.forEach(function(s, i){
        ol.appendChild(_buildRow(s, fuel, ranks[i] || String(i+1)));
      });
    }

    /* ── Init ── */
    renderStat(localFuel);
    renderList(localFuel);

    /* ── Per-card fuel pill wiring ── */
    ['benzina','gasolio'].forEach(function(f){
      fuelBtns[f].addEventListener('click', function(){
        if (localFuel === f) return;
        localFuel = f;
        Object.keys(fuelBtns).forEach(function(k){
          fuelBtns[k].classList.toggle('active', k === f);
          fuelBtns[k].setAttribute('aria-pressed', k === f ? 'true' : 'false');
        });
        renderStat(f);
        renderList(f);
      });
    });

    return article;
  }

  function _buildRow(s, fuel, rank){
    var li = document.createElement('li');
    li.className = 'cl-row';

    var rankEl = document.createElement('span');
    rankEl.className = 'cl-rank';
    rankEl.setAttribute('aria-hidden','true');
    rankEl.textContent = rank;
    li.appendChild(rankEl);

    var pill = document.createElement('span');
    pill.className = 'pill ' + (fuel === 'benzina' ? 'pill-b' : 'pill-d');
    pill.textContent = prezzoTesto(s.prezzo) + ' €';
    li.appendChild(pill);

    var info = document.createElement('div');
    info.className = 'cl-info';

    var brand = document.createElement('span');
    brand.className = 'cl-brand';
    brand.textContent = s.bandiera || '';
    info.appendChild(brand);

    var badges = _buildBadges(s);
    if (badges) info.appendChild(badges);

    var addr = document.createElement('a');
    addr.className = 'cl-addr';
    addr.href = _mapsUrl(s);
    addr.target = '_blank';
    addr.rel = 'noopener';
    addr.textContent = s.indirizzo || '';
    info.appendChild(addr);

    if (typeof s.lat === 'number' && typeof s.lon === 'number'){
      info.appendChild(_buildNavLinks(s.lat, s.lon));
    }

    li.appendChild(info);
    return li;
  }

  /* ── Badges (riusato per podio + zone) ── */
  function _buildBadges(s){
    var box = document.createElement('div');
    box.className = 'cl-badges';
    var any = false;

    if (s.incerto){
      var b = document.createElement('span');
      b.className = 'b-incerto';
      b.title = 'Prezzo sospetto per la provincia.';
      b.textContent = 'INCERTO';
      box.appendChild(b);
      any = true;
    } else if (s.affidabile){
      var b2 = document.createElement('span');
      b2.className = 'b-affidabile';
      b2.title = 'Dati stabili nel tempo.';
      b2.textContent = 'AFFIDABILE';
      box.appendChild(b2);
      any = true;
    }
    if (s.osm_ok === false){
      var b3 = document.createElement('span');
      b3.className = 'b-nv';
      b3.title = 'Non trovato su OpenStreetMap entro 200m.';
      b3.textContent = 'NON VERIFICATO';
      box.appendChild(b3);
      any = true;
    }
    if (s.giorni_fa != null && s.giorni_fa >= 2){
      var cls = s.giorni_fa >= 10 ? 'b-f10' : s.giorni_fa >= 7 ? 'b-f7' : s.giorni_fa >= 5 ? 'b-f5' : 'b-f2';
      var txt = s.giorni_fa >= 10 ? '10+gg fa' : s.giorni_fa + 'gg fa';
      var b4 = document.createElement('span');
      b4.className = cls;
      b4.textContent = txt;
      box.appendChild(b4);
      any = true;
    }
    return any ? box : null;
  }

  function _buildNavLinks(lat, lon, klass){
    var wrap = document.createElement('div');
    wrap.className = klass || 'top3-nav';
    var links = [
      ['nav-gm', 'Google', 'https://www.google.com/maps/search/?api=1&query=' + lat + ',' + lon],
      ['nav-am', 'Apple',  'https://maps.apple.com/?q=' + lat + ',' + lon],
      ['nav-wz', 'Waze',   'https://waze.com/ul?ll=' + lat + ',' + lon + '&navigate=yes']
    ];
    links.forEach(function(item){
      var a = document.createElement('a');
      a.className = 'nav-link ' + item[0];
      a.textContent = item[1];
      a.href = item[2];
      a.target = '_blank';
      a.rel = 'noopener';
      wrap.appendChild(a);
    });
    return wrap;
  }

  /* ── Wiring eventi ── */
  function _wireFuelTabs(d, container){
    if (container.dataset.fuelWired) return;
    container.dataset.fuelWired = '1';
    document.querySelectorAll('.ccp-btn').forEach(function(btn){
      btn.addEventListener('click', function(){
        document.querySelectorAll('.ccp-btn').forEach(function(b){
          b.classList.remove('active');
          b.setAttribute('aria-selected','false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected','true');
        STATE.fuel = btn.dataset.fuel;
        var cur = (typeof siteData !== 'undefined' && siteData) ? siteData : d;
        _renderPodium(cur);
        _renderPodiumStats(cur);
        _renderInsightBar(cur);
        _renderZones(cur, container);
        if (_reapplyZoneFilter) _reapplyZoneFilter(container);
      });
    });
  }
  function _wireToggle(d, container){
    var inp = document.getElementById('clHideIncerti');
    if (!inp) return;
    inp.checked = STATE.hideIncerti;
    if (inp.dataset.bound) return;
    inp.dataset.bound = '1';
    inp.addEventListener('change', function(){
      STATE.hideIncerti = inp.checked;
      try { localStorage.setItem(LS_KEY, inp.checked ? '1' : '0'); } catch(e){}
      var cur = (typeof siteData !== 'undefined' && siteData) ? siteData : d;
      _renderPodium(cur);
      _renderPodiumStats(cur);
      _renderZones(cur, container);
      if (_reapplyZoneFilter) _reapplyZoneFilter(container);
    });
  }

  /* ── Zone search (tutti i comuni siciliani) ── */
  function _wireSearch(d, container){
    var input    = document.getElementById('clSearchInput');
    var clearBtn = document.getElementById('clSearchClear');
    var sugg     = document.getElementById('clSearchSuggestions');
    var resultEl = document.getElementById('clSearchResult');
    if (!input || !sugg || !container) return;
    if (input.dataset.bound) return;
    input.dataset.bound = '1';

    function _norm(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').trim(); }

    /* comuni base (dalle 14 zone) — sempre disponibili subito */
    var zoneSlugSet = {};
    var allComuni = (d.zone||[]).map(function(z){
      var sl = _slug(z.nome);
      zoneSlugSet[sl] = true;
      return { nome: z.nome, slug: sl, isZone: true };
    });

    /* estende allComuni con tutti i comuni da siciliaData */
    function _mergeSiciliaComuni(){
      if (!siciliaData || !siciliaData.stazioni) return;
      var seen = {};
      Object.keys(zoneSlugSet).forEach(function(k){ seen[k] = true; });
      siciliaData.stazioni.forEach(function(s){
        if (!s.comune) return;
        var sl = _slug(s.comune);
        if (!seen[sl]){ seen[sl] = true; allComuni.push({ nome: s.comune, slug: sl, isZone: false }); }
      });
    }
    _mergeSiciliaComuni();
    if (!siciliaData && typeof loadSicilia === 'function'){
      loadSicilia().then(_mergeSiciliaComuni).catch(function(){});
    }

    var activeIdx = -1;
    var lastSelected = null;

    /* ── filtro zone card ── */
    function filterZoneCards(q, cont){
      var nq = _norm(q||'');
      (cont||container).querySelectorAll('.cl-zone-card').forEach(function(c){
        if (!nq){ c.classList.remove('cl-hidden'); return; }
        var matched = allComuni.some(function(zz){ return zz.isZone && c.id === 'zone-' + zz.slug && _norm(zz.nome).indexOf(nq) !== -1; });
        c.classList.toggle('cl-hidden', !matched);
      });
    }

    /* ── nasconde tutte le zone card (per risultato dinamico) ── */
    function hideAllZoneCards(cont){
      (cont||container).querySelectorAll('.cl-zone-card').forEach(function(c){ c.classList.add('cl-hidden'); });
    }

    /* ── card dinamica per comuni non in zona (mobile) ── */
    function buildDynamicCard(z){
      if (!siciliaData || !siciliaData.stazioni || !resultEl) return;
      var nNome = _norm(z.nome);
      var staz = siciliaData.stazioni.filter(function(s){ return _norm(s.comune||'') === nNome; });
      var benzina = staz.filter(function(s){ return s.carburante === 'benzina'; }).sort(function(a,b){ return a.prezzo - b.prezzo; });
      var gasolio = staz.filter(function(s){ return s.carburante === 'gasolio'; }).sort(function(a,b){ return a.prezzo - b.prezzo; });
      if (!benzina.length && !gasolio.length){ resultEl.hidden = true; return; }
      var fakeZone = { nome: z.nome, benzina: benzina, gasolio: gasolio };
      var card = _buildZoneCard(fakeZone, d.medie || {});
      card.classList.add('cl-srch-result-card');
      resultEl.textContent = '';
      resultEl.appendChild(card);
      resultEl.hidden = false;
    }

    /* ── centroidi zone (lazy, da lat/lon stazioni) ── */
    var _zc = null;
    function _getZC(){
      if (_zc) return _zc;
      _zc = {};
      (d.zone||[]).forEach(function(z){
        var lats=[], lons=[];
        ['benzina','gasolio'].forEach(function(f){
          (z[f]||[]).forEach(function(s){
            if(typeof s.lat==='number'&&typeof s.lon==='number'){lats.push(s.lat);lons.push(s.lon);}
          });
        });
        if(lats.length) _zc[_slug(z.nome)]={
          lat:lats.reduce(function(a,b){return a+b},0)/lats.length,
          lon:lons.reduce(function(a,b){return a+b},0)/lons.length
        };
      });
      return _zc;
    }

    function _nearestZones(excludeSlug, centroid, count){
      if(!centroid) return [];
      var zc=_getZC();
      var scored=(d.zone||[]).filter(function(z){ return _slug(z.nome)!==excludeSlug; }).map(function(z){
        var c=zc[_slug(z.nome)];
        if(!c) return {zone:z,dist:Infinity};
        var dlat=centroid.lat-c.lat, dlon=centroid.lon-c.lon;
        return {zone:z, dist:dlat*dlat+dlon*dlon};
      });
      scored.sort(function(a,b){return a.dist-b.dist;});
      return scored.slice(0,count).map(function(x){return x.zone;});
    }

    /* ── risultato desktop: card cercata + vicine ── */
    function buildDesktopResult(z, nearestCount){
      if(!resultEl) return;
      var zc=_getZC(), sl=z.slug, centroid=null, mainCard=null;
      if(z.isZone){
        centroid=zc[sl]||null;
        var zd=(d.zone||[]).find(function(zz){return _slug(zz.nome)===sl;});
        if(zd) mainCard=_buildZoneCard(zd,d.medie||{});
      } else {
        var nn=_norm(z.nome);
        var staz=(siciliaData&&siciliaData.stazioni)||[];
        var lats2=[],lons2=[];
        staz.forEach(function(s){
          if(_norm(s.comune||'')===nn&&typeof s.lat==='number'&&typeof s.lon==='number'){lats2.push(s.lat);lons2.push(s.lon);}
        });
        if(lats2.length) centroid={lat:lats2.reduce(function(a,b){return a+b},0)/lats2.length,lon:lons2.reduce(function(a,b){return a+b},0)/lons2.length};
        var benz=staz.filter(function(s){return _norm(s.comune||'')===nn&&s.carburante==='benzina';}).sort(function(a,b){return a.prezzo-b.prezzo;});
        var gas=staz.filter(function(s){return _norm(s.comune||'')===nn&&s.carburante==='gasolio';}).sort(function(a,b){return a.prezzo-b.prezzo;});
        if(!benz.length&&!gas.length){resultEl.hidden=true;return;}
        mainCard=_buildZoneCard({nome:z.nome,benzina:benz,gasolio:gas},d.medie||{});
        if(mainCard) mainCard.classList.add('cl-srch-result-card');
      }
      if(!mainCard){resultEl.hidden=true;return;}
      var nearest=_nearestZones(sl,centroid,nearestCount);
      var wrap=document.createElement('div');
      wrap.className='cl-desktop-result';
      wrap.appendChild(mainCard);
      nearest.forEach(function(nz){
        var nc=_buildZoneCard(nz,d.medie||{});
        nc.classList.add('cl-nearby-card');
        var lbl=document.createElement('div');
        lbl.className='cl-nearby-lbl';
        lbl.textContent='Nelle vicinanze';
        nc.insertBefore(lbl,nc.firstChild);
        wrap.appendChild(nc);
      });
      resultEl.textContent='';
      resultEl.appendChild(wrap);
      resultEl.hidden=false;
    }

    _reapplyZoneFilter = function(cont){
      if (!lastSelected){ 
        var q = (input && input.value) ? input.value.trim() : '';
        if (q) filterZoneCards(q, cont);
        else _applyDefault(cont);
        return; 
      }
      var w = window.innerWidth;
      if (w >= 768){
        hideAllZoneCards(cont);
        buildDesktopResult(lastSelected, w >= 1100 ? 2 : 1);
      } else if (lastSelected.isZone){
        if (resultEl) resultEl.hidden = true;
        filterZoneCards(input.value.trim(), cont);
      } else {
        hideAllZoneCards(cont);
        buildDynamicCard(lastSelected);
      }
    };

    /* ── suggerimenti ── */
    function buildSuggestions(q){
      sugg.textContent = '';
      activeIdx = -1;
      var nq = _norm(q);
      if (!nq){ sugg.hidden = true; return; }
      var matches = allComuni.filter(function(z){ return _norm(z.nome).indexOf(nq) !== -1; });
      if (!matches.length){
        var empty = document.createElement('li');
        empty.className = 'cl-srch-empty';
        empty.textContent = 'Nessun comune trovato';
        sugg.appendChild(empty);
        sugg.hidden = false;
        return;
      }
      matches.slice(0,8).forEach(function(z){
        var li = document.createElement('li');
        li.className = 'cl-srch-item';
        li.setAttribute('role','option');
        li.setAttribute('data-slug', z.slug);
        var ico = document.createElement('span');
        ico.setAttribute('aria-hidden','true');
        ico.textContent = '📍';
        li.appendChild(ico);
        li.appendChild(document.createTextNode(' ' + _toTitle(z.nome)));
        li.addEventListener('mousedown', function(e){ e.preventDefault(); selectComune(z); });
        sugg.appendChild(li);
      });
      sugg.hidden = false;
    }

    function selectComune(z){
      lastSelected = z;
      input.value = _toTitle(z.nome);
      if (clearBtn) clearBtn.hidden = false;
      sugg.hidden = true;
      var w = window.innerWidth;
      if (w >= 768){
        hideAllZoneCards(container);
        buildDesktopResult(z, w >= 1100 ? 2 : 1);
      } else if (z.isZone){
        if (resultEl) resultEl.hidden = true;
        filterZoneCards(input.value, container);
      } else {
        hideAllZoneCards(container);
        buildDynamicCard(z);
      }
    }

    function resetSearch(){
      lastSelected = null;
      input.value = '';
      if (clearBtn) clearBtn.hidden = true;
      sugg.hidden = true;
      if (resultEl) resultEl.hidden = true;
      _setActivePill(null);
      _applyDefault(container);
    }

    input.addEventListener('input', function(){
      var q = input.value.trim();
      if (clearBtn) clearBtn.hidden = !q;
      _setActivePill(null);
      buildSuggestions(q);
      if (!q){ lastSelected = null; if (resultEl) resultEl.hidden = true; _applyDefault(container); return; }
      filterZoneCards(q, container);
    });

    input.addEventListener('keydown', function(e){
      var items = sugg.querySelectorAll('.cl-srch-item');
      if (e.key === 'ArrowDown'){
        e.preventDefault();
        activeIdx = Math.min(activeIdx + 1, items.length - 1);
        items.forEach(function(it, i){ it.classList.toggle('cl-srch-item--focus', i === activeIdx); });
      } else if (e.key === 'ArrowUp'){
        e.preventDefault();
        activeIdx = Math.max(activeIdx - 1, -1);
        items.forEach(function(it, i){ it.classList.toggle('cl-srch-item--focus', i === activeIdx); });
      } else if ((e.key === 'Enter' || e.key === 'Tab') && activeIdx >= 0 && items[activeIdx]){
        var sl = items[activeIdx].getAttribute('data-slug');
        var z = allComuni.find(function(zz){ return zz.slug === sl; });
        if (z){ e.preventDefault(); selectComune(z); }
      } else if (e.key === 'Escape'){
        sugg.hidden = true; activeIdx = -1;
      }
    });

    input.addEventListener('blur', function(){
      setTimeout(function(){ sugg.hidden = true; activeIdx = -1; }, 180);
    });
    input.addEventListener('focus', function(){
      if (input.value.trim()) buildSuggestions(input.value.trim());
    });

    /* ── default filter + quick pills ── */
    var _defaultIds = (function(){
      var ids = ['zone-catania'];
      var GRANDI = ['zone-paterno','zone-adrano','zone-misterbianco','zone-mascalucia','zone-gravina-di-catania','zone-biancavilla','zone-belpasso'];
      var pool = GRANDI.slice();
      ids.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      ids.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      return ids;
    }());
    function _applyDefault(cont){
      var w = window.innerWidth;
      var limit = w >= 1100 ? 3 : (w >= 768 ? 2 : 1);
      var toShow = _defaultIds.slice(0, limit);
      (cont||container).querySelectorAll('.cl-zone-card').forEach(function(c){
        c.classList.toggle('cl-hidden', toShow.indexOf(c.id) === -1);
      });
    }
    function _setActivePill(sl){
      document.querySelectorAll('.cl-quick-pill').forEach(function(b){
        b.classList.toggle('active', b.dataset.slug === sl);
      });
    }
    function _wireQuickPills(){
      document.querySelectorAll('.cl-quick-pill').forEach(function(btn){
        btn.addEventListener('click', function(){
          var sl = btn.dataset.slug;
          _setActivePill(sl);
          function doSelect(){
            var z = allComuni.find(function(zz){ return zz.slug === sl; });
            if (z) selectComune(z);
          }
          if (!siciliaData && typeof loadSicilia === 'function'){
            loadSicilia().then(function(){ _mergeSiciliaComuni(); doSelect(); }).catch(function(){});
          } else {
            doSelect();
          }
        });
      });
    }
    if (clearBtn) clearBtn.addEventListener('click', resetSearch);
    _wireQuickPills();
    _applyDefault(container);

    var _resizeTimer;
    window.addEventListener('resize', function(){
      clearTimeout(_resizeTimer);
      _resizeTimer = setTimeout(function(){
        if (container.closest('body')) {
          _reapplyZoneFilter(container);
        }
      }, 150);
    });
  }

  /* ── Helpers ── */
  function _setText(id, txt){ var el = document.getElementById(id); if (el) el.textContent = txt; }
  function _slug(s){ return String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''); }
  function _toTitle(s){ return String(s||'').toLowerCase().replace(/\b\w/g,function(c){ return c.toUpperCase(); }); }
  function _mapsUrl(s){
    if (typeof s.lat === 'number' && typeof s.lon === 'number')
      return 'https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon;
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.indirizzo || '');
  }
})();
