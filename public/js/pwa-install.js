/* pwa-install.js — installazione come app, solo su richiesta dell'utente.
   Standalone: nessuna dipendenza, nessun banner automatico.
   - I pulsanti [data-pwa-install] aprono l'installazione nativa se il browser
     la offre (beforeinstallprompt), altrimenti la guida /#faq-pwa.
   - Registra il service worker (cache e navigazione istantanea). */
(function () {
  var deferredPrompt = null;

  /* App già installata: nasconde i pulsanti di installazione (regola in components.css) */
  function _markInstalled() {
    document.documentElement.classList.add('pwa-installed');
  }
  if ((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true) {
    _markInstalled();
  }

  /* L'evento viene trattenuto in silenzio: serve solo se l'utente clicca il pulsante */
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
  });
  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    _markInstalled();
  });

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || !e.target || typeof e.target.closest !== 'function') return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!e.target.closest('[data-pwa-install]')) return;
    if (deferredPrompt) {
      e.preventDefault();
      var ev = deferredPrompt;
      deferredPrompt = null; // ogni evento è utilizzabile una sola volta
      ev.prompt();
      return;
    }
    /* In home apre la guida nelle FAQ; dalle altre pagine segue il link /#faq-pwa */
    if (document.getElementById('faq-pwa') && typeof window.navigateToFaq === 'function') {
      e.preventDefault();
      window.navigateToFaq('faq-pwa');
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      window.__rbSwRegPromise = navigator.serviceWorker.register('/sw.js').catch(function (err) {
        console.warn('Service Worker fallito:', err);
        return null;
      });
    });
  }
})();
