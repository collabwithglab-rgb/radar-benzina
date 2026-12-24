/* app.js — orchestrator + bootstrap. Deve essere l'ULTIMO defer script.
   Coordina il rendering post-fetch (renderAll), avvia i fetch e gestisce il resize. */

/* ── Hero proof strip ── */
function _setHeroPrice(el, value) {
  if (!el || value == null) return;
  el.textContent = prezzoTesto(value);
  var unit = document.createElement('small');
  unit.textContent = '€/L';
  el.appendChild(unit);
}

function renderHeroProof(d) {
  if (!d.medie) return;

  var bVal = document.getElementById('hpBenzinaVal');
  var gVal = document.getElementById('hpGasolioVal');
  var sVal = document.getElementById('hpStationsVal');

  _setHeroPrice(bVal, d.medie.benzina);
  _setHeroPrice(gVal, d.medie.gasolio);
  if (sVal) {
    var n = Math.max(d.medie.n_stazioni_benzina || 0, d.medie.n_stazioni_gasolio || 0);
    sVal.textContent = n > 999 ? (Math.floor(n / 100) * 100).toLocaleString('it-IT', { useGrouping: 'always' }) + '+' : String(n);
  }

  if (d.storico && d.storico.length >= 2) {
    var prev = d.storico[d.storico.length - 2];
    var curr = d.storico[d.storico.length - 1];
    var giorno = giornoConfronto(prev, curr);
    _setHeroDelta('hpBenzinaDelta', curr.benzina, prev.benzina, giorno);
    _setHeroDelta('hpGasolioDelta', curr.gasolio, prev.gasolio, giorno);
  }
}

function _setHeroDelta(elId, curr, prev, giorno) {
  var el = document.getElementById(elId);
  if (!el || curr == null || prev == null) return;
  var diff = curr - prev;
  var cents = Math.round(diff * 1000) / 10;
  var absCents = Math.abs(cents);
  if (absCents < 0.05) { el.textContent = giorno === 'ieri' ? 'Come ieri' : 'Come il ' + giorno; el.classList.remove('up', 'down'); return; }
  var arrow = diff > 0 ? '↑' : '↓';
  var sign = diff > 0 ? '+' : '';
  el.textContent = arrow + ' ' + sign + cents.toFixed(1).replace('.', ',') + (giorno === 'ieri' ? ' cent da ieri' : ' cent dal ' + giorno);
  el.classList.remove('up', 'down');
  el.classList.add(diff > 0 ? 'up' : 'down');
}

/* ── Hero card expand / collapse ── */
function bindHeroExpand() {
  var container = document.getElementById('heroProof');
  if (!container || container._hpBound) return;
  container._hpBound = true;

  container.addEventListener('click', function(e) {
    var stat = e.target.closest('[data-key]');
    if (!stat) return;
    var open = stat.getAttribute('aria-expanded') !== 'true';
    container.querySelectorAll('[data-key]').forEach(function(s) {
      var on = open && s === stat;
      s.setAttribute('aria-expanded', String(on));
      var panel = document.getElementById(s.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
    if (open) _renderHeroPanel(stat.dataset.key);
  });
}

function _renderHeroPanel(key) {
  if (key === 'benzina') _renderHeroMediaCard('benzina');
  else if (key === 'gasolio') _renderHeroMediaCard('gasolio');
  else if (key === 'stazioni') _renderHeroProvincie();
}

function _renderHeroMediaCard(type) {
  var bodyId = type === 'benzina' ? 'hpPanelBenzinaBody' : 'hpPanelGasolioBody';
  var body = document.getElementById(bodyId);
  if (!body || body.dataset.rendered) return;
  body.dataset.rendered = '1';
  if (!siteData || !siteData.medie) {
    body.textContent = 'Caricamento…';
    return;
  }
  var d = siteData;
  var isBenzina = type === 'benzina';
  var fuel = isBenzina ? d.medie.benzina : d.medie.gasolio;
  var naz = isBenzina ? d.medie.naz_benzina : d.medie.naz_gasolio;
  var trendPct = d.trend ? (isBenzina ? d.trend.benzina_pct : d.trend.gasolio_pct) : null;
  var badgeCls = 'badge-stable', badgeTxt = 'STABILE';
  if (trendPct != null && Math.abs(trendPct) >= 0.3) {
    badgeCls = trendPct > 0 ? 'badge-up' : 'badge-down';
    badgeTxt = (trendPct > 0 ? '↑ +' : '↓ ') + trendPct.toFixed(1) + '%';
  }

  var wrap = document.createElement('div');
  wrap.className = 'hp-media-card';

  var meta = document.createElement('div');
  meta.className = 'hp-media-meta';
  meta.textContent = 'Prezzo mediano self service in tutta la Sicilia';
  wrap.appendChild(meta);

  var row = document.createElement('div');
  row.className = 'hp-media-row';

  var badge = document.createElement('span');
  badge.className = 'price-card-badge ' + badgeCls;
  badge.textContent = badgeTxt;
  row.appendChild(badge);

  if (naz != null && fuel != null) {
    var diff = (fuel - naz) * 100;
    var sub = document.createElement('span');
    sub.className = 'hp-media-sub';
    sub.textContent = Math.abs(diff) < 0.05 ? 'Uguale alla mediana italiana' : (diff > 0 ? '+' : '') + diff.toFixed(1).replace('.', ',') + ' cent rispetto all\u2019Italia';
    row.appendChild(sub);
  }
  wrap.appendChild(row);

  var link = document.createElement('a');
  link.href = '/trend.html';
  link.className = 'hp-panel-link';
  link.textContent = 'Vedi andamento storico';
  wrap.appendChild(link);

  body.appendChild(wrap);
}

function _renderHeroProvincie() {
  var body = document.getElementById('hpPanelStazioniBody');
  if (!body || body.dataset.rendered) return;
  body.dataset.rendered = '1';
  body.textContent = 'Caricamento…';
  var PROV = {AG:'Agrigento',CL:'Caltanissetta',CT:'Catania',EN:'Enna',ME:'Messina',PA:'Palermo',RG:'Ragusa',SR:'Siracusa',TP:'Trapani'};
  loadSicilia().then(function() {
    if (!siciliaData) { body.textContent = 'Dati non disponibili'; return; }
    var stazioni = siciliaData.stazioni || [];
    var counts = {};
    var uniqueIds = {};
    var totalUnique = 0;
    stazioni.forEach(function(s) {
      if (s.id && !uniqueIds[s.id]) {
        uniqueIds[s.id] = true;
        totalUnique++;
        if (s.provincia) counts[s.provincia] = (counts[s.provincia] || 0) + 1;
      }
    });
    var sorted = Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a]; });
    var max = sorted.length ? counts[sorted[0]] : 1;
    var html = '<div class="hp-prov-grid">';
    sorted.forEach(function(code) {
      var n = counts[code];
      var pct = Math.round(n / max * 100);
      html += '<div class="hp-prov-row">' +
        '<span class="hp-prov-code">' + esc(code) + '</span>' +
        '<div class="hp-prov-name"><div class="hp-prov-bar-fill" style="width:' + pct + '%"></div><span class="hp-prov-name-text">' + esc(PROV[code] || code) + '</span></div>' +
        '<span class="hp-prov-count">' + n + '</span>' +
        '</div>';
    });
    html += '</div><div class="hp-prov-total">Totale: <strong>' + totalUnique + '</strong> stazioni monitorate</div>';
    body.innerHTML = html;
  });
}

/* ── Render orchestrator ── */
function renderAll() {
  if (!siteData) return;
  const d = siteData;

  if (d.mimit && d.mimit.stale) {
    const sb = document.getElementById('staleBanner');
    if (sb) sb.style.display = 'block';
  }

  const htd = document.getElementById('heroTrustDate');
  if (htd) htd.textContent = 'Prezzi di ' + dataPrezzi(d, true);

  // Hero run_hash — mostra "hash", espande al valore completo su click
  const hrh = document.getElementById('heroRunHash');
  if (hrh && d.run_hash) {
    hrh.textContent = 'hash';
    hrh.title = "Clicca per vedere e copiare il run_hash";
    hrh.setAttribute('role', 'button');
    hrh.removeAttribute('hidden');
    const hrhSep = document.getElementById('heroHashSep');
    if (hrhSep) hrhSep.removeAttribute('hidden');
    if (!hrh.dataset.bound) {
      hrh.dataset.bound = '1';
      hrh.addEventListener('click', function() {
        if (navigator.clipboard) navigator.clipboard.writeText(d.run_hash).catch(function() {});
        hrh.textContent = '#' + d.run_hash;
        hrh.classList.add('hash-expanded');
        setTimeout(function() { hrh.textContent = 'hash'; hrh.classList.remove('hash-expanded'); }, 3000);
      });
    }
  }

  renderHeroProof(d);
  bindHeroExpand();
  renderPriceCards(d);
  renderTop3(d);
  renderTrendDelta(d);
  renderTicker(d);
  renderClassifica(d);

  requestAnimationFrame(() => drawTrendChart(activeTrendMode));

  // Footer
  const fl = document.getElementById('footerLegal');
  if (fl && d.run_hash && !fl.querySelector('.footer-hash')) {
    fl.appendChild(document.createTextNode(' · '));
    const hashEl = document.createElement('span');
    hashEl.className = 'footer-hash';
    hashEl.title = 'run_hash — clicca per vedere e copiare';
    hashEl.textContent = 'hash';
    hashEl.setAttribute('role', 'button');
    hashEl.style.cursor = 'pointer';
    hashEl.addEventListener('click', function() {
      if (navigator.clipboard) navigator.clipboard.writeText(d.run_hash).catch(function() {});
      hashEl.textContent = d.run_hash;
      hashEl.classList.add('hash-expanded', 'hash-copied');
      setTimeout(function() {
        hashEl.textContent = 'hash';
        hashEl.classList.remove('hash-expanded', 'hash-copied');
      }, 2000);
    });
    fl.appendChild(hashEl);
  }
  const fv = document.getElementById('footerVersion');
  if (fv && d.versione) fv.textContent = 'Radar Benzina™ v' + d.versione;

  // Notifica ai componenti (es. mappa) che i dati sono pronti
  document.dispatchEvent(new CustomEvent('data:ready'));
  
  // Avvia animazione Odometer sui numeri appena renderizzati
  if (window.initOdometer) window.initOdometer();
}

/* ── Redraw on resize ── */
(function() {
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (siteData) {
        renderSparklines();
        drawTrendChart(activeTrendMode);
      }
    }, 200);
  }, { passive: true });
})();

/* ── CTA focus helpers ── */
(function() {
  var cercaBtn = document.getElementById('heroCercaBtn');
  if (cercaBtn) {
    cercaBtn.addEventListener('click', function() {
      setTimeout(function() {
        var inp = document.getElementById('searchInput');
        if (inp) inp.focus({ preventScroll: true });
      }, 500);
    });
  }
})();

/* ── Share (navigator.share con fallback clipboard) ───────────────────
   Il sito è 100% statico: il link è sempre quello canonico. Su mobile
   usiamo il picker nativo; su desktop copiamo l'URL + mostriamo toast. */
(function() {
  const btn = document.getElementById('shareBtn');
  if (!btn) return;
  const toast = document.getElementById('shareToast');

  const SHARE_URL = 'https://radar-benzina.vercel.app/';
  const SHARE_TITLE = 'Radar Benzina';
  const SHARE_TEXT = "⛽ Controlla i prezzi veri della benzina prima di fare il pieno! Questo sito mostra i distributori più economici in Sicilia, gratis e senza registrazione. 👇";

  let toastTimer = null;
  function flashToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => { toast.hidden = true; }, 260);
    }, 2200);
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  async function doShare() {
    const payload = { title: SHARE_TITLE, text: SHARE_TEXT, url: SHARE_URL };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const ok = await copyToClipboard(SHARE_TEXT + '\n\n' + SHARE_URL);
    flashToast(ok ? 'Messaggio copiato!' : 'Impossibile copiare');
  }

  btn.addEventListener('click', doShare);

  /* Deep-link ?share=1 (era nelle vecchie email): trigger automatico dopo il primo render.
     Scroll sul pulsante Condividi per contesto visivo; lo share parte al primo
     gesto utente se il browser lo richiede (alcuni mobili bloccano auto-share). */
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('share') === '1') {
      const card = document.getElementById('condividi');
      if (card) {
        setTimeout(() => {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          btn.classList.add('nl-share-pulse');
        }, 400);
      }
      // Rimuovi il parametro dalla URL senza ricaricare.
      if (history.replaceState) history.replaceState({}, '', window.location.pathname + window.location.hash);
      // Auto-trigger share: alcuni browser richiedono user-gesture, in quel caso
      // il pulsante evidenziato funge da CTA e lo scroll lo rende visibile.
      setTimeout(() => { doShare().catch(() => {}); }, 900);
    }
    
    if (params.get('focus') === '1') {
      if (history.replaceState) history.replaceState({}, '', window.location.pathname + window.location.hash);
      setTimeout(() => {
        if (window.RadarFocus && !RadarFocus.isOpen) RadarFocus.open('search');
      }, 500);
    }
    
    // Auto-search da Radarino (Entity Extraction Redirect)
    if (params.get('q')) {
      const qVal = params.get('q');
      if (history.replaceState) history.replaceState({}, '', window.location.pathname + window.location.hash);
      setTimeout(() => {
        if (window.RadarFocus && !RadarFocus.isOpen) {
          window.RadarFocus.open('search');
          setTimeout(() => {
            const inp = document.getElementById('searchInput');
            if (inp) {
              inp.value = qVal;
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              
              // Per far funzionare il GPS Simulato (es. centro di un comune) dobbiamo 
              // simulare la pressione del tasto Enter, ma SOLO dopo che i dati sono caricati!
              if (typeof loadSicilia === 'function') {
                loadSicilia().then(() => {
                  // Diamo 400ms per assicurarci che l'animazione CSS di apertura del RadarFocus
                  // sia completamente finita. Se diamo le coordinate a Leaflet mentre il div
                  // si sta ancora espandendo, il centro calcolato sarà sballato!
                  setTimeout(() => {
                    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                  }, 400);
                });
              }
            }
          }, 400);
        }
      }, 300);
    }
  } catch (e) {}
})();

/* ── Bootstrap ── */
loadSiteData();
if (typeof buildAcIndex === 'function') {
  if ('requestIdleCallback' in window) {
    requestIdleCallback(() => loadSicilia().then(() => requestIdleCallback(buildAcIndex)));
  } else {
    setTimeout(() => loadSicilia().then(() => setTimeout(buildAcIndex, 100)), 2000);
  }
}

/* ── WOW Effects (Spotlight & Parallax) ── */
(function() {
  const isReducedMotion = () => (
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
    document.documentElement.getAttribute('data-rb-motion') === 'reduce'
  );

  // Global Spotlight per tutto il sito
  const bgGlow = document.querySelector('.bg-glow');
  let spotlightTicking = false;
  if (bgGlow && !isReducedMotion()) {
    window.addEventListener('mousemove', function(e) {
      if (isReducedMotion()) return;
      if (!spotlightTicking) {
        window.requestAnimationFrame(() => {
          bgGlow.style.setProperty('--mouse-x', `${e.clientX}px`);
          bgGlow.style.setProperty('--mouse-y', `${e.clientY}px`);
          spotlightTicking = false;
        });
        spotlightTicking = true;
      }
    }, {passive: true});
  }

  // Magnetic Hover
  const magneticEls = document.querySelectorAll('.hero-actions .btn, .hpf-item');
  if (!isReducedMotion()) {
    magneticEls.forEach(btn => {
      btn.addEventListener('mousemove', (e) => {
        if (isReducedMotion()) return;
        btn.style.transition = 'none';
        const rect = btn.getBoundingClientRect();
        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;
        btn.style.transform = `translate(${x * 0.2}px, ${y * 0.2}px)`;
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)';
        btn.style.transform = 'translate(0px, 0px)';
        setTimeout(() => {
          btn.style.transition = '';
          btn.style.transform = '';
        }, 400);
      });
    });
  }

  // Number Ticking (Odometer) - Esposto per essere chiamato da renderAll
  window.initOdometer = function() {
    const tickNumbers = document.querySelectorAll('.price-card-value, .trend-compare-val');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const el = entry.target;
          observer.unobserve(el);
          if (el.dataset.ticked) return;
          el.dataset.ticked = 'true';

          // Rispetta reduced-motion: mostra il valore finale senza animazione
          if (isReducedMotion()) return;

          let textNode = null;
          for (let child of el.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && child.textContent.trim().match(/\d/)) {
              textNode = child;
              break;
            }
          }
          if (!textNode) return;

          const originalText = textNode.textContent;
          const numMatch = originalText.match(/[\d.,]+/);
          if (!numMatch) return;

          const numStr = numMatch[0];
          const decSep = numStr.includes(',') ? ',' : '.';
          const decPart = numStr.split(/[.,]/)[1];
          const decimals = decPart ? decPart.length : 0;
          const finalNum = parseFloat(numStr.replace(',', '.'));
          if (isNaN(finalNum) || finalNum === 0) return;

          const prefix = originalText.split(numStr)[0];
          const suffix = originalText.split(numStr)[1];

          let startTimestamp = null;
          const duration = 1200; // Veloce e premium

          const step = (timestamp) => {
            if (!startTimestamp) startTimestamp = timestamp;
            const progress = Math.min((timestamp - startTimestamp) / duration, 1);
            const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);

            const currentNum = finalNum * Math.max(0.1, ease); // Non parte da zero selettivo per dare senso di velocità
            const formattedNum = decimals > 0
              ? currentNum.toFixed(decimals).replace('.', decSep)
              : Math.floor(currentNum).toString();

            textNode.textContent = prefix + formattedNum + suffix;

            if (progress < 1) {
              window.requestAnimationFrame(step);
            } else {
              textNode.textContent = originalText;
            }
          };
          window.requestAnimationFrame(step);
        }
      });
    }, { threshold: 0.1 });

    tickNumbers.forEach(el => observer.observe(el));
  };

  const hero = document.querySelector('.hero');
  const heroContent = document.querySelector('.hero-content');
  if (!hero || !heroContent) return;

  // Evita tilt 3D aggressivo sulla nuova Hero editoriale (.rb-hero) e rispetta reduced-motion
  if (hero.classList.contains('rb-hero') || isReducedMotion()) return;

  // Skip parallax on small viewports — hero fills the screen on mobile,
  // parallax is not visible and wastes GPU/battery
  if (window.innerWidth < 768) return;

  // Parallax on scroll (Optimized with rAF)
  let ticking = false;
  window.addEventListener('scroll', function() {
    const scrollY = window.scrollY;
    if (scrollY > 600) {
      if (heroContent.style.transform) heroContent.style.transform = '';
      return;
    }

    if (!ticking) {
      window.requestAnimationFrame(function() {
        const clampedY = Math.min(scrollY, 600);
        const translateY = clampedY * 0.35;
        const scale = Math.max(0.85, 1 - clampedY / 1200);
        const rotateX = Math.min(45, clampedY * 0.06);

        heroContent.style.transform = `perspective(1200px) translateY(${translateY}px) scale(${scale}) rotateX(${rotateX}deg) translateZ(0)`;
        ticking = false;
      });
      ticking = true;
    }
  }, {passive: true});
})();

/* ── Radarino Return Floating Button ── */
(function() {
  if (window.location.pathname.includes('/supporto')) return;

  let activeLinkTime = null;
  try { activeLinkTime = localStorage.getItem('radarino_active_link'); } catch (_) {}
  if (!activeLinkTime) return;

  const parsedTime = parseInt(activeLinkTime, 10);
  if (isNaN(parsedTime)) {
    try { localStorage.removeItem('radarino_active_link'); } catch (_) {}
    return;
  }

  const timeDiff = Date.now() - parsedTime;
  if (timeDiff > 30 * 60 * 1000) {
    try { localStorage.removeItem('radarino_active_link'); } catch (_) {}
    return;
  }

  const btn = document.createElement('a');
  btn.href = '/supporto.html';
  btn.className = 'radarino-return-btn';
  btn.innerHTML = '<span class="emoji">🤖</span> Torna a Radarino';

  document.body.appendChild(btn);

  btn.addEventListener('click', function(e) {
    e.preventDefault();
    try {
      localStorage.setItem('radarino_welcome_back', Date.now().toString());
      localStorage.removeItem('radarino_active_link');
    } catch (_) {}
    window.location.href = '/supporto.html';
  });
})();
