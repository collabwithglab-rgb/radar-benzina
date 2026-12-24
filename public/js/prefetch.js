/* prefetch.js — Link prefetching for instant page transitions.
   100% safe: non tocca il DOM visibile, non fa preventDefault. */
(function() {
  var prefetched = new Set();
  var hoverTimer;

  function isDataSaver() {
    try {
      var c = navigator.connection;
      return c && (c.saveData || /2g/.test(c.effectiveType));
    } catch(e) {
      return false;
    }
  }

  function prefetch(url) {
    try {
      if (prefetched.has(url)) return;
      prefetched.add(url);
      var link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = url;
      // .as = 'document' per far capire al browser che stiamo scaricando una navigazione
      link.as = 'document';
      document.head.appendChild(link);
    } catch(e) {}
  }

  function isPrefetchable(target) {
    try {
      if (!target || !target.href) return false;
      // Solo link dello stesso dominio
      if (target.origin !== location.origin) return false;
      // Escludi ancore nella pagina corrente
      if (target.pathname === location.pathname && target.hash) return false;
      // Escludi link esterni, download, protocolli strani (mailto, tel)
      if (target.target === '_blank' || target.hasAttribute('download') || !target.protocol.startsWith('http')) return false;
      // Escludi file non html se c'è un'estensione diversa (immagini, pdf, etc)
      if (target.pathname.match(/\.(?!html)[a-z]+$/i)) return false;
      return true;
    } catch(e) {
      return false;
    }
  }

  function onTouchStart(e) {
    var a = e.target.closest('a');
    if (isPrefetchable(a)) prefetch(a.href);
  }

  function onMouseOver(e) {
    var a = e.target.closest('a');
    if (isPrefetchable(a)) {
      a.addEventListener('mouseout', onMouseOut, { once: true });
      hoverTimer = setTimeout(function() {
        prefetch(a.href);
      }, 65);
    }
  }

  function onMouseOut(e) {
    clearTimeout(hoverTimer);
  }

  function init() {
    if (isDataSaver()) return;
    try {
      document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
      document.addEventListener('mouseover', onMouseOver, { capture: true, passive: true });
    } catch(e) {}
  }

  // Inizializza non appena il thread principale è libero
  if ('requestIdleCallback' in window) {
    requestIdleCallback(init);
  } else {
    setTimeout(init, 300);
  }
})();
