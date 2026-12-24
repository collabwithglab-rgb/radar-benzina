/* focus.js — controller della ricerca in modalità focus (fullscreen).
   API pubblica: window.RadarFocus = { open, close, isOpen }. */
(function () {
  const focusEl   = document.getElementById('searchFocus');
  const closeBtn  = document.getElementById('sfCloseBtn');
  if (!focusEl || !closeBtn) return;

  let isOpen = false;
  let justClosed = false;
  let savedScrollY = 0;
  let triggerEl = null; // per restore focus DOM a chiusura
  let _viaPop = false;

  window.addEventListener('popstate', () => {
    if (isOpen) {
      _viaPop = true;
      close();
      _viaPop = false;
    }
  });

  const homeMap     = document.getElementById('stationMap');
  const homeResults = document.getElementById('searchResults');
  const sfMapSlot    = document.getElementById('sfMap');
  const sfSheetBody  = document.getElementById('sfSheetBody');

  let mapPlaceholder = null;
  let resultsPlaceholder = null;
  let _headerObs = null;
  let mapInvalidateTimer = null;

  function _updateSizeVars() {
    const hdr = focusEl.querySelector('.sf-header');
    if (hdr) focusEl.style.setProperty('--sf-header-h', hdr.offsetHeight + 'px');
    const rad = document.getElementById('sfRadiusSlot');
    if (rad && !rad.hidden) focusEl.style.setProperty('--sf-radius-h', rad.offsetHeight + 'px');
    else focusEl.style.setProperty('--sf-radius-h', '0px');
  }

  const homeSearchBox = document.querySelector('#ricerca .search-box');
  const sfSearchShell = document.getElementById('sfSearchShell');
  let searchBoxPlaceholder = null;

  const homeGpsRadius = document.getElementById('gpsRadius');
  const sfRadiusSlot  = document.getElementById('sfRadiusSlot');
  let gpsRadiusPlaceholder = null;

  function adoptIntoFocus() {
    if (homeSearchBox && sfSearchShell && homeSearchBox.parentNode !== sfSearchShell) {
      if (!searchBoxPlaceholder) searchBoxPlaceholder = document.createComment('sf-searchbox-ph');
      homeSearchBox.parentNode.insertBefore(searchBoxPlaceholder, homeSearchBox);
      sfSearchShell.appendChild(homeSearchBox);
    }
    if (homeGpsRadius && sfRadiusSlot && homeGpsRadius.parentNode !== sfRadiusSlot) {
      if (!gpsRadiusPlaceholder) gpsRadiusPlaceholder = document.createComment('sf-gpsradius-ph');
      homeGpsRadius.parentNode.insertBefore(gpsRadiusPlaceholder, homeGpsRadius);
      sfRadiusSlot.appendChild(homeGpsRadius);
    }
    if (sfRadiusSlot) sfRadiusSlot.hidden = (homeGpsRadius && homeGpsRadius.hidden);
    if (homeMap && sfMapSlot && homeMap.parentNode !== sfMapSlot) {
      if (!mapPlaceholder) mapPlaceholder = document.createComment('sf-map-ph');
      homeMap.parentNode.insertBefore(mapPlaceholder, homeMap);
      sfMapSlot.appendChild(homeMap);
    }
    if (homeResults && sfSheetBody && homeResults.parentNode !== sfSheetBody) {
      if (!resultsPlaceholder) resultsPlaceholder = document.createComment('sf-results-ph');
      homeResults.parentNode.insertBefore(resultsPlaceholder, homeResults);
      sfSheetBody.appendChild(homeResults);
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (window.RadarMap && RadarMap.invalidate) RadarMap.invalidate();
      });
    });
    
    // Attende transizione sheet per invalidare di nuovo
    const sheetEl = document.querySelector('.sheet');
    let invalidated = false;
    const doInvalidate = () => {
      if (invalidated) return;
      invalidated = true;
      if (sheetEl) sheetEl.removeEventListener('transitionend', transListener);
      if (!isOpen) return;
      if (window.RadarMap && RadarMap.invalidate) RadarMap.invalidate();
    };
    const transListener = (e) => {
      if (e.propertyName === 'height' || e.propertyName === 'transform') {
         clearTimeout(mapInvalidateTimer);
         doInvalidate();
      }
    };
    if (sheetEl) sheetEl.addEventListener('transitionend', transListener);
    mapInvalidateTimer = setTimeout(doInvalidate, 350);

  }

  function restoreFromFocus() {
    if (homeResults && resultsPlaceholder && resultsPlaceholder.parentNode) {
      resultsPlaceholder.parentNode.insertBefore(homeResults, resultsPlaceholder);
    }
    if (homeMap && mapPlaceholder && mapPlaceholder.parentNode) {
      mapPlaceholder.parentNode.insertBefore(homeMap, mapPlaceholder);
    }
    if (homeGpsRadius && gpsRadiusPlaceholder && gpsRadiusPlaceholder.parentNode) {
      gpsRadiusPlaceholder.parentNode.insertBefore(homeGpsRadius, gpsRadiusPlaceholder);
    }
    if (homeSearchBox && searchBoxPlaceholder && searchBoxPlaceholder.parentNode) {
      searchBoxPlaceholder.parentNode.insertBefore(homeSearchBox, searchBoxPlaceholder);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => { if (window.RadarMap && RadarMap.invalidate) RadarMap.invalidate(); }));
  }

  function lockBody() {
    savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    document.documentElement.classList.add('sf-lock');
    document.body.classList.add('sf-lock');
    document.body.style.top = `-${savedScrollY}px`;
  }

  function unlockBody() {
    const y = savedScrollY;
    document.documentElement.classList.remove('sf-lock');
    document.body.classList.remove('sf-lock');
    document.body.style.top = '';
    window.scrollTo({ top: y, behavior: 'auto' });
  }

  function _captureSel(el) {
    if (!el || el.tagName !== 'INPUT') return null;
    try { return { s: el.selectionStart, e: el.selectionEnd }; } catch (e) { return null; }
  }
  function _restoreSel(el, sel) {
    if (!el || !sel || el.tagName !== 'INPUT') return;
    try { el.setSelectionRange(sel.s, sel.e); } catch (e) {}
  }

  function open(source) {
    if (isOpen || justClosed) return;
    // Focus mode ora disponibile anche su desktop (layout sidebar stile Google Maps).
    // Su touch si apre su qualsiasi interazione con l'input; su desktop solo su
    // azioni esplicite (GPS, ricerca effettiva) per non essere intrusivi.
    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    if (!isTouch && (source === 'input')) return;
    isOpen = true;
    try { history.pushState({ rf: 1 }, ''); } catch(e){}
    triggerEl = document.activeElement;
    const savedSel = _captureSel(triggerEl);
    lockBody();
    focusEl.hidden = false;
    focusEl.inert = false;
    document.querySelectorAll('header.navbar, #main-content, footer.footer').forEach(el => el.inert = true);
    adoptIntoFocus();
    if (triggerEl && typeof triggerEl.focus === 'function' && document.contains(triggerEl)) {
      if (isTouch) {
        try { triggerEl.blur(); } catch (e) {}
      } else {
        try { triggerEl.focus({ preventScroll: true }); } catch (e) {}
        _restoreSel(triggerEl, savedSel);
      }
    }
    requestAnimationFrame(() => {
      focusEl.classList.add('is-open');
      requestAnimationFrame(() => {
        _updateSizeVars();
        if (!focusEl.contains(document.activeElement)) {
          if (isTouch) {
            closeBtn.focus({ preventScroll: true });
          } else {
            const f = getFocusable();
            (f[0] || closeBtn).focus({ preventScroll: true });
          }
        }
        if (!_headerObs && window.ResizeObserver) {
          const hdr = focusEl.querySelector('.sf-header');
          if (hdr) {
            _headerObs = new ResizeObserver(_updateSizeVars);
            _headerObs.observe(hdr);
          }
        }
      });
    });
    document.dispatchEvent(new CustomEvent('focus:opened', { detail: { source } }));
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    justClosed = true;
    if (!_viaPop) { try { if (history.state && history.state.rf === 1) history.back(); } catch(e){} }
    if (mapInvalidateTimer) { clearTimeout(mapInvalidateTimer); mapInvalidateTimer = null; }
    setTimeout(() => { justClosed = false; }, 100);
    if (_headerObs) { _headerObs.disconnect(); _headerObs = null; }
    focusEl.style.removeProperty('--kb-offset');
    focusEl.classList.remove('is-open');
    const savedSel = _captureSel(document.activeElement);
    restoreFromFocus();
    document.querySelectorAll('header.navbar, #main-content, footer.footer').forEach(el => el.inert = false);
    focusEl.hidden = true;
    focusEl.inert = true;
    unlockBody();
    if (triggerEl && typeof triggerEl.focus === 'function') {
      try { triggerEl.focus({ preventScroll: true }); } catch (e) {}
      _restoreSel(triggerEl, savedSel);
    }
    document.dispatchEvent(new CustomEvent('focus:closed'));
  }

  let _vpResizeFrame = null;
  function onViewportResize() {
    if (!isOpen || !window.visualViewport) return;
    if (_vpResizeFrame) cancelAnimationFrame(_vpResizeFrame);
    _vpResizeFrame = requestAnimationFrame(() => {
      _vpResizeFrame = null;
      if (!isOpen) return;
      const vv = window.visualViewport;
      const offset = Math.max(0, window.innerHeight - vv.height);
      focusEl.style.setProperty('--kb-offset', offset + 'px');
      
      const sheetEl = document.getElementById('sfSheet');
      if (sheetEl) {
        const isTouch = window.matchMedia('(pointer: coarse)').matches;
        const isTyping = isTouch && document.activeElement && document.activeElement.tagName === 'INPUT';
        
        if (offset > 50 || isTyping) {
          sheetEl.style.display = 'none';
        } else {
          sheetEl.style.display = '';
        }
      }
    });
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onViewportResize);
    window.visualViewport.addEventListener('scroll', onViewportResize);
  }
  const searchInputEl = document.getElementById('searchInput');
  if (searchInputEl) {
    searchInputEl.addEventListener('focus', () => {
      // Piccolo ritardo per permettere al focus di avvenire
      setTimeout(onViewportResize, 10);
    });
    searchInputEl.addEventListener('blur', () => {
      setTimeout(onViewportResize, 50);
    });
  }
  
  const desktopFocusBtn = document.getElementById('desktopFocusBtn');
  if (desktopFocusBtn) {
    desktopFocusBtn.addEventListener('click', () => open('button'));
  }

  closeBtn.addEventListener('click', close);

  const sidebarToggle = document.getElementById('sfSidebarToggle');
  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', function () {
      const collapsed = focusEl.classList.toggle('sidebar-collapsed');
      sidebarToggle.setAttribute('aria-label', collapsed ? 'Mostra pannello' : 'Nascondi pannello');
      sidebarToggle.title = collapsed ? 'Mostra pannello' : 'Nascondi pannello';
      sidebarToggle.textContent = collapsed ? '›' : '‹';
      setTimeout(function () { if (window.RadarMap && RadarMap.invalidate) RadarMap.invalidate(); }, 320);
    });
    document.addEventListener('focus:closed', function () {
      focusEl.classList.remove('sidebar-collapsed');
      sidebarToggle.setAttribute('aria-label', 'Nascondi pannello');
      sidebarToggle.title = 'Nascondi pannello';
      sidebarToggle.textContent = '‹';
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) { e.preventDefault(); close(); }
  });

  function getFocusable() {
    return Array.from(focusEl.querySelectorAll(
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )).filter(el => !el.hidden && !el.disabled && (el.offsetWidth > 0 || el.offsetHeight > 0));
  }

  document.addEventListener('keydown', (e) => {
    if (!isOpen || e.key !== 'Tab') return;
    const focusables = getFocusable();
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last  = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  });

  window.RadarFocus = { open, close, get isOpen() { return isOpen; } };

  const sfThemeBtn = document.getElementById('sfThemeToggle');
  if (sfThemeBtn) {
    sfThemeBtn.addEventListener('click', () => {
      const main = document.getElementById('themeToggle');
      if (main) main.click();
    });
  }

  if (homeGpsRadius) {
    const obs = new MutationObserver(() => {
      if (sfRadiusSlot) sfRadiusSlot.hidden = homeGpsRadius.hidden;
      if (isOpen) _updateSizeVars();
    });
    obs.observe(homeGpsRadius, { attributes: true, attributeFilter: ['hidden'] });
  }

})();

