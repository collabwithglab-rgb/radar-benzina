/* recent-searches.js — ultime ricerche testuali, comodità mobile/desktop.
   Standalone: nessuna dipendenza, zero accoppiamento con search.js.
   Memorizza SOLO stringhe digitate dall'utente (nessun dato prezzi).
   Riusa la pipeline di ricerca dispatchando 'input' su #searchInput.
   DOM via createElement/textContent: nessun innerHTML, nessun XSS. */
(function () {
  var LS_KEY = 'radar_benzina_recent';
  var MAX = 6;
  var MIN_LEN = 2;

  var input = document.getElementById('searchInput');
  if (!input) return; // pagine senza ricerca

  function _load() {
    try {
      var v = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function _save(list) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch (e) {}
  }

  function record(q) {
    q = (q || '').trim();
    if (q.length < MIN_LEN) return;
    var list = _load().filter(function (x) {
      return String(x).toLowerCase() !== q.toLowerCase();
    });
    list.unshift(q);
    if (list.length > MAX) list = list.slice(0, MAX);
    _save(list);
  }
  function clearAll() { 
    _save([]); 
    if (document.activeElement === input && input.value.trim().length === 0) {
      _render();
    } else {
      _hide();
    }
  }

  var searchBox = input.closest('.search-box') || input.parentNode;
  var panel = null;

  function _ensurePanel() {
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'rs-recent';
      panel.setAttribute('aria-label', 'Ricerche recenti');
    }
    // Segue searchBox ovunque si trovi (home o sfSearchShell in focus mode).
    if (searchBox.nextSibling !== panel) {
      searchBox.parentNode.insertBefore(panel, searchBox.nextSibling);
    }
    return panel;
  }

  function _chipClick(q) {
    input.value = q;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    _hide();
  }

  var hideGpsSuggestion = false;

  function _render() {
    var list = _load();
    var p = _ensurePanel();
    while (p.firstChild) p.removeChild(p.firstChild);

    if (!hideGpsSuggestion) {
      var gpsWrap = document.createElement('div');
      gpsWrap.className = 'rs-gps-wrap';
      gpsWrap.style.position = 'relative';
      
      var gpsB = document.createElement('button');
      gpsB.type = 'button';
      gpsB.className = 'rs-gps-btn';
      gpsB.style.paddingRight = '44px'; // spazio per la X
      gpsB.innerHTML = '<span class="rs-gps-icon" aria-hidden="true">📍</span> Usa la posizione attuale';
      gpsB.addEventListener('mousedown', function (e) {
        e.preventDefault();
        _hide();
        if (typeof handleGpsClick === 'function') {
          handleGpsClick();
        } else {
          var sfFab = document.getElementById('sfGpsFab');
          var gb = document.getElementById('gpsBtn');
          if (sfFab) sfFab.click();
          else if (gb) gb.click();
        }
      });

      var closeB = document.createElement('button');
      closeB.type = 'button';
      closeB.innerHTML = '&times;';
      closeB.setAttribute('aria-label', 'Nascondi suggerimento');
      closeB.style.position = 'absolute';
      closeB.style.right = '18px';
      closeB.style.top = '50%';
      closeB.style.transform = 'translateY(-50%)';
      closeB.style.width = '30px';
      closeB.style.height = '30px';
      closeB.style.background = 'transparent';
      closeB.style.border = 'none';
      closeB.style.color = 'var(--text3)';
      closeB.style.fontSize = '22px';
      closeB.style.cursor = 'pointer';
      closeB.style.display = 'flex';
      closeB.style.alignItems = 'center';
      closeB.style.justifyContent = 'center';
      closeB.style.zIndex = '2';
      closeB.style.borderRadius = '50%';
      closeB.style.transition = 'all 0.2s var(--ease)';
      
      closeB.addEventListener('mouseover', function() { 
        closeB.style.background = 'rgba(255,255,255,0.1)'; 
        closeB.style.color = 'var(--text)'; 
      });
      closeB.addEventListener('mouseout', function() { 
        closeB.style.background = 'transparent'; 
        closeB.style.color = 'var(--text3)'; 
      });
      closeB.addEventListener('mousedown', function(e) {
        e.preventDefault();
        e.stopPropagation();
        hideGpsSuggestion = true;
        _render(); // Ridisegna senza il blocco
        if (p.childNodes.length === 0) _hide();
        input.focus(); // Mantiene il focus sulla barra di ricerca
      });

      gpsWrap.appendChild(gpsB);
      gpsWrap.appendChild(closeB);
      p.appendChild(gpsWrap);
    }

    if (list.length > 0) {
      var head = document.createElement('div');
      head.className = 'rs-head';
      var lbl = document.createElement('span');
      lbl.textContent = 'Ricerche recenti';
      var clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'rs-clear';
      clr.textContent = 'Cancella';
      // mousedown: previene il blur del campo prima dell'azione
      clr.addEventListener('mousedown', function (e) { e.preventDefault(); clearAll(); });
      head.appendChild(lbl);
      head.appendChild(clr);

      var chips = document.createElement('div');
      chips.className = 'rs-chips';
      list.forEach(function (q) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'rs-chip';
        b.textContent = q;
        b.addEventListener('mousedown', function (e) { e.preventDefault(); _chipClick(q); });
        chips.appendChild(b);
      });

      p.appendChild(head);
      p.appendChild(chips);
    }
  }

  function _show() {
    if (input.value.trim().length > 0) return;
    _render();
    if (panel) {
      if (panel.childNodes.length === 0) {
        panel.classList.remove('is-open');
      } else {
        panel.classList.add('is-open');
      }
    }
  }
  function _hide() { if (panel) panel.classList.remove('is-open'); }

  input.addEventListener('focus', _show);
  input.addEventListener('input', function () {
    if (input.value.trim().length > 0) _hide();
    else _show();
  });
  input.addEventListener('blur', function () {
    var v = input.value.trim();
    if (v.length >= MIN_LEN) record(v);
    setTimeout(_hide, 150); // lascia registrare il mousedown sulla chip
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      var v = input.value.trim();
      if (v.length >= MIN_LEN) record(v);
    }
  });

  window.RadarRecent = { record: record, getAll: _load, clear: clearAll };
})();
