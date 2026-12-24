/**
 * Premium Page Transitions & Prefetching
 * Migliora la UX in modalità PWA (e web) aggiungendo una barra di caricamento e un effetto fade out,
 * oltre a prefetch predittivo su hover/touchstart.
 */
(function() {
  // Elementi UI
  let progressBar = null;
  let isNavigating = false;
  let navResetTimer = null;
  const prefetchedUrls = new Set();

  function normPath(p) {
    return p === '/index.html' ? '/' : p;
  }

  function resetTransitionState() {
    isNavigating = false;
    if (navResetTimer) {
      clearTimeout(navResetTimer);
      navResetTimer = null;
    }
    removeProgressBar();
    if (document.body) document.body.classList.remove('rb-page-leaving');
  }

  function init() {
    // 2. Event Listeners per Links
    document.addEventListener('click', handleLinkClick);
    document.addEventListener('touchstart', handleLinkHover, { passive: true });
    document.addEventListener('mouseenter', handleLinkHover, true); // capture per event delegation

    // Ripristino sempre su pageshow (BFCache e navigazioni normali)
    window.addEventListener('pageshow', resetTransitionState);
  }

  function handleLinkHover(e) {
    if (!e.target || typeof e.target.closest !== 'function') return;
    const link = e.target.closest('a');
    if (!link) return;

    if (!isValidInternalLink(link)) return;
    try {
      const targetUrl = new URL(link.href);
      if (normPath(targetUrl.pathname) === normPath(window.location.pathname) && targetUrl.search === window.location.search) {
        return;
      }
      const url = targetUrl.href;
      if (!prefetchedUrls.has(url)) {
        prefetch(url);
      }
    } catch (_) {}
  }

  function prefetch(url) {
    prefetchedUrls.add(url);
    const linkTag = document.createElement('link');
    linkTag.rel = 'prefetch';
    linkTag.href = url;
    document.head.appendChild(linkTag);
  }

  function isValidInternalLink(link) {
    if (!link.href) return false;
    const hrefAttr = link.getAttribute('href') || '';
    if (hrefAttr.startsWith('#')) return false;
    if (link.hasAttribute('download') || link.target === '_blank') return false;
    try {
      const u = new URL(link.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (u.origin !== window.location.origin) return false;
      return true;
    } catch (_) {
      return false;
    }
  }

  function handleLinkClick(e) {
    // CRITICAL: Ignora se un altro script ha già prevenuto il click (es. Radarino /#faq-...)
    if (e.defaultPrevented) return;

    // Ignora se ci sono modifier (ctrl, cmd, shift, alt) per aprire in nuova scheda
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;

    if (!e.target || typeof e.target.closest !== 'function') return;
    const link = e.target.closest('a');
    if (!link) return;

    if (isValidInternalLink(link)) {
      const url = new URL(link.href);
      // Se è la stessa pagina o un'ancora, non animiamo
      if (normPath(url.pathname) === normPath(window.location.pathname) && url.search === window.location.search) {
        return;
      }

      e.preventDefault(); // Previene sbalzi immediati
      startNavigation(link.href);
    }
  }

  function startNavigation(url) {
    if (isNavigating) return;
    isNavigating = true;

    // 1. Mostra Progress Bar
    showProgressBar();

    // 2. Effetto "Page Leaving"
    document.body.classList.add('rb-page-leaving');

    // Safety timeout: non lasciare mai la pagina bloccata se la navigazione si interrompe
    if (navResetTimer) clearTimeout(navResetTimer);
    navResetTimer = setTimeout(resetTransitionState, 4000);

    // 3. Esegui la navigazione dopo un breve delay per far partire l'animazione
    setTimeout(() => {
      window.location.href = url;
      setTimeout(() => {
        completeProgressBar();
      }, 500);
    }, 50);
  }

  function showProgressBar() {
    if (progressBar) return;
    
    progressBar = document.createElement('div');
    progressBar.className = 'rb-progress-bar';
    document.body.appendChild(progressBar);
    
    // Forza reflow
    void progressBar.offsetWidth;
    
    // Inizia l'animazione di finto caricamento
    progressBar.style.width = '10%';
    setTimeout(() => {
      if(progressBar) progressBar.style.width = '80%';
    }, 100);
  }

  function completeProgressBar() {
    if (progressBar) {
      progressBar.style.width = '90%'; // Si blocca qui finché la pagina non è pronta
    }
  }

  function removeProgressBar() {
    if (progressBar) {
      progressBar.remove();
      progressBar = null;
    }
  }

  // Init se il DOM è pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
