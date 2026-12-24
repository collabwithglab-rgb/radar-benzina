/* tutorial.js — Gestione del tutorial guidato in Focus Mode */
(function() {
  const TUTORIALS = {
    focus: {
      seenKey: 'rb_tutorial_seen',
      steps: [
        {
          targetId: 'searchInput',
          title: 'Ricerca Veloce',
          desc: 'Digita il nome di un comune, un indirizzo o il marchio del tuo distributore preferito. I dati sono <a href="/#faq-fonte-dati" class="xlink">aggiornati ogni giorno dal MIMIT</a>.',
          position: 'bottom'
        },
        {
          targetId: 'sfGpsFab',
          title: 'Stazioni Vicine',
          desc: 'Usa questo pulsante per usare il GPS e vedere subito i prezzi più bassi attorno a te. La tua <a href="/#faq-privacy" class="xlink">privacy è garantita</a>.',
          position: 'top-left'
        },
        {
          targetId: 'searchSettingsBtn',
          title: 'Filtri Intelligenti',
          desc: 'Scegli carburante o mostra solo le stazioni col badge <a href="/#faq-affidabile" class="xlink">AFFIDABILE</a>, escludendo le <a href="/#faq-anomalia" class="xlink">anomalie</a>.',
          position: 'bottom-left'
        },
        {
          targetId: 'sfSheet',
          title: 'Risultati e Storico',
          desc: 'Scorri la lista, oppure vai alle <a href="/#faq-personalizzazione" class="xlink">impostazioni</a> per l\'interfaccia. Scopri <a href="/articoli/perche-nato-progetto.html" class="xlink-blog">la storia del progetto</a>.',
          position: 'top'
        },
        {
          targetId: 'radarinoSupportBtn',
          title: 'Hai bisogno di aiuto?',
          desc: 'Per qualsiasi domanda, mi trovi qui. Clicca qui per chattare con me!',
          position: 'bottom-left'
        }
      ]
    },
    classifica: {
      seenKey: 'rb_classifica_tutorial_seen',
      steps: [
        {
          targetId: 'clSearchWrap',
          title: 'Cerca il tuo comune',
          desc: 'Digita qui il nome del tuo comune per trovare subito i distributori più economici nella tua zona.',
          position: 'bottom'
        },
        {
          targetId: 'clQuickPills',
          title: 'Accesso Rapido',
          desc: 'Usa queste scorciatoie per vedere al volo la classifica delle province principali.',
          position: 'bottom'
        },
        {
          targetId: 'clControlPill',
          title: 'Filtra Anomalie',
          desc: 'Nascondi le stazioni incerte o mostra solo quelle con il badge <a href="/#faq-affidabile" class="xlink">AFFIDABILE</a>.',
          position: 'bottom-left'
        },
        {
          targetId: 'tutorialStartBtnClassifica',
          title: 'Guida sempre disponibile',
          desc: 'Se in futuro avrai bisogno di rinfrescarti la memoria, ti basterà cliccare di nuovo su questo robottino.',
          position: 'bottom-left'
        },
        {
          targetId: 'rbChatLink_classifica',
          title: 'Parla con me',
          desc: 'Sono Radarino 🤖! Se hai dubbi sulla classifica, clicca su "Invia messaggio" per chattare direttamente con me!',
          position: 'bottom'
        }
      ]
    }
  };

  let currentTutorialType = 'focus';
  let currentStep = 0;
  let isActive = false;
  let currentTargetEl = null;

  // UI Elements
  const startBtn = document.getElementById('tutorialStartBtn');
  const startBtnClassifica = document.getElementById('tutorialStartBtnClassifica');
  const overlay = document.getElementById('tutorialOverlay');
  const tutorialHole = document.getElementById('tutorialHole');
  const tooltip = document.getElementById('tutorialTooltip');
  const titleEl = document.getElementById('tutorialTitle');
  const descEl = document.getElementById('tutorialDesc');
  const dotsEl = document.getElementById('tutorialDots');
  const nextBtn = document.getElementById('tutorialNext');
  const closeBtn = document.getElementById('tutorialClose');

  function updateBtnState(btn, seenKey) {
    // Non fermiamo l'animazione dell'emoji per renderla sempre viva
  }

  updateBtnState(startBtn, TUTORIALS.focus.seenKey);
  updateBtnState(startBtnClassifica, TUTORIALS.classifica.seenKey);

  if (startBtnClassifica) {
    startBtnClassifica.addEventListener('click', () => {
      window.startRadarTutorial('classifica');
    });
  }

  

  // Ascolta l'evento di focus opened
  document.addEventListener('focus:opened', (e) => {
    const src = e && e.detail && e.detail.source;
    if (src === 'tutorial') {
      window.startRadarTutorial();
    }
  });

  // Assicuriamoci che si chiuda se il focus viene chiuso esternamente
  document.addEventListener('focus:closed', () => {
    if (isActive) {
      stopTutorial(true); // stop without changing focus state again
    }
  });

  window.startRadarTutorial = function(type = 'focus') {
    if (!overlay || !tooltip || !TUTORIALS[type]) return;
    currentTutorialType = type;
    isActive = true;
    currentStep = 0;
    
    // Mostra overlay
    overlay.hidden = false;
    
    const steps = TUTORIALS[currentTutorialType].steps;

    // Crea i dotini in base al numero di step
    if (dotsEl) {
      dotsEl.innerHTML = '';
      steps.forEach((_, i) => {
        const dot = document.createElement('span');
        dot.className = 'tp-dot';
        dotsEl.appendChild(dot);
      });
    }

    // Piccolo delay per dare il tempo alla focus mode di finire la transizione e spostare gli elementi
    setTimeout(() => {
      overlay.classList.add('is-active');
      renderStep();
    }, 400);
  }

  function renderStep() {
    if (!isActive) return;
    const steps = TUTORIALS[currentTutorialType].steps;
    if (currentStep >= steps.length) {
      finishTutorial();
      return;
    }

    if (currentTutorialType === 'focus' && currentStep === 4) {
      const settingsPanel = document.getElementById('settingsPanel');
      const settingsBtn = document.getElementById('searchSettingsBtn');
      if (settingsPanel && settingsPanel.hidden && settingsBtn) {
        settingsBtn.click();
        
        // Diamo tempo al pannello di aprirsi (rimuovere hidden, transizioni CSS)
        // prima di calcolare la posizione del target interno.
        setTimeout(() => {
          if (isActive && currentStep === 4) {
            renderStep();
          }
        }, 250);
        return;
      }
    }

    const step = steps[currentStep];
    const target = document.getElementById(step.targetId);
    
    // Ripulisci target precedente
    if (currentTargetEl) {
      // old target cleanup
    }

    titleEl.textContent = step.title;
    descEl.innerHTML = step.desc;

    // Chiudi il tutorial se l'utente clicca un link e naviga smooth
    const links = descEl.querySelectorAll('a');
    links.forEach(l => l.addEventListener('click', (e) => {
      e.preventDefault();
      const href = l.getAttribute('href') || '';
      
      // Estrai l'hash (es. "/#faq-fonte-dati" -> "faq-fonte-dati", "#faq-privacy" -> "faq-privacy")
      const hashMatch = href.match(/#([a-z0-9_-]+)$/i);
      const hash = hashMatch ? hashMatch[1] : null;
      
      finishTutorial();
      if (window.RadarFocus) window.RadarFocus.close();

      setTimeout(() => {
        if (!hash) {
          // Link esterno (es. /articoli/...) - navigazione normale
          window.location.href = href;
          return;
        }

        // Link interno: usa il sistema di navigazione smooth già presente nella pagina
        const isFaq = hash.startsWith('faq-');
        if (isFaq) {
          // Prova a usare il navigateToFaq globale se presente (da index.html.j2)
          const el = document.getElementById(hash);
          if (el && el.tagName === 'DETAILS') {
            // Apri eventuale categoria madre (struttura a 2 livelli)
            const parent = el.closest('.faq-item');
            if (parent && !parent.open) parent.open = true;
            const y = el.getBoundingClientRect().top + window.scrollY - 90;
            window.scrollTo({ top: y, behavior: 'smooth' });
            setTimeout(() => { if (!el.open) el.open = true; }, 400);
            if (history.replaceState) history.replaceState(null, '', '#' + hash);
          } else {
            window.location.hash = '#' + hash;
          }
        } else {
          // Sezione generica (#come-funziona, #ricerca, ecc.)
          const target = document.getElementById(hash);
          if (target) {
            const y = target.getBoundingClientRect().top + window.scrollY - 80;
            window.scrollTo({ top: y, behavior: 'smooth' });
            if (history.replaceState) history.replaceState(null, '', '#' + hash);
          } else {
            window.location.hash = '#' + hash;
          }
        }
      }, 350); // Delay leggermente più lungo per attendere la chiusura della Focus Mode
    }));

    // Aggiorna puntini
    Array.from(dotsEl.children).forEach((dot, i) => {
      dot.classList.toggle('active', i === currentStep);
    });

    nextBtn.textContent = (currentStep === steps.length - 1) ? 'Fine' : 'Avanti';

    if (target) {
      const rect = target.getBoundingClientRect();
      
      // Se l'elemento è nascosto (es. su desktop o css display:none), passiamo allo step successivo
      if (rect.width === 0 && rect.height === 0) {
        setTimeout(() => {
          nextStep();
        }, 50);
        return;
      }
      
      currentTargetEl = target;
      
      if (tutorialHole) {
        const style = window.getComputedStyle(target);
        tutorialHole.style.top = rect.top + 'px';
        tutorialHole.style.left = rect.left + 'px';
        tutorialHole.style.width = rect.width + 'px';
        tutorialHole.style.height = rect.height + 'px';
        tutorialHole.style.borderRadius = style.borderRadius || '8px';
      }
      
      // Calcola posizione tooltip
      positionTooltip(target, step.position);
      
      // Assicurati che l'elemento target sia visibile nella viewport
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function positionTooltip(target, position) {
    // Rendi visibile per prendere misure
    tooltip.style.opacity = '0';
    
    const rect = target.getBoundingClientRect();
    const ttRect = tooltip.getBoundingClientRect();
    const padding = 16;
    
    let top = 0;
    let left = 0;

    switch (position) {
      case 'bottom':
        top = rect.bottom + padding;
        left = rect.left + (rect.width / 2) - (ttRect.width / 2);
        break;
      case 'top':
        top = rect.top - ttRect.height - padding;
        left = rect.left + (rect.width / 2) - (ttRect.width / 2);
        break;
      case 'top-left':
        top = rect.top - ttRect.height - padding;
        left = rect.right - ttRect.width;
        break;
      case 'bottom-left':
        top = rect.bottom + padding;
        left = rect.right - ttRect.width;
        break;
    }

    // Aggiusta se esce fuori schermo
    if (left < padding) left = padding;
    if (left + ttRect.width > window.innerWidth - padding) {
      left = window.innerWidth - ttRect.width - padding;
    }
    
    // Se esce dal top o bottom
    if (top < padding) {
      top = rect.bottom + padding; 
      if (top + ttRect.height > window.innerHeight - padding) {
        top = padding; // fallback estremo
      }
    } else if (top + ttRect.height > window.innerHeight - padding) {
      top = rect.top - ttRect.height - padding;
      if (top < padding) {
        top = window.innerHeight - ttRect.height - padding; // fallback estremo
      }
    }

    tooltip.style.top = top + 'px';
    tooltip.style.left = left + 'px';
    
    // Ripristina per animazione css
    tooltip.style.opacity = '';
  }

  function nextStep() {
    currentStep++;
    renderStep();
  }

  function finishTutorial() {
    const config = TUTORIALS[currentTutorialType];
    try { localStorage.setItem(config.seenKey, '1'); } catch(e){}
    if (currentTutorialType === 'focus') {
      updateBtnState(startBtn, config.seenKey);
    } else if (currentTutorialType === 'classifica') {
      updateBtnState(startBtnClassifica, config.seenKey);
    }
    stopTutorial(false);
  }

  function stopTutorial(fromFocusClose = false) {
    if (!isActive) return;
    isActive = false;

    if (currentTargetEl) {
      currentTargetEl = null;
    }

    overlay.classList.remove('is-active');
    
    setTimeout(() => {
      overlay.hidden = true;
    }, 300);
  }

  const updateOverlayPosition = () => {
    if (isActive && currentTargetEl) {
      window.requestAnimationFrame(() => {
        if (!isActive || !currentTargetEl) return;
        if (tutorialHole) {
          const rect = currentTargetEl.getBoundingClientRect();
          tutorialHole.style.top = rect.top + 'px';
          tutorialHole.style.left = rect.left + 'px';
          tutorialHole.style.width = rect.width + 'px';
          tutorialHole.style.height = rect.height + 'px';
        }
        const steps = TUTORIALS[currentTutorialType].steps;
        const step = steps[currentStep];
        if (step) {
          positionTooltip(currentTargetEl, step.position);
        }
      });
    }
  };

  window.addEventListener('resize', updateOverlayPosition, { passive: true });
  window.addEventListener('scroll', updateOverlayPosition, { passive: true });

  if (nextBtn) nextBtn.addEventListener('click', nextStep);
  if (closeBtn) closeBtn.addEventListener('click', () => stopTutorial(false));

  // Previeni click sull'overlay di chiudere/interagire con la focus mode dietro
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        e.preventDefault();
        nextStep(); // Tap sull'overlay per andare avanti
      }
    });

    // Blocco dello scroll interno per evitare desincronizzazione su mobile
    overlay.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    overlay.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  }

  // Navigazione da tastiera (Desktop/Tablet)
  document.addEventListener('keydown', (e) => {
    if (!isActive) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // Evita che focus.js chiuda l'intera search focus
      stopTutorial(false);
    } else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
      if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest && e.target.closest('.rt-close, a, button')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      nextStep();
    }
  }, true); // useCapture = true per intercettare prima degli altri

  // Autostart from URL (?tutorial=true)
  document.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('tutorial') === 'true') {
      // Pulisce l'URL
      if (window.history && window.history.replaceState) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState(null, '', cleanUrl);
      }
      
      // Delay per permettere al DOM di stabilizzarsi
      setTimeout(() => {
        if (window.location.pathname.includes('classifica')) {
          window.startRadarTutorial('classifica');
        } else {
          // Home page - deve aprire prima la focus mode
          if (window.RadarFocus && window.RadarFocus.open) {
            window.RadarFocus.open('tutorial');
          }
        }
      }, 500);
    }
  });

})();
