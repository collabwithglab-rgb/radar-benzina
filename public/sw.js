const CACHE_NAME = 'rb-cache-1.0.1-4e549a12';

self.addEventListener('install', event => {
  // Il nuovo Service Worker resta in stato "waiting" finché l'utente non
  // conferma l'aggiornamento dall'app installata (messaggio SKIP_WAITING)
  // oppure non riapre tutte le schede chiuse.
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', event => {
  // Pulisce eventuali cache vecchie e prende subito il controllo dei client
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);

  // Escludi richieste non-GET, non-HTTP e cross-origin (font, mappe, Tally)
  if (req.method !== 'GET' || !url.protocol.startsWith('http')) return;
  if (url.origin !== self.location.origin) return;

  // 0. Controllo versione app -> Sempre rete (mai in cache SW)
  if (url.pathname === '/version.json') {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // 1. Dati Sensibili (JSON) -> Network First
  // Garantisce che i prezzi siano SEMPRE aggiornati. Fallback alla cache solo se offline.
  if (url.pathname.endsWith('.json')) {
    event.respondWith(
      fetch(req).then(res => {
        if (!res || res.status !== 200) throw new Error('HTTP ' + (res ? res.status : 0));
        const resClone = res.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, resClone));
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // 2. Navigazione HTML -> Network First con Timeout (400ms)
  // RISOLUZIONE BUG: Nelle PWA iOS le richieste di rete possono bloccarsi all'infinito ("ritardo infinito").
  // Se la rete risponde in meno di 400ms, diamo SEMPRE l'HTML fresco (0 regressioni di versione).
  // Se la rete si congela, entra in gioco il timeout e restituiamo l'HTML in cache per salvare la navigazione.
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname === '/') {
    event.respondWith(
      new Promise((resolve) => {
        let isResolved = false;

        // Timer di salvataggio per il freeze iOS
        const timeoutId = setTimeout(() => {
          if (isResolved) return;
          caches.match(req).then(cachedRes => {
            if (cachedRes && !isResolved) {
              isResolved = true;
              resolve(cachedRes);
            }
          });
        }, 400);

        fetch(req).then(networkRes => {
          clearTimeout(timeoutId);
          if (networkRes && networkRes.status === 200) {
            const resClone = networkRes.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, resClone));
          }
          if (isResolved) return; // La cache ha già risolto la navigazione; cache comunque aggiornata sopra
          isResolved = true;
          resolve(networkRes);
        }).catch(() => {
          clearTimeout(timeoutId);
          if (isResolved) return;
          caches.match(req).then(cachedRes => {
            isResolved = true;
            if (cachedRes) {
              resolve(cachedRes);
            } else {
              // Ritorna un errore standard se offline e senza cache
              resolve(new Response('Sei offline. Verifica la connessione.', {
                status: 503,
                statusText: 'Offline',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }
              }));
            }
          });
        });
      })
    );
    return;
  }

  // 3. Asset Statici (CSS, JS, Fonts, Immagini) -> Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then(cachedRes => {
      const fetchPromise = fetch(req).then(networkRes => {
        if (networkRes && networkRes.status === 200) {
          const resClone = networkRes.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, resClone));
        }
        return networkRes;
      }).catch(err => {
        if (!cachedRes) throw err;
      });
      return cachedRes || fetchPromise;
    })
  );
});
