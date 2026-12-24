/* data-loader.js — fetch dei JSON dal backend.
   Cache-buster a bucket 5min per bilanciare freshness e caching CDN.
   Dipende da: state.js (siteData, siciliaData), ui-feedback.js (showDataError),
               app.js (renderAll) — renderAll è risolto a call-time. */

async function loadSiteData() {
  const delays = [0, 800, 2400];
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await new Promise(r => setTimeout(r, delays[i]));
    try {
      const res = await fetch('/data.json?t=' + Math.floor(Date.now() / 300000));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      siteData = await res.json();
      renderAll();
      return;
    } catch (e) {
      if (i === delays.length - 1) {
        console.warn('data.json failed after retries:', e);
        showDataError();
      }
    }
  }
}

/* FIX 2 — loadSicilia protetta da chiamate concorrenti con promise lock.
   In origine siciliaData era null per tutta la durata del primo fetch,
   quindi chiamate multiple (idle callback, chips, autocomplete) lanciavano
   N fetch parallele sullo stesso file. _siciliaPromise funge da lock. */
let _siciliaPromise = null;
async function loadSicilia() {
  if (siciliaData) return;
  if (_siciliaPromise) return _siciliaPromise;
  _siciliaPromise = (async () => {
    try {
      const res = await fetch('/sicilia_completa.json?t=' + Math.floor(Date.now() / 300000));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      siciliaData = await res.json();
    } catch (e) {
      console.warn('sicilia_completa.json failed:', e);
      _siciliaPromise = null; // reset per permettere un retry in caso di errore di rete
    }
  })();
  return _siciliaPromise;
}
