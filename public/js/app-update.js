/* app-update.js — Aggiornamenti in-app per la PWA installata + pannello Area Personale.
   - L'avviso automatico compare SOLO quando l'app è aperta in modalità installata (standalone).
   - Non cancella mai localStorage (preferiti, ricerche recenti e impostazioni restano intatti).
   - Usa il <dialog> nativo con showModal() e fallback pointerdown/pointerup per Safari. */
(function () {
  var LS_VER = 'rb-app-version';
  var LS_BUILD = 'rb-app-build';
  var SS_DISMISS = 'rb-upd-dismissed';
  var CHECK_THROTTLE_MS = 30 * 60 * 1000;

  var htmlEl = document.documentElement;
  var htmlVer = htmlEl.getAttribute('data-app-version') || '';
  var htmlBuild = htmlEl.getAttribute('data-app-build') || '';

  var dialogEl = null;
  var currentMode = '';
  var currentRemote = null;
  var lastCheckTs = 0;
  var reloadTriggered = false;
  var updateFoundBound = false;

  function safeGetLS(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeSetLS(key, val) {
    try { window.localStorage.setItem(key, val); } catch (_) {}
  }

  function safeGetSS(key) {
    try { return window.sessionStorage.getItem(key); } catch (_) { return null; }
  }

  function safeSetSS(key, val) {
    try { window.sessionStorage.setItem(key, val); } catch (_) {}
  }

  function safeRemoveSS(key) {
    try { window.sessionStorage.removeItem(key); } catch (_) {}
  }

  function hasOtherRbKeys() {
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('rb-') === 0 && k !== LS_VER && k !== LS_BUILD) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function isStandalonePWA() {
    try {
      if (window.navigator.standalone === true) return true;
      if (!window.matchMedia) return false;
      var modes = [
        '(display-mode: standalone)',
        '(display-mode: fullscreen)',
        '(display-mode: minimal-ui)',
        '(display-mode: window-controls-overlay)'
      ];
      for (var i = 0; i < modes.length; i++) {
        if (window.matchMedia(modes[i]).matches) return true;
      }
    } catch (_) {}
    return false;
  }

  function compareVersions(a, b) {
    var pa = String(a || '0').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var pb = String(b || '0').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var len = Math.max(pa.length, pb.length);
    for (var i = 0; i < len; i++) {
      var va = pa[i] || 0;
      var vb = pb[i] || 0;
      if (va > vb) return 1;
      if (va < vb) return -1;
    }
    return 0;
  }

  function renderInlineCode(parent, rawText) {
    var text = String(rawText || '');
    var parts = text.split(/(<code>[\s\S]*?<\/code>)/gi);
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var m = part.match(/^<code>([\s\S]*?)<\/code>$/i);
      if (m) {
        var codeEl = document.createElement('code');
        codeEl.textContent = m[1];
        parent.appendChild(codeEl);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    }
  }

  function getRegistration() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    if (window.__rbSwRegPromise) {
      return window.__rbSwRegPromise.then(function (reg) {
        if (reg) return reg;
        return navigator.serviceWorker.getRegistration();
      }).catch(function () { return null; });
    }
    return navigator.serviceWorker.getRegistration().catch(function () { return null; });
  }

  function fetchVersion() {
    if (typeof window.fetch !== 'function') {
      return Promise.reject(new Error('no-fetch'));
    }
    return window.fetch('/version.json', { cache: 'no-store' }).then(function (res) {
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      return res.json();
    }).then(function (data) {
      if (!data || !data.version) throw new Error('invalid-version');
      return data;
    });
  }

  function clearAppCaches(keepCachePrefixOrName) {
    if (!('caches' in window)) return Promise.resolve();
    return window.caches.keys().then(function (keys) {
      var toDelete = keys.filter(function (k) {
        if (k.indexOf('rb-cache-') !== 0) return false;
        if (keepCachePrefixOrName && k === keepCachePrefixOrName) return false;
        return true;
      });
      return Promise.all(toDelete.map(function (k) { return window.caches.delete(k); }));
    }).catch(function () {});
  }

  function reloadOnce() {
    if (reloadTriggered) return;
    reloadTriggered = true;
    window.location.reload();
  }

  function dismissKey(remote) {
    if (!remote) return '';
    return String(remote.version || '') + ':' + String(remote.build || '');
  }

  function ensureDialog() {
    if (dialogEl) return dialogEl;

    var dlg = document.createElement('dialog');
    dlg.id = 'rbUpdateDialog';
    dlg.className = 'rb-upd-dialog';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('aria-labelledby', 'rbUpdTitle');

    var card = document.createElement('div');
    card.className = 'rb-upd-card';

    var head = document.createElement('div');
    head.className = 'rb-upd-head';

    var badge = document.createElement('span');
    badge.className = 'rb-upd-badge';
    badge.id = 'rbUpdBadge';
    var dot = document.createElement('span');
    dot.className = 'rb-upd-dot';
    dot.setAttribute('aria-hidden', 'true');
    var badgeText = document.createElement('span');
    badgeText.id = 'rbUpdBadgeText';
    badge.appendChild(dot);
    badge.appendChild(badgeText);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'rb-upd-close';
    closeBtn.id = 'rbUpdClose';
    closeBtn.setAttribute('aria-label', 'Chiudi finestra');
    closeBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    closeBtn.addEventListener('click', function () {
      dlg.close('close');
    });

    head.appendChild(badge);
    head.appendChild(closeBtn);

    var body = document.createElement('div');
    body.className = 'rb-upd-body';

    var title = document.createElement('h1');
    title.className = 'rb-upd-title';
    title.id = 'rbUpdTitle';

    var dateEl = document.createElement('p');
    dateEl.className = 'rb-upd-date';
    dateEl.id = 'rbUpdDate';

    var radBox = document.createElement('div');
    radBox.className = 'rb-upd-radarino';
    radBox.id = 'rbUpdRadarino';
    var radAv = document.createElement('div');
    radAv.className = 'rb-upd-avatar';
    radAv.setAttribute('aria-hidden', 'true');
    radAv.textContent = '🤖';
    var radText = document.createElement('p');
    radText.className = 'rb-upd-radarino-text';
    radText.id = 'rbUpdRadarinoText';
    radBox.appendChild(radAv);
    radBox.appendChild(radText);

    var excerpt = document.createElement('p');
    excerpt.className = 'rb-upd-excerpt';
    excerpt.id = 'rbUpdExcerpt';

    var listLabel = document.createElement('p');
    listLabel.className = 'rb-upd-section-label';
    listLabel.id = 'rbUpdListLabel';
    listLabel.textContent = 'Cosa cambia';

    var list = document.createElement('ul');
    list.className = 'rb-upd-list';
    list.id = 'rbUpdList';

    var note = document.createElement('p');
    note.className = 'rb-upd-note';
    note.id = 'rbUpdNote';

    var blogLink = document.createElement('a');
    blogLink.className = 'rb-upd-blog-link';
    blogLink.id = 'rbUpdBlogLink';
    blogLink.href = '/blog.html';
    blogLink.textContent = 'Leggi la nota completa sul Blog →';

    var errBox = document.createElement('p');
    errBox.className = 'rb-upd-error';
    errBox.id = 'rbUpdError';
    errBox.hidden = true;
    errBox.setAttribute('role', 'alert');

    body.appendChild(title);
    body.appendChild(dateEl);
    body.appendChild(radBox);
    body.appendChild(excerpt);
    body.appendChild(listLabel);
    body.appendChild(list);
    body.appendChild(note);
    body.appendChild(blogLink);
    body.appendChild(errBox);

    var actions = document.createElement('div');
    actions.className = 'rb-upd-actions';

    var laterBtn = document.createElement('button');
    laterBtn.type = 'button';
    laterBtn.className = 'btn btn-secondary';
    laterBtn.id = 'rbUpdLater';
    laterBtn.textContent = 'Più tardi';
    laterBtn.addEventListener('click', function () {
      dlg.close('later');
    });

    var primaryBtn = document.createElement('button');
    primaryBtn.type = 'button';
    primaryBtn.className = 'btn btn-primary';
    primaryBtn.id = 'rbUpdPrimary';
    primaryBtn.setAttribute('autofocus', '');
    primaryBtn.addEventListener('click', function () {
      if (currentMode === 'pending') {
        applyUpdate(currentRemote);
      } else {
        dlg.close('ack');
      }
    });

    actions.appendChild(laterBtn);
    actions.appendChild(primaryBtn);

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(actions);
    dlg.appendChild(card);
    document.body.appendChild(dlg);

    // Gestione chiusura: legge returnValue e lo resetta sempre
    dlg.addEventListener('close', function () {
      var rv = dlg.returnValue;
      dlg.returnValue = '';

      if (currentMode === 'updated' && currentRemote) {
        safeSetLS(LS_VER, currentRemote.version);
        safeSetLS(LS_BUILD, currentRemote.build || htmlBuild);
        safeRemoveSS(SS_DISMISS);
        if (currentRemote.version && currentRemote.build) {
          clearAppCaches('rb-cache-' + currentRemote.version + '-' + currentRemote.build);
        }
      } else if (currentMode === 'pending' && rv !== 'install' && currentRemote) {
        safeSetSS(SS_DISMISS, dismissKey(currentRemote));
      }

      if (primaryBtn) {
        primaryBtn.disabled = false;
      }
    });

    // Fallback light-dismiss per browser senza closedby (Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      var outside = function (e) {
        var r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      var pressedOutside = false;
      dlg.addEventListener('pointerdown', function (e) {
        pressedOutside = outside(e);
      });
      dlg.addEventListener('pointerup', function (e) {
        if (pressedOutside && outside(e)) {
          dlg.close('backdrop');
        }
        pressedOutside = false;
      });
    }

    dialogEl = dlg;
    return dlg;
  }

  function showModal(mode, remote) {
    var dlg = ensureDialog();
    currentMode = mode;
    currentRemote = remote;

    var badge = dlg.querySelector('#rbUpdBadge');
    var badgeText = dlg.querySelector('#rbUpdBadgeText');
    var title = dlg.querySelector('#rbUpdTitle');
    var dateEl = dlg.querySelector('#rbUpdDate');
    var radBox = dlg.querySelector('#rbUpdRadarino');
    var radText = dlg.querySelector('#rbUpdRadarinoText');
    var excerpt = dlg.querySelector('#rbUpdExcerpt');
    var listLabel = dlg.querySelector('#rbUpdListLabel');
    var list = dlg.querySelector('#rbUpdList');
    var note = dlg.querySelector('#rbUpdNote');
    var blogLink = dlg.querySelector('#rbUpdBlogLink');
    var errBox = dlg.querySelector('#rbUpdError');
    var laterBtn = dlg.querySelector('#rbUpdLater');
    var primaryBtn = dlg.querySelector('#rbUpdPrimary');

    var verLabel = 'v' + (remote.version || htmlVer || '1.0.1');

    if (mode === 'pending') {
      badge.classList.remove('is-info');
      badgeText.textContent = 'Aggiornamento · ' + verLabel;
      primaryBtn.textContent = 'Installa aggiornamento';
      laterBtn.hidden = false;
      note.textContent = 'L\'aggiornamento ripulisce i vecchi file in cache e riavvia l\'app. Preferiti, ricerche e impostazioni restano intatti.';
    } else if (mode === 'updated') {
      badge.classList.remove('is-info');
      badgeText.textContent = 'App aggiornata · ' + verLabel;
      primaryBtn.textContent = 'Continua';
      laterBtn.hidden = true;
      note.textContent = 'La tua app è già aggiornata all\'ultima versione. Preferiti, ricerche e impostazioni sono rimasti intatti.';
    } else {
      badge.classList.add('is-info');
      badgeText.textContent = 'Novità · ' + verLabel;
      primaryBtn.textContent = 'Chiudi';
      laterBtn.hidden = true;
      note.textContent = 'Questa è la panoramica delle modifiche della versione ' + verLabel + '.';
    }

    title.textContent = remote.title || ('Radar Benzina ' + verLabel);
    dateEl.textContent = remote.date_display || remote.date || '';
    dateEl.hidden = !dateEl.textContent;

    if (remote.radarino_msg) {
      radBox.hidden = false;
      radText.textContent = remote.radarino_msg;
    } else {
      radBox.hidden = true;
      radText.textContent = '';
    }

    if (remote.excerpt && !(remote.changes && remote.changes.length)) {
      excerpt.hidden = false;
      excerpt.textContent = remote.excerpt;
    } else {
      excerpt.hidden = true;
      excerpt.textContent = '';
    }

    list.textContent = '';
    var changes = Array.isArray(remote.changes) ? remote.changes : [];
    if (changes.length > 0) {
      listLabel.hidden = false;
      list.hidden = false;
      for (var i = 0; i < changes.length; i++) {
        var ch = changes[i];
        if (!ch || !ch.summary) continue;
        var li = document.createElement('li');
        li.className = 'rb-upd-item';
        var tag = document.createElement('span');
        var isFix = ch.type === 'fix';
        tag.className = 'rb-upd-tag ' + (isFix ? 'rb-upd-tag-fix' : 'rb-upd-tag-feature');
        tag.textContent = isFix ? 'Fix' : 'Novità';
        var txt = document.createElement('span');
        renderInlineCode(txt, ch.summary);
        li.appendChild(tag);
        li.appendChild(txt);
        list.appendChild(li);
      }
    } else {
      listLabel.hidden = true;
      list.hidden = true;
    }

    blogLink.href = remote.url || '/blog.html';
    errBox.hidden = true;
    errBox.textContent = '';
    primaryBtn.disabled = false;

    if (!dlg.open) {
      if (typeof dlg.showModal === 'function') {
        dlg.showModal();
      } else {
        dlg.setAttribute('open', '');
      }
      primaryBtn.focus();
    }
  }

  function showInlineError(msg) {
    if (!dialogEl) return;
    var errBox = dialogEl.querySelector('#rbUpdError');
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.hidden = false;
  }

  function applyUpdate(remote) {
    var primaryBtn = dialogEl ? dialogEl.querySelector('#rbUpdPrimary') : null;
    if (!navigator.onLine) {
      showInlineError('Sei offline: riconnettiti a internet per installare l\'aggiornamento.');
      return;
    }

    if (primaryBtn) {
      primaryBtn.disabled = true;
      primaryBtn.textContent = 'Aggiornamento in corso...';
    }

    if (remote && remote.version) {
      safeSetLS(LS_VER, remote.version);
      safeSetLS(LS_BUILD, remote.build || '');
    }
    safeRemoveSS(SS_DISMISS);

    clearAppCaches().then(function () {
      return getRegistration();
    }).then(function (reg) {
      if (reg && reg.waiting && 'serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
        try {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        } catch (_) {}
      }
      window.setTimeout(reloadOnce, 1200);
    }).catch(function () {
      window.setTimeout(reloadOnce, 800);
    });
  }

  function clearCacheAndReload(onStatus) {
    if (!navigator.onLine) {
      if (typeof onStatus === 'function') {
        onStatus('Sei offline: riconnettiti prima di ricaricare la cache.', 'warn');
      }
      return Promise.resolve(false);
    }
    if (typeof onStatus === 'function') {
      onStatus('Pulizia della cache in corso...', '');
    }
    return clearAppCaches().then(function () {
      return getRegistration();
    }).then(function (reg) {
      if (reg) {
        if (reg.waiting && 'serviceWorker' in navigator) {
          navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
          try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
        } else if (typeof reg.update === 'function') {
          reg.update().catch(function () {});
        }
      }
      window.setTimeout(reloadOnce, 600);
      return true;
    }).catch(function () {
      window.setTimeout(reloadOnce, 600);
      return false;
    });
  }

  function bindUpdateFound(reg) {
    if (!reg || updateFoundBound || typeof reg.addEventListener !== 'function') return;
    updateFoundBound = true;
    reg.addEventListener('updatefound', function () {
      var installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', function () {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          if (isStandalonePWA()) {
            evaluateAutoUpdate(true);
          }
        }
      });
    });
  }

  function evaluateUpdateState(manual) {
    return getRegistration().then(function (reg) {
      bindUpdateFound(reg);
      if (reg && typeof reg.update === 'function') {
        reg.update().catch(function () {});
      }
      return fetchVersion().then(function (remote) {
        var storedVer = safeGetLS(LS_VER);
        var storedBuild = safeGetLS(LS_BUILD);
        var hasWaiting = Boolean(reg && reg.waiting);
        var remoteIsNewer = compareVersions(remote.version, htmlVer) > 0;
        var remoteBuildDiff = Boolean(htmlBuild && remote.build && remote.build !== htmlBuild);
        var isPending = hasWaiting || remoteIsNewer || (remoteBuildDiff && !manual ? false : (remoteBuildDiff && hasWaiting));

        // Se in manuale l'HTML servito è più vecchio di version.json (versione o build), offri aggiornamento
        if (manual && (remoteIsNewer || remoteBuildDiff || hasWaiting)) {
          isPending = true;
        }

        // Caso automatico: solo se non è pending, controlliamo se l'utente ha appena ricevuto una nuova versione a freddo
        if (!manual) {
          if (!storedVer) {
            if (!hasOtherRbKeys() && !hasWaiting && !remoteIsNewer) {
              // Primo avvio assoluto: salva versione/build in silenzio senza popup
              safeSetLS(LS_VER, htmlVer || remote.version);
              safeSetLS(LS_BUILD, htmlBuild || remote.build || '');
              return { status: 'first-run', remote: remote };
            }
          }

          var dismissed = safeGetSS(SS_DISMISS) === dismissKey(remote);
          if (isPending) {
            if (!dismissed && !(dialogEl && dialogEl.open)) {
              showModal('pending', remote);
            }
            return { status: 'pending', remote: remote };
          }

          var seenMismatch = Boolean(
            (storedVer && compareVersions(remote.version, storedVer) > 0) ||
            (!storedVer && hasOtherRbKeys())
          );

          if (seenMismatch && !dismissed && !(dialogEl && dialogEl.open)) {
            showModal('updated', remote);
            return { status: 'updated', remote: remote };
          }

          // Allinea build salvata in silenzio se la versione è già uguale
          if (storedVer === remote.version && storedBuild !== (htmlBuild || remote.build)) {
            safeSetLS(LS_BUILD, htmlBuild || remote.build || '');
          }
          return { status: 'up-to-date', remote: remote };
        }

        // Caso manuale (Area Personale)
        if (isPending) {
          showModal('pending', remote);
          return { status: 'pending', remote: remote };
        }
        return { status: 'up-to-date', remote: remote };
      });
    });
  }

  function evaluateAutoUpdate(force) {
    if (!isStandalonePWA()) return;
    if (!navigator.onLine) return;
    var now = Date.now();
    if (!force && now - lastCheckTs < CHECK_THROTTLE_MS) return;
    lastCheckTs = now;
    evaluateUpdateState(false).catch(function () {});
  }

  function checkNow() {
    if (!navigator.onLine) {
      return Promise.resolve({ status: 'offline', remote: null });
    }
    return evaluateUpdateState(true).catch(function () {
      return { status: 'error', remote: null };
    });
  }

  function openChangelog() {
    if (!navigator.onLine) {
      showModal('changelog', {
        version: htmlVer || '1.0.1',
        title: 'Radar Benzina v' + (htmlVer || '1.0.1'),
        excerpt: 'Collegati a internet per caricare l\'elenco completo delle novità di questa versione.',
        changes: [],
        url: '/blog.html'
      });
      return Promise.resolve();
    }
    return fetchVersion().then(function (remote) {
      showModal('changelog', remote);
    }).catch(function () {
      showModal('changelog', {
        version: htmlVer || '1.0.1',
        title: 'Radar Benzina v' + (htmlVer || '1.0.1'),
        excerpt: 'Al momento non riesco a caricare l\'elenco delle novità. Puoi sempre consultarle nel Blog.',
        changes: [],
        url: '/blog.html'
      });
    });
  }

  function initAreaPersonaleControls() {
    var btnCheck = document.getElementById('apCheckUpdate');
    var btnLog = document.getElementById('apViewChangelog');
    var btnClear = document.getElementById('apClearCache');
    var statusEl = document.getElementById('apUpdateStatus');

    if (!btnCheck && !btnLog && !btnClear) return;

    function setStatus(text, kind) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.classList.remove('is-ok', 'is-update', 'is-warn');
      if (kind === 'ok') statusEl.classList.add('is-ok');
      else if (kind === 'update') statusEl.classList.add('is-update');
      else if (kind === 'warn') statusEl.classList.add('is-warn');
    }

    if (btnCheck) {
      btnCheck.addEventListener('click', function () {
        btnCheck.disabled = true;
        setStatus('Controllo aggiornamenti in corso...', '');
        checkNow().then(function (res) {
          btnCheck.disabled = false;
          if (!res) return;
          if (res.status === 'pending' && res.remote) {
            setStatus('Nuova versione disponibile: v' + res.remote.version, 'update');
          } else if (res.status === 'up-to-date' && res.remote) {
            setStatus('Sei già all\'ultima versione (v' + res.remote.version + ').', 'ok');
          } else if (res.status === 'offline') {
            setStatus('Sei offline: impossibile controllare gli aggiornamenti ora.', 'warn');
          } else {
            setStatus('Controllo non riuscito. Riprova tra poco.', 'warn');
          }
        });
      });
    }

    if (btnLog) {
      btnLog.addEventListener('click', function () {
        openChangelog();
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', function () {
        btnClear.disabled = true;
        clearCacheAndReload(setStatus).then(function (ok) {
          if (!ok) btnClear.disabled = false;
        });
      });
    }
  }

  window.RadarAppUpdate = {
    checkNow: checkNow,
    openChangelog: openChangelog,
    clearCacheAndReload: clearCacheAndReload,
    isStandalonePWA: isStandalonePWA
  };

  document.addEventListener('DOMContentLoaded', initAreaPersonaleControls);

  if (isStandalonePWA()) {
    window.addEventListener('load', function () {
      window.setTimeout(function () {
        evaluateAutoUpdate(false);
      }, 800);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        evaluateAutoUpdate(false);
      }
    });
  }
})();
