/* timeline.js — Come funziona: animazioni reversibili + active-step + count-up run-once */

(function() {
  const timeline = document.getElementById('howTimeline');
  const progress = document.getElementById('howTimelineProgress');
  if (!timeline || !progress) return;

  const items = Array.from(timeline.querySelectorAll('.how-tl-item'));
  const counted = new Set();

  /* Stagger CSS variables — applicati solo nello stato .how-visible (reverse istantaneo).
     --reveal-delay per details/connectors, --hl-delay per highlight, --extra-delay per Approfondisci. */
  items.forEach(item => {
    let i = 0;
    const children = item.querySelectorAll('.how-tl-details > *');
    children.forEach(el => {
      const d = el.classList.contains('how-tl-connector') ? .08 + i * .03 : .12 + (i++) * .04;
      el.style.setProperty('--reveal-delay', d.toFixed(2) + 's');
    });
    item.querySelectorAll('.how-hl').forEach((hl, hi) => {
      hl.style.setProperty('--hl-delay', (.28 + hi * .14).toFixed(2) + 's');
    });
    const extra = item.querySelector('.how-tl-extra');
    if (extra) {
      const base = Math.max(.35, .18 + children.length * .04);
      extra.style.setProperty('--extra-delay', base.toFixed(2) + 's');
    }
  });

  /* Count-up helper — spring overshoot: supera il target del 12% poi torna.
     Parte solo quando lo step entra, una sola volta per sessione. */
  function runCounter(num) {
    const target = parseInt(num.dataset.countTo, 10);
    if (Number.isNaN(target)) return;
    if (target === 0) { num.textContent = '0'; return; }
    const duration = 1400;
    const overshoot = 1.12; /* supera del 12% */
    const start = performance.now();
    function step(now) {
      const elapsed = now - start;
      const prog = Math.min(elapsed / duration, 1);
      /* Fase 1 (0→0.7): salita con overshoot */
      /* Fase 2 (0.7→1.0): settle al valore reale */
      let value;
      if (prog < 0.7) {
        const p = prog / 0.7;
        const eased = 1 - Math.pow(1 - p, 3);
        value = Math.round(eased * target * overshoot);
      } else {
        const p = (prog - 0.7) / 0.3;
        const eased = 1 - Math.pow(1 - p, 2);
        const overshootVal = Math.round(target * overshoot);
        value = Math.round(overshootVal - (overshootVal - target) * eased);
      }
      num.textContent = Math.min(value, Math.round(target * overshoot));
      if (prog < 1) requestAnimationFrame(step);
      else num.textContent = target; /* snap al valore esatto */
    }
    requestAnimationFrame(step);
  }

  /* IntersectionObserver reversibile: toggle .how-visible senza unobserve.
     rootMargin stringe la "stage zone" al centro del viewport per un effetto scroll-linked. */
  const howObserver = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      const item = e.target;
      if (e.isIntersecting) {
        item.classList.add('how-visible');
        if (!counted.has(item)) {
          counted.add(item);
          item.querySelectorAll('.how-tl-stat-num[data-count-to]').forEach(runCounter);
        }
      } else {
        item.classList.remove('how-visible');
      }
    });
  }, { threshold: 0.18, rootMargin: '0px 0px -12% 0px' });

  items.forEach(item => howObserver.observe(item));

  /* Progress bar — altezza proporzionale alla posizione di scroll sulla timeline. */
  function updateProgress() {
    const timelineRect = timeline.getBoundingClientRect();
    const viewH = window.innerHeight;
    const timelineTop = timelineRect.top;
    const timelineH = timelineRect.height;

    if (timelineTop > viewH) {
      progress.style.height = '0px';
    } else if (timelineTop + timelineH < 0) {
      progress.style.height = timelineH + 'px';
    } else {
      const scrolled = viewH - timelineTop;
      const ratio = Math.max(0, Math.min(1, scrolled / (timelineH + viewH * 0.3)));
      progress.style.height = (ratio * timelineH) + 'px';
    }
  }

  /* Active step tracker — lo step col centro piu vicino al centro viewport diventa .is-current. */
  function updateActive() {
    const vc = window.innerHeight / 2;
    let best = null, bestDist = Infinity;
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      const center = r.top + r.height / 2;
      const d = Math.abs(center - vc);
      if (d < bestDist) { bestDist = d; best = item; }
    }
    for (const it of items) it.classList.toggle('is-current', it === best);
  }

  let ticking = false;
  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(() => {
        updateProgress();
        updateActive();
        /* Popup hint: segue il pill pinnato durante lo scroll.
           Se il pill esce dal viewport, chiude il popup. */
        if (typeof pinnedEl !== 'undefined' && pinnedEl) {
          const r = pinnedEl.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight) {
            closeAllHints();
          } else {
            positionPopup(pinnedEl);
          }
        }
        ticking = false;
      });
      ticking = true;
    }
  }, { passive: true });

  updateProgress();
  updateActive();

  /* Hint tooltip — popup body-level, immune da overflow:hidden di qualsiasi genitore.
     Posizionato via getBoundingClientRect() in position:fixed.
     Su desktop: hover mostra, mouse-out nasconde (a meno che non sia pinnato via click).
     Su mobile/touch: click togla/mostra, click esterno o Escape chiude. */
  const hintables = Array.from(timeline.querySelectorAll('.how-tl-detail[data-hint]'));
  hintables.forEach(el => {
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', el.textContent.trim() + ' — tocca per maggiori info');
  });

  /* Crea il popup una sola volta, appeso al body */
  const hintPopup = document.createElement('div');
  hintPopup.id = 'how-hint-popup';
  document.body.appendChild(hintPopup);

  let pinnedEl = null; /* elemento "pinnato" via click */

  /* Colori di sezione — allineati a --how-accent/--how-shimmer/--how-shadow per fase */
  const PHASE_COLORS = {
    '0': { border: 'rgba(34,197,94,.45)',   glow: 'rgba(34,197,94,.13)',   shimmer: 'rgba(34,197,94,.10)'   },
    '1': { border: 'rgba(59,130,246,.45)',  glow: 'rgba(59,130,246,.13)',  shimmer: 'rgba(59,130,246,.10)'  },
    '2': { border: 'rgba(245,158,11,.45)',  glow: 'rgba(245,158,11,.13)',  shimmer: 'rgba(245,158,11,.11)'  },
    '3': { border: 'rgba(184,138,238,.45)', glow: 'rgba(184,138,238,.13)', shimmer: 'rgba(184,138,238,.11)' },
  };

  function positionPopup(anchor) {
    const hint = anchor.dataset.hint;
    if (!hint) return;
    hintPopup.textContent = hint;

    /* Colore di sezione dalla fase genitore */
    const item  = anchor.closest('.how-tl-item');
    const phase = item ? (item.dataset.howIdx || '0') : '0';
    const col   = PHASE_COLORS[phase] || PHASE_COLORS['0'];
    hintPopup.style.setProperty('--popup-border',  col.border);
    hintPopup.style.setProperty('--popup-glow',    col.glow);
    hintPopup.style.setProperty('--popup-shimmer', col.shimmer);

    hintPopup.classList.add('is-visible');

    const rect = anchor.getBoundingClientRect();
    const vw   = window.innerWidth;
    const maxW = Math.min(300, vw - 24);
    hintPopup.style.maxWidth = maxW + 'px';

    /* Misura l'altezza effettiva dopo il reflow */
    const popH = hintPopup.offsetHeight;
    const MARGIN = 8;

    /* Sopra se c'è spazio, altrimenti sotto */
    let top = rect.top - popH - MARGIN;
    if (top < MARGIN) top = rect.bottom + MARGIN;

    /* Centra orizzontalmente sull'anchor, clampa al viewport */
    let left = rect.left + rect.width / 2 - maxW / 2;
    left = Math.max(12, Math.min(left, vw - maxW - 12));

    hintPopup.style.top  = top + 'px';
    hintPopup.style.left = left + 'px';
  }

  function closeAllHints() {
    hintables.forEach(el => el.classList.remove('is-hint-open'));
    hintPopup.classList.remove('is-visible');
    pinnedEl = null;
  }

  /* Hover desktop */
  hintables.forEach(el => {
    el.addEventListener('mouseenter', () => positionPopup(el));
    el.addEventListener('mouseleave', () => {
      /* Se è pinnato via click, non chiudere all'uscita del mouse */
      if (pinnedEl !== el) hintPopup.classList.remove('is-visible');
    });
  });

  /* Click/tap: toggle "pinnato" */
  timeline.addEventListener('click', (e) => {
    const t = e.target.closest('.how-tl-detail[data-hint]');
    if (!t) { closeAllHints(); return; }
    const wasOpen = t.classList.contains('is-hint-open');
    closeAllHints();
    if (!wasOpen) {
      t.classList.add('is-hint-open');
      pinnedEl = t;
      positionPopup(t);
    }
  });

  /* Click fuori dalla timeline */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.how-tl-detail[data-hint]')) closeAllHints();
  });

  /* Keyboard */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllHints();
    if (e.key === 'Enter' || e.key === ' ') {
      const t = document.activeElement;
      if (t && t.matches && t.matches('.how-tl-detail[data-hint]')) {
        e.preventDefault();
        const wasOpen = t.classList.contains('is-hint-open');
        closeAllHints();
        if (!wasOpen) { t.classList.add('is-hint-open'); pinnedEl = t; positionPopup(t); }
      }
    }
  });

  /* Aggiorna posizione popup se la finestra viene ridimensionata con hint aperto */
  window.addEventListener('resize', () => {
    if (pinnedEl) positionPopup(pinnedEl);
  }, { passive: true });

  /* Stagger fallback per i pills dentro i gruppi (Fase 2) */
  timeline.querySelectorAll('.how-tl-group-body .how-tl-detail').forEach((el, i) => {
    el.style.setProperty('--reveal-delay', (0.05 + i * 0.03).toFixed(2) + 's');
  });
  timeline.querySelectorAll('.how-tl-group-body .how-tl-connector').forEach((el, i) => {
    el.style.setProperty('--reveal-delay', (0.04 + i * 0.03).toFixed(2) + 's');
  });

  /* ── Pipeline group toggle (Fase 2: 3 gruppi cliccabili) ── */
  const groups = Array.from(timeline.querySelectorAll('.how-tl-group-header'));
  groups.forEach(header => {
    header.addEventListener('click', () => {
      const group = header.closest('.how-tl-group');
      if (!group) return;
      group.classList.toggle('is-expanded');
    });
    /* Keyboard accessibility */
    header.setAttribute('tabindex', '0');
    header.setAttribute('role', 'button');
    const label = header.querySelector('.how-tl-group-label');
    if (label) header.setAttribute('aria-label', 'Espandi ' + label.textContent.trim());
    header.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        header.click();
      }
    });
  });

  /* Aggiorna aria-expanded quando il gruppo cambia stato */
  const groupObserver = new MutationObserver((mutations) => {
    mutations.forEach(m => {
      if (m.type === 'attributes' && m.attributeName === 'class') {
        const group = m.target;
        const header = group.querySelector('.how-tl-group-header');
        if (header) {
          header.setAttribute('aria-expanded', group.classList.contains('is-expanded'));
        }
      }
    });
  });
  timeline.querySelectorAll('.how-tl-group').forEach(g => {
    groupObserver.observe(g, { attributes: true, attributeFilter: ['class'] });
    /* Init aria-expanded */
    const h = g.querySelector('.how-tl-group-header');
    if (h) h.setAttribute('aria-expanded', g.classList.contains('is-expanded'));
  });

  /* ── Flow destination selector (Fase 4) ── */
  const flowSelector = document.getElementById('howFlowSelector');
  const flowDetail = document.getElementById('howFlowDetail');

  if (flowSelector && flowDetail) {
    const flowContent = {
      sito: {
        html: '<div class="how-flow-detail-inner">'
          + '<p>I dati finiscono nel file <code>data.json</code> che alimenta direttamente le <strong>card dei prezzi</strong>, la <strong>classifica</strong> e i <strong>grafici dei trend</strong>.</p>'
          + '<p>I file vengono scritti solo quando il report è completo. Se i dati del Ministero sono inutilizzabili, il sito resta all\'ultima versione valida.</p>'
          + '</div>'
      },
      app: {
        html: '<div class="how-flow-detail-inner">'
          + '<p>L\'app è <strong>lo stesso sito</strong>, installato sul telefono o sul computer: stessi file, stessi prezzi, stesso aggiornamento del mattino.</p>'
          + '<p>Si apre a schermo intero dalla sua icona e, se resti senza rete, mostra gli ultimi dati già scaricati. <a href="#faq-pwa" class="xlink">Come si installa</a></p>'
          + '</div>'
      },
      json: {
        html: '<div class="how-flow-detail-inner">'
          + '<p>Il file <code>sicilia_completa.json</code> contiene la mappa di <strong>tutti i distributori</strong> attivi, incluse le anomalie marcate come <code>incerto</code>, ed è utilizzato per cercare stazioni e comuni.</p>'
          + '<p>I due file JSON condividono la stessa firma <code>run_hash</code> (uno <code>SHA256</code> abbreviato): se coincide, vengono dalla stessa esecuzione.</p>'
          + '</div>'
      }
    };

    let selectedFlow = null;

    flowSelector.addEventListener('click', (e) => {
      const card = e.target.closest('.how-flow-card');
      if (!card) return;
      const flow = card.dataset.flow;
      if (!flow || !flowContent[flow]) return;

      /* Deseleziona tutte */
      flowSelector.querySelectorAll('.how-flow-card').forEach(c => c.classList.remove('is-selected'));

      if (selectedFlow === flow) {
        /* Toggle off — chiudi */
        selectedFlow = null;
        flowDetail.classList.remove('is-visible');
        flowDetail.removeAttribute('data-current-flow');
        setTimeout(() => { flowDetail.innerHTML = ''; }, 350);
        return;
      }

      /* Seleziona la card cliccata */
      card.classList.add('is-selected');
      selectedFlow = flow;

      /* Mostra dettaglio con animazione */
      flowDetail.setAttribute('data-current-flow', flow);
      flowDetail.innerHTML = flowContent[flow].html;
      /* Force reflow per triggerare la transizione */
      flowDetail.offsetHeight;
      flowDetail.classList.add('is-visible');
    });

    /* Keyboard */
    flowSelector.querySelectorAll('.how-flow-card').forEach(card => {
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      });
    });
  }
})();
