/* sheet.js — bottom sheet con 2 snap points (mid, full).
   API: window.RadarSheet = { setState, getState }.
   Stati: 'mid' (default) | 'full' | 'closed'. */
(function () {
  const sheet   = document.getElementById('sfSheet');
  const grabber = document.getElementById('sfGrabber');
  const body    = document.getElementById('sfSheetBody');
  if (!sheet || !grabber || !body) return;

  function viewportH() {
    if (window.visualViewport && window.visualViewport.height) {
      return window.visualViewport.height;
    }
    return window.innerHeight;
  }

  function getReserve() {
    const hdr = document.querySelector('.sf-header');
    const radiusSlot = document.getElementById('sfRadiusSlot');
    let h = hdr ? hdr.offsetHeight : 72;
    if (radiusSlot && !radiusSlot.hidden) h += radiusSlot.offsetHeight + 8;
    return h + 8;
  }

  function heightFor(state) {
    const vh = viewportH();
    if (state === 'full')      return vh - getReserve();
    if (state === 'mid')       return Math.round(vh * 0.38);
    if (state === 'collapsed') return 44;
    return 0;
  }

  function applyState(state) {
    sheet.dataset.state = state;
    sheet.style.height = heightFor(state) + 'px';
    sheet.style.transform = 'translate3d(0,0,0)';
  }

  function setState(state) {
    if (!['mid', 'full', 'closed', 'collapsed'].includes(state)) return;
    applyState(state);
    document.dispatchEvent(new CustomEvent('sheet:state', { detail: { state } }));
  }

  function getState() { return sheet.dataset.state || 'mid'; }

  let resizeTimer = null;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => applyState(getState()), 80);
  }
  window.addEventListener('resize', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  document.addEventListener('focus:opened', (e) => {
    const src = e && e.detail && e.detail.source;
    // Apertura "esplorativa" (solo focus input, nessun risultato): mappa pulita.
    // Apertura con intento (ricerca/gps/autocomplete/pin mappa): risultati subito visibili.
    setState(src === 'input' || src == null ? 'collapsed' : 'mid');
  });
  document.addEventListener('focus:closed', () => {
    sheet.style.height = '';
    sheet.style.transform = '';
  });

  const collapseBtn = document.getElementById('sfSheetCollapse');
  const expandBtn   = document.getElementById('sfSheetExpand');
  if (collapseBtn) collapseBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    setState(getState() === 'full' ? 'mid' : 'collapsed');
  });
  if (expandBtn) expandBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    setState(getState() === 'collapsed' ? 'mid' : 'full');
  });

  let dragging = false;
  let startY = 0;
  let startHeight = 0;
  let startTime = 0;
  let pendingH = 0;
  let rafId = null;

  function onPointerDown(e) {
    if (e.target.closest('.sf-sheet-arrow')) return;
    dragging = true;
    startY = e.clientY;
    startHeight = sheet.getBoundingClientRect().height;
    startTime = performance.now();
    sheet.style.willChange = 'height';
    sheet.style.transition = 'none';
    try { grabber.setPointerCapture(e.pointerId); } catch (err) {}
  }

  function onPointerMove(e) {
    if (!dragging) return;
    const dy = startY - e.clientY;
    const minH = 44;
    const maxH = viewportH() - getReserve();
    pendingH = Math.max(minH, Math.min(maxH, startHeight + dy));
    if (rafId == null) rafId = requestAnimationFrame(() => { rafId = null; sheet.style.height = pendingH + 'px'; });
  }

  function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    sheet.style.willChange = '';
    sheet.style.transition = '';
    try { grabber.releasePointerCapture(e.pointerId); } catch (err) {}
    const movedY = Math.abs(startY - e.clientY);
    // Tap (mov < 8px): cicla collapsed → mid → full → collapsed
    if (movedY < 8) {
      const cur = getState();
      if (cur === 'collapsed') setState('mid');
      else if (cur === 'mid')  setState('full');
      else                     setState('collapsed');
      return;
    }
    const dy = startY - e.clientY; // positive = swipe up
    const elapsed = Math.max(performance.now() - startTime, 1);
    const velocity = dy / elapsed; // px/ms
    // Flick veloce (>0.5 px/ms): snap nella direzione del gesto
    if (Math.abs(velocity) > 0.5) {
      if (velocity > 0) { setState('full'); return; }
      const cur = getState();
      setState(cur === 'full' ? 'mid' : 'collapsed');
      return;
    }
    const finalH = sheet.getBoundingClientRect().height;
    const vh = viewportH();
    // Swipe down lento → collapsed (mostra la mappa, focus mode resta aperta)
    if (finalH <= 80) { setState('collapsed'); return; }
    if (finalH > vh * 0.65) { setState('full'); return; }
    setState('mid');
  }

  grabber.addEventListener('pointerdown', onPointerDown);
  grabber.addEventListener('pointermove', onPointerMove);
  grabber.addEventListener('pointerup', onPointerUp);
  grabber.addEventListener('pointercancel', onPointerUp);

  document.addEventListener('map:pin-click', (e) => {
    sheet.style.transition = 'none';
    setState('mid');
    requestAnimationFrame(() => { sheet.style.transition = ''; });

    const ids = (e.detail && e.detail.stationIds) || (e.detail && e.detail.stationId ? [e.detail.stationId] : []);
    if (!ids.length) return;
    document.querySelectorAll('.sr-item.sr-selected').forEach(el => el.classList.remove('sr-selected'));
    let firstCard = null;
    ids.forEach(id => {
      const safeId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
        ? CSS.escape(String(id))
        : String(id).replace(/["\\]/g, '\\$&');
      const card = document.querySelector('[data-station-id="' + safeId + '"]');
      if (!card) return;
      if (!firstCard) firstCard = card;
      card.classList.add('sr-selected', 'sr-highlight');
      setTimeout(() => card.classList.remove('sr-highlight'), 1300);
    });
    if (firstCard) {
      const _fc = firstCard;
      requestAnimationFrame(() => _fc.scrollIntoView({ behavior: 'instant', block: 'center' }));
    }
  });

  window.RadarSheet = { setState, getState };
})();
