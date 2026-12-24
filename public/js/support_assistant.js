/**
 * Support Assistant Logic: "Radarino"
 * Gestisce l'interfaccia chat simulata nella pagina Supporto.
 * Premium Features: Dynamic Greeting, Spring Physics, Fake AI, Haptic Feedback, Cross-linking.
 */

window.SupportAssistant = {
  container: null,
  chatArea: null,
  chipsArea: null,
  inputEl: null,
  sendBtn: null,
  focusToggleBtn: null,
  isTyping: false,
  isFocused: false,
  unknownCount: 0,
  inactivityTimer: null,
  hasShownProTip: false,
  
  // Knowledge Base in-memory
  kb: {},

  // Nodo visitato precedentemente (per Context-Awareness)
  lastNodeId: null,
  
  // Memoria a breve termine (array degli ultimi nodi validi)
  contextStack: [],

  // Keyword intents (NLP scoring base)
  intents: [],

  init() {
    const baseIntents = [
      {
        id: "music",
        patterns: ["che musica ascolti", "canzone preferita", "cantante preferito", "ascolti musica"]
      },
      {
        id: "swear",
        patterns: ["cazzo", "minchia", "vaffanculo", "puttana", "troia", "bastardo", "figlio di", "porco", "stronzo", "merda", "fottiti"]
      }
    ];

    if (window.RadarinoData) {
      this.kb = window.RadarinoData.kb || {};
      this.intents = [...baseIntents, ...(window.RadarinoData.intents || [])];
    } else {
      this.intents = baseIntents;
    }

    this.container = document.getElementById('saContainer');
    this.chatArea = document.getElementById('saChatArea');
    this.chipsArea = document.getElementById('saChipsArea');
    this.autocompleteArea = document.getElementById('saAutocomplete');
    this.inputEl = document.getElementById('saInput');
    this.sendBtn = document.getElementById('saSendBtn');
    this.focusToggleBtn = document.getElementById('saFocusToggle');
    this.resetBtn = document.getElementById('saResetBtn');
    this.aura = document.getElementById('saAura');
    
    if (!this.chatArea || !this.chipsArea) return;
    
    // Inizia nascondendo il modulo tally
    const tallyContainer = document.getElementById('tallyContainerWrap');
    if (tallyContainer) tallyContainer.classList.add('is-hidden');
    
    this.bindEvents();
    
    // Setup IntersectionObserver for battery saving
    if ('IntersectionObserver' in window && this.container) {
      this.observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            this.container.classList.remove('sa-is-hidden-viewport');
            this.updateAuraState();
          } else {
            this.container.classList.add('sa-is-hidden-viewport');
            if (this.aura) this.aura.classList.add('is-idle-paused');
          }
        });
      }, { threshold: 0.1 });
      this.observer.observe(this.container);
    }
    
    const urlParams = new URLSearchParams(window.location.search);
    const nodeParam = urlParams.get('node');
    if (nodeParam && this.kb[nodeParam]) {
        try {
          localStorage.removeItem('sa_history');
          localStorage.removeItem('sa_last_node');
        } catch (_) {}
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
    }

    if (!this.loadHistory()) {
      if (nodeParam && this.kb[nodeParam]) {
        this.goToNode(nodeParam, true);
      } else {
        this.goToNode('start', true);
      }
    } else {
      // Controlla se l'utente è appena tornato tramite il pulsante fluttuante
      let welcomeBackTimestamp = null;
      let focusedTimestamp = null;
      try {
        welcomeBackTimestamp = localStorage.getItem('radarino_welcome_back');
        focusedTimestamp = localStorage.getItem('radarino_was_focused');
        if (focusedTimestamp) localStorage.removeItem('radarino_was_focused');
        if (welcomeBackTimestamp) localStorage.removeItem('radarino_welcome_back');
      } catch (_) {}

      // Ripristino fluido della Focus Mode se l'utente ci si trovava prima del click e se è tornato entro 30 minuti (valido anche per il tasto Back del browser)
      if (focusedTimestamp) {
        if (Date.now() - parseInt(focusedTimestamp, 10) < 30 * 60 * 1000) {
          requestAnimationFrame(() => {
            this.enterFocusMode();
            setTimeout(() => this.scrollToBottom(), 100);
          });
        }
      }

      if (welcomeBackTimestamp) {
        // Se il ritorno è avvenuto da meno di 30 minuti
        if (Date.now() - parseInt(welcomeBackTimestamp, 10) < 30 * 60 * 1000) {
          setTimeout(() => {
            this.goToNode('bentornato');
          }, 600);
        }
      }
    }
    
    // NEW: Inactivity Proactivity setup
    this.resetInactivityTimer();
  },

  bindEvents() {
    if (this.inputEl && this.sendBtn) {
      this.inputEl.addEventListener('input', () => {
        this.resetInactivityTimer();
        const hasText = this.inputEl.value.trim().length > 0;
        this.sendBtn.disabled = !hasText;
        this.updateAuraState();
        this.updateAutocomplete();
        
        // Logica slide-down per nascondere le vecchie options durante la scrittura
        if (this.chipsArea) {
          if (hasText) {
            this.chipsArea.classList.add('is-hidden-typing');
          } else {
            this.chipsArea.classList.remove('is-hidden-typing');
          }
        }
        
        // Effetto pulse su ogni battitura
        if (this.aura && hasText) {
          this.aura.classList.add('is-pulsing');
          clearTimeout(this.pulseTimeout);
          this.pulseTimeout = setTimeout(() => {
            if (this.aura) this.aura.classList.remove('is-pulsing');
          }, 500);
        }
      });
      
      this.inputEl.addEventListener('focus', () => this.updateAuraState());
      this.inputEl.addEventListener('blur', () => this.updateAuraState());
      
      this.inputEl.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !this.sendBtn.disabled) {
          this.handleTextSubmit();
        }
      });
      
      this.sendBtn.addEventListener('click', () => {
        this.resetInactivityTimer();
        if (!this.sendBtn.disabled) {
          this.handleTextSubmit();
        }
      });
    }

    if (this.chatArea) {
      // Allow skipping typing animation
      this.chatArea.addEventListener('click', (e) => {
        this.resetInactivityTimer();
        if (this._isTypingEffect) {
          this._skipTyping = true;
        }
      });
    }

    // Intercetta click sui link di Radarino
    if (this.chatArea) {
      this.chatArea.addEventListener('click', (e) => {
        const shareLink = e.target.closest('a[data-action="share"]');
        if (shareLink) {
          e.preventDefault();
          this.triggerNativeShare();
          return;
        }

        const chatLink = e.target.closest('a[data-action="chat"]');
        if (chatLink) {
          e.preventDefault();
          const targetNode = chatLink.getAttribute('data-target');
          if (targetNode) {
            this.handleUserSelect({ label: chatLink.textContent.trim(), target: targetNode });
          }
          return;
        }

        const link = e.target.closest('a');
        if (link) {
          try {
            localStorage.setItem('radarino_active_link', Date.now().toString());
            if (this.isFocused) {
              localStorage.setItem('radarino_was_focused', Date.now().toString());
            }
          } catch (_) {}
          const href = link.getAttribute('href');
          if (href && href.startsWith('/#faq-')) {
            e.preventDefault();
            const targetFaq = href.split('#')[1];
            window.location.href = '/?faq=' + targetFaq;
          }
        }
      });
    }

    if (this.focusToggleBtn) {
      this.focusToggleBtn.addEventListener('click', () => this.toggleFocusMode());
    }

    if (this.resetBtn) {
      this.resetBtn.addEventListener('click', () => this.clearHistory());
    }

    if (this.autocompleteArea) {
      this.autocompleteArea.addEventListener('click', (e) => {
        const pill = e.target.closest('.sa-autocomplete-pill');
        if (pill) {
          e.preventDefault();
          const text = pill.textContent.trim();
          this.inputEl.value = text;
          this.sendBtn.disabled = false;
          this.handleTextSubmit();
          this.clearAutocomplete();
        }
      });
    }

    // Gestione pulsante indietro su mobile per uscire dalla focus mode
    window.addEventListener('popstate', (e) => {
      if (this.isFocused && e.state !== 'sa-focus') {
        this.exitFocusMode();
      }
    });

    // Chiusura Focus Mode con tasto Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isFocused) {
        this.exitFocusMode();
      }
    });

    // Risoluzione bug tastiera mobile (Visual Viewport API)
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this.handleViewportResize.bind(this));
      window.visualViewport.addEventListener('scroll', this.handleViewportResize.bind(this));
    }
  },

  handleViewportResize() {
    if (this.isFocused && this.container) {
      // Imposta l'altezza esatta della chat allo spazio visibile e fissa il top per evitare la banda nera (solo mobile)
      if (window.innerWidth <= 600) {
        this.container.style.height = window.visualViewport.height + 'px';
        this.container.style.top = Math.max(0, window.visualViewport.offsetTop) + 'px';
      } else {
        this.container.style.height = '';
        this.container.style.top = '';
      }
      
      // Assicura che l'input e l'ultimo messaggio siano visibili senza lag
      if (this.chatArea) {
        requestAnimationFrame(() => {
          const originalScroll = this.chatArea.style.scrollBehavior;
          this.chatArea.style.scrollBehavior = 'auto';
          this.chatArea.scrollTop = this.chatArea.scrollHeight;
          // Ripristino al frame successivo
          requestAnimationFrame(() => {
            this.chatArea.style.scrollBehavior = originalScroll;
          });
        });
      }
    }
  },

  toggleFocusMode() {
    if (this.isFocused) {
      this.exitFocusMode();
    } else {
      this.enterFocusMode();
    }
  },

  enterFocusMode() {
    if (!this.container) return;
    this.isFocused = true;
    this.container.classList.add('is-focused');
    document.body.classList.add('sa-focus-active'); // Aggiunge classe al body
    
    // Inizializza altezza con VisualViewport se disponibile (solo mobile)
    if (window.visualViewport && window.innerWidth <= 600) {
      this.container.style.height = window.visualViewport.height + 'px';
      this.container.style.top = Math.max(0, window.visualViewport.offsetTop) + 'px';
    } else {
      this.container.style.height = '';
      this.container.style.top = '';
    }

    // Crea o mostra il backdrop per Desktop
    if (!this.backdrop) {
      this.backdrop = document.createElement('div');
      this.backdrop.className = 'sa-desktop-backdrop';
      this.container.parentNode.insertBefore(this.backdrop, this.container);
      
      // Chiudi se si clicca fuori
      this.backdrop.addEventListener('click', () => {
        this.exitFocusMode();
      });
    }
    this.backdrop.classList.add('is-active');

    // Cambia icona in collapse
    if (this.focusToggleBtn) {
      const expandIcon = this.focusToggleBtn.querySelector('.sa-icon-expand');
      const collapseIcon = this.focusToggleBtn.querySelector('.sa-icon-collapse');
      if (expandIcon) expandIcon.style.display = 'none';
      if (collapseIcon) collapseIcon.style.display = 'block';
    }

    // Aggiungi stato alla history per intercettare il tasto indietro
    history.pushState('sa-focus', '', location.pathname + location.search + location.hash);
  },

  exitFocusMode() {
    if (!this.container) return;
    this.isFocused = false;
    this.container.classList.remove('is-focused');
    document.body.classList.remove('sa-focus-active'); // Rimuove classe dal body
    this.container.style.height = ''; // Resetta altezza
    this.container.style.top = ''; // Resetta top
    
    // Cambia icona in expand
    if (this.focusToggleBtn) {
      const expandIcon = this.focusToggleBtn.querySelector('.sa-icon-expand');
      const collapseIcon = this.focusToggleBtn.querySelector('.sa-icon-collapse');
      if (expandIcon) expandIcon.style.display = 'block';
      if (collapseIcon) collapseIcon.style.display = 'none';
    }

    // Nascondi backdrop
    if (this.backdrop) {
      this.backdrop.classList.remove('is-active');
    }

    // Se stiamo uscendo manualmente dal bottone e lo stato è ancora sa-focus, torniamo indietro
    if (history.state === 'sa-focus') {
      history.back();
    }
  },

  vibrate() {
    if (navigator.vibrate) {
      try { navigator.vibrate(10); } catch (e) {}
    }
  },

  updateAuraState() {
    if (!this.aura) return;
    const userIsTyping = this.inputEl && document.activeElement === this.inputEl && this.inputEl.value.trim().length > 0;
    
    // Check if the chat container is actually visible/in viewport
    const isVisible = this.container && this.container.offsetWidth > 0 && this.container.offsetHeight > 0 && !this.container.classList.contains('sa-is-hidden-viewport');
    
    if (isVisible && (this.isTyping || userIsTyping)) {
      this.aura.classList.add('is-active');
      this.aura.classList.remove('is-idle-paused');
    } else {
      this.aura.classList.remove('is-active');
      // If not visible, pause animations to save battery
      if (!isVisible) {
         this.aura.classList.add('is-idle-paused');
      } else {
         this.aura.classList.remove('is-idle-paused');
      }
    }
  },

  getDynamicGreeting() {
    const now = new Date();
    const hour = now.getHours();
    const day = now.getDate();
    const month = now.getMonth() + 1; // 1-12
    const dayOfWeek = now.getDay(); // 0 = Sunday, 6 = Saturday
    
    // Festività (priorità altissima)
    if (day === 25 && month === 12) return "Buon Natale! 🎄 Anche oggi i prezzi non vanno in vacanza!";
    if (day === 1 && month === 1) return "Buon Anno! 🎉 Spero tu non debba fare benzina oggi!";
    if (day === 15 && month === 8) return "Buon Ferragosto! 🍉 Fa caldissimo per cercare distributori, vero?";
    if (day === 1 && month === 5) return "Buon Primo Maggio! 🛠️";
    if (day === 31 && month === 10) return "Dolcetto o scherzetto? 🎃 (Nessuno scherzo sui prezzi, promesso!)";
    
    // Weekend (priorità media, solo se non è festività)
    if (dayOfWeek === 6 || dayOfWeek === 0) {
        const weekendVariants = [
            "Buon weekend! Pronti per un bel giro in Sicilia? 🚗",
            "Un sereno fine settimana! Hai già fatto il pieno? ☀️",
            "Weekend di relax? Occhio sempre ai prezzi! 📉"
        ];
        return weekendVariants[Math.floor(Math.random() * weekendVariants.length)];
    }
    
    // Feriali (priorità normale)
    const morningVariants = ["Buongiorno presto! ☕ Già in piedi?", "Alba e motori! 🌅"];
    const breakfastVariants = ["Buongiorno! Perfetto, i dati sono freschissimi 📊", "Buona giornata! Caffè e via? ☕"];
    const lunchVariants = ["Buon pranzo! 🍝", "Pausa pranzo? Ottimo momento per controllare i prezzi! 🍽️"];
    const afternoonVariants = ["Buon pomeriggio! ☕", "Tutto bene questo pomeriggio? ☀️"];
    const eveningVariants = ["Buonasera! 🌆", "Buonasera! Rientro a casa? 🚗"];
    const nightVariants = ["Ammazza, le ore piccole! 🌙", "Ancora sveglio? 🦉"];

    if (hour < 5) return nightVariants[Math.floor(Math.random() * nightVariants.length)];
    if (hour < 7) return morningVariants[Math.floor(Math.random() * morningVariants.length)];
    if (hour < 12) return breakfastVariants[Math.floor(Math.random() * breakfastVariants.length)];
    if (hour < 14) return lunchVariants[Math.floor(Math.random() * lunchVariants.length)];
    if (hour < 18) return afternoonVariants[Math.floor(Math.random() * afternoonVariants.length)];
    if (hour < 21) return eveningVariants[Math.floor(Math.random() * eveningVariants.length)];
    return "Buona serata! 🌃 Un pieno prima di dormire?";
  },

  resetInactivityTimer() {
    if (this.hasShownProTip) return;
    if (this.inactivityTimer) clearTimeout(this.inactivityTimer);
    
    this.inactivityTimer = setTimeout(() => {
        if (this.lastNodeId === 'start' && !this.hasShownProTip) {
            this.showProTip();
        }
    }, 45000);
  },

  showProTip() {
      this.hasShownProTip = true;
      
      const tips = [
          "Psst... 🤫 Vedo che stai esplorando. Sapevi che non devi per forza usare i pulsanti? Prova a scrivermi semplicemente il nome della tua città (es. 'Catania') qui sotto! 🎯",
          "Un piccolo consiglio: se cerchi un Comune specifico, digitalo direttamente nella chat per vederne subito i prezzi! 🚗💨",
          "Psst... Hai provato a scrivermi 'Come calcolate le medie'? Prova, ti spiegherò tutto! 🤓",
          "Curiosità: se vuoi sapere perché scartiamo le stazioni troppo care, prova a chiedermi 'perché filtrate i prezzi?' 💡"
      ];
      
      let usedTips = [];
      try {
          const stored = localStorage.getItem('radarino_used_protips');
          if (stored) usedTips = JSON.parse(stored);
      } catch(e) {}
      
      let availableTips = tips.filter(t => !usedTips.includes(t));
      if (availableTips.length === 0) {
          usedTips = [];
          availableTips = tips;
      }
      
      const tip = availableTips[Math.floor(Math.random() * availableTips.length)];
      usedTips.push(tip);
      try { localStorage.setItem('radarino_used_protips', JSON.stringify(usedTips)); } catch(e) {}
      
      this.isTyping = true;
      this.updateAuraState();
      const typingId = this.addTypingIndicator();
      
      setTimeout(async () => {
          this.removeMessage(typingId);
          await this.showBotMessage(tip);
          this.scrollToBottom();
          this.isTyping = false;
          this.updateAuraState();
      }, 1000);
  },

  getRandomUnknown() {
    const variants = [
      "Hmm, non ho capito... ma non ti preoccupare! Prova a riformulare o scegli un argomento qui sotto 👇",
      "Ops, questa è fuori dal mio radar (che ironia 🛰️). Prova con parole diverse?",
      "Questa me la segno per il team! 📝 Nel frattempo posso aiutarti su questi argomenti:",
      "Non sono una vera intelligenza artificiale, solo un bot molto zelante! 😅 Scegli un argomento o riformula:",
      "Accidenti, su questo non sono preparato. Puoi usare parole più semplici o scegliere un'opzione veloce:"
    ];
    return variants[Math.floor(Math.random() * variants.length)];
  },

  getRandomTransition() {
    // 50% chance of transition text
    if (Math.random() > 0.5) return "";
    const variants = ["Bella domanda! ", "Ah, interessante! ", "Ottima scelta! ", "Certamente! "];
    return variants[Math.floor(Math.random() * variants.length)];
  },

  getRandomFunFact() {
    const facts = [
      "Lo sapevi? In Sicilia ci sono alcune delle raffinerie più grandi d'Europa (come quella di Priolo), eppure paghiamo il carburante quasi come al nord! Un vero mistero... 🏝️",
      "Molti non sanno che le Pompe Bianche (i distributori senza un marchio famoso) vendono spesso carburante proveniente *esattamente* dalle stesse raffinerie dei colossi mondiali. Stessa benzina, prezzo diverso! 🤫",
      "Sai qual è il momento migliore per fare benzina? Statisticamente, i prezzi tendono a salire leggermente di venerdì in vista dei weekend. Se puoi, fai il pieno di martedì o mercoledì! 📅",
      "Sapevi che in Italia circa il 60% del prezzo che paghi alla pompa non è per la benzina in sé, ma se ne va in Accise e IVA? Radar Benzina ti aiuta a combattere su quel restante 40%! 💸",
      "Il colore della benzina 'verde' in realtà... è finto! Viene aggiunta una tintura colorata appositamente in raffineria per distinguerla visivamente dal gasolio e prevenire errori fatali. 🟢",
      "Il Diesel in inverno cambia 'ricetta'! I distributori iniziano a erogare gasolio invernale, che contiene speciali additivi per evitare che la paraffina si congeli bloccando il motore. ❄️",
      "Ti sei mai chiesto quanto pesa la benzina? A differenza dell'acqua, un litro di benzina pesa solo circa 740 grammi. Un pieno da 50 litri pesa 'solo' 37 kg! ⚖️",
      "Sapevi che la 'Benzina 100 Ottani' non è magicamente più potente di quella normale? Resiste solo meglio alla compressione del motore, ed è utile quasi solo per le auto sportive ad alte prestazioni! 🏎️",
      "La spia della riserva non significa che sei a secco! Solitamente, quando si accende, hai ancora tra il 10% e il 15% del serbatoio a disposizione (circa 5-8 litri). Ma meglio non sfidare la sorte! ⛽",
      "In Italia la differenza di prezzo tra Self-Service e Servito è una delle più alte d'Europa, superando a volte i 20 centesimi al litro. Un pieno 'Servito' può costarti 10€ in più! 💶",
      "Sai perché il GPL costa così poco? Oltre al costo industriale inferiore, beneficia di accise molto più basse perché è considerato un carburante a minore impatto ambientale. 🍃",
      "Sapevi che la parola 'Gasolio' deriva dall'inglese 'gas-oil'? Nell'800 era l'olio usato per produrre il gas per illuminare le strade, molto prima di finire nei motori dei nostri SUV! 💡",
      "A differenza della benzina e del gasolio che si misurano in litri, il Metano per auto si misura in Chilogrammi (Kg)! Ecco perché al distributore i conti sembrano sempre un po' strani. ⚖️",
      "Il Badge d'Oro 'WINNER' 🏆 non si compra. Viene assegnato dal mio algoritmo ogni giorno in modo del tutto meritocratico: se un distributore aumenta il prezzo anche solo di un millesimo, perde il badge!",
      "Il nostro algoritmo analizza ogni singolo giorno oltre 5.000 prezzi in tutta la Sicilia. Se un gestore si sbaglia a scrivere (es. 0,18€ invece di 1,80€), lo intercettiamo subito prima che inquini le medie! 🕵️‍♂️",
      "L'intero sito è 'Serverless'. Cosa significa? Che non teniamo nessun server acceso giorno e notte: il codice si sveglia una volta al giorno, prepara i prezzi in pochi minuti e torna a dormire. Zero spreco di energia! ⚡<br><br><a href='/articoli/architettura-serverless-zero-costi.html' class='sa-link'>Leggi l'articolo</a>",
      "Ti sei mai chiesto come calcolo le distanze dal tuo GPS ai distributori? Uso la formula dell'Haversine: un'equazione matematica che tiene conto perfino della curvatura del pianeta Terra! 🌍",
      "Se spendi 50 € a settimana di carburante e scegli sempre il distributore più conveniente, in un anno puoi risparmiare più di 100 €. Una bella cena di pesce offerta da me! 🍽️",
      "Sapevi che da noi non dovrai mai risolvere quei noiosissimi Captcha coi semafori? Il motivo è semplice: niente login, niente account, niente iscrizioni... quindi non c'è nessuna porta da sorvegliare! 🛡️",
      "Sapevi che puoi sbirciare dentro i miei circuiti? Radar Benzina è open source: tutto il codice è pubblico, con licenza MIT. Chiunque può controllare che i conti tornino! 💻<br><br><a href='https://github.com/collabwithglab-rgb/radar-benzina' class='sa-link' target='_blank'>Guarda il codice su GitHub</a>",
      "Lo sapevi? Radar Benzina è nato come una semplice email del mattino, molto prima di avere un sito. A dicembre 2026 quella newsletter è andata in pensione, ma i prezzi li trovi ancora tutti qui! 📭<br><br><a href='/articoli/addio-newsletter.html' class='sa-link'>Leggi l'articolo</a>",
      "Sapevi che l'interfaccia di Radar Benzina è stata progettata seguendo le stesse logiche di usabilità dei sistemi operativi degli smartphone? Bottoni grandi, zero ingombri e facile da usare guidando! (Ma accosta prima! 😉) 📱",
      "Il record assoluto di pazienza del nostro motore di ricerca? Qualcuno ha cercato 'gazolyio' e il mio algoritmo, sudando freddo, ha capito lo stesso e gli ha mostrato il Gasolio! 😂",
      "Dietro le quinte: quando vedi apparire un messaggio animato nel banner di Radarino, non c'è nessun server che invia i dati lentamente. È un'animazione JavaScript locale che simula la mia digitazione istantanea! ⌨️<br><br><a href='/articoli/come-funziona-radarino.html' class='sa-link'>Leggi l'articolo</a>",
      "Sapevi che il mio 'cervello' digitale pesa meno di un'immagine di WhatsApp? Rispondo in meno di 2 millisecondi sfruttando solo la potenza del tuo dispositivo, senza inviare nulla a server esterni! 🧠<br><br><a href='/articoli/come-funziona-radarino.html' class='sa-link'>Leggi l'articolo</a>",
      "Ti svelo un segreto: durante il mio sviluppo, il MacBook usato per i test è arrivato a toccare i 114 gradi di temperatura elaborando i dati! Per fortuna non ha preso fuoco. 🔥💻",
      "Il record di errore umano? Una volta un gestore ha inserito per sbaglio il prezzo della benzina a 18€ al litro sul portale del Ministero! L'ho scartato all'istante facendomi una grossa risata. 💸",
      "Se scrivi 'Voglio andare a Palermo' in chat, io non mi limito a risponderti, ma ti 'teletrasporto' istantaneamente sulla mappa con i distributori già filtrati. Prova la magia! 🚀"
    ];
    
    if (window.RadarinoData && window.RadarinoData.patches) {
      window.RadarinoData.patches.forEach(patch => {
        const msg = patch.radarino_msg 
            ? `<strong>Aggiornamento ${patch.version}:</strong><br>${patch.radarino_msg}<br><br><span style="font-size:0.9em; opacity:0.8;">Vuoi i dettagli da nerd? 👇</span>` 
            : `Dai un'occhiata all'aggiornamento del ${patch.date_display}: "${patch.title}"!`;
        const text = `🔧 PATCH NOTE: <br><br>${msg}<br><br><a href="/blog.html#${patch.id}" class="sa-link sa-btn-patch" style="display:inline-block; margin-top:8px; padding:6px 12px; background:var(--card-hover); border:1px solid var(--card-border); border-radius:12px; text-decoration:none; color:var(--text); font-weight:500;">Leggi la patch</a>`;
        facts.push(text);
      });
    }
    
    let usedFacts = [];
    try {
      const stored = sessionStorage.getItem('radarino_used_facts');
      if (stored) usedFacts = JSON.parse(stored);
    } catch(e) {}
    
    let availableFacts = facts.filter(f => !usedFacts.includes(f));
    
    if (availableFacts.length === 0) {
      // Tutte le chicche sono state viste in questa sessione. Resettiamo.
      usedFacts = [];
      availableFacts = facts;
    }
    
    const fact = availableFacts[Math.floor(Math.random() * availableFacts.length)];
    usedFacts.push(fact);
    
    try {
      sessionStorage.setItem('radarino_used_facts', JSON.stringify(usedFacts));
    } catch(e) {}
    
    return fact;
  },

  clearAutocomplete() {
    if (this.autocompleteArea) {
      this.autocompleteArea.classList.remove("is-active");
      this.autocompleteArea.innerHTML = "";
    }
    if (this.inputEl && this.inputEl.parentElement) {
      this.inputEl.parentElement.classList.remove("has-autocomplete");
    }
    if (this.chipsArea) {
      this.chipsArea.classList.remove("is-hidden-typing");
    }
  },

  updateAutocomplete() {
    if (!this.autocompleteArea) return;
    const text = this.inputEl.value.trim().toLowerCase();
    
    if (text.length < 2) {
      this.clearAutocomplete();
      return;
    }

    const cleanLower = text.replace(/[^\w\sàèéìòù]/g, "");
    const tokens = cleanLower.split(/\s+/).filter(t => t.length >= 2);
    
    if (tokens.length === 0) {
      this.clearAutocomplete();
      return;
    }

    let suggestions = [];
    
    // Raccoglie i pattern migliori
    for (const intent of this.intents) {
      for (const pattern of intent.patterns) {
        // Ignora pattern di una o due lettere (troppo generici, es. "ai", "yo"), ma accetta dai 3 caratteri in su (es. "bug", "gps")
        if (pattern.length < 3) continue;
        
        let matchScore = 0;
        
        if (pattern.startsWith(cleanLower)) {
            matchScore += 10;
        } else if (pattern.includes(cleanLower)) {
            matchScore += 5;
        }
        
        for (const token of tokens) {
            if (pattern.includes(token)) {
                matchScore += 2;
            }
        }
        
        if (matchScore > 0) {
            suggestions.push({ text: pattern, score: matchScore });
        }
      }
    }
    
    // Ordina per score, prende i primi 3 unici e formatta (capitalize)
    suggestions.sort((a, b) => b.score - a.score);
    
    const uniqueSuggestions = [];
    const seen = new Set();
    
    for (const s of suggestions) {
        if (!seen.has(s.text)) {
            seen.add(s.text);
            uniqueSuggestions.push(s.text);
            if (uniqueSuggestions.length >= 3) break;
        }
    }
    
    if (uniqueSuggestions.length === 0) {
        this.clearAutocomplete();
        return;
    }
    
    // Ottimizzazione Anti-Sfarfallio (Anti-Jitter)
    // Se le nuove pillole sono identiche a quelle già a schermo, non distruggiamo il DOM.
    // Questo evita che le animazioni CSS ripartano da zero ad ogni singola lettera digitata!
    const currentTexts = Array.from(this.autocompleteArea.children).map(p => p.textContent.toLowerCase());
    const isIdentical = currentTexts.length === uniqueSuggestions.length &&
                        currentTexts.every((val, index) => val === uniqueSuggestions[index].toLowerCase());
                        
    if (isIdentical && this.autocompleteArea.classList.contains("is-active")) {
        return; 
    }
    
    this.autocompleteArea.innerHTML = "";
    
    uniqueSuggestions.forEach((sug, index) => {
        const pill = document.createElement("div");
        pill.className = "sa-autocomplete-pill";
        // Capitalize first letter
        pill.textContent = sug.charAt(0).toUpperCase() + sug.slice(1);
        pill.style.animationDelay = `${index * 0.05}s`;
        this.autocompleteArea.appendChild(pill);
    });
    
    this.autocompleteArea.classList.add("is-active");
    if (this.inputEl && this.inputEl.parentElement) {
      this.inputEl.parentElement.classList.add("has-autocomplete");
    }
  },

  handleTextSubmit() {
    if (this.isTyping) return;
    const text = this.inputEl.value.trim();
    if (!text) return;
    
    this.vibrate();
    
    // Pulisce i suggerimenti se presenti
    this.clearAutocomplete();
    
    // 1. Inserisci il messaggio utente
    this.addUserMessage(text);
    
    // Reset input
    this.inputEl.value = '';
    this.sendBtn.disabled = true;
    
    // NEW: Sentiment Analysis (Frustration Detection)
    const alphaChars = text.replace(/[^a-zA-Z]/g, '');
    const upperChars = text.replace(/[^A-Z]/g, '');
    const isScreaming = alphaChars.length > 5 && (upperChars.length / alphaChars.length) > 0.7;
    const isPissed = text.includes('!!!') || text.includes('?!?') || /\b(non riesco|aiuto|bloccato|sbagliat|non capisco|basta|assurdo)\b/i.test(text);

    // Chi chiede della vecchia newsletter ("non riesco a disiscrivermi", "basta email") merita la risposta, non un generico "calmati"
    const isAboutNewsletter = /(newsletter|iscri[vz]|\be-?mail\b|\bmail\b)/i.test(text);

    if ((isScreaming || isPissed) && !isAboutNewsletter) {
        this.kb['calm_down_dynamic'] = {
            botMsg: "Ehi, percepisco un po' di frustrazione dal tuo messaggio! 😥 Fai un respiro profondo. Sono solo un piccolo bot, ma sono qui apposta per aiutarti a risolvere il problema nel modo più veloce possibile.",
            options: [
                { label: "🚨 Voglio segnalare un problema", target: "feedback" },
                { label: "🫂 Scusa, aiutami a usare il sito", target: "help" },
                { label: "🏠 Ricominciamo da capo", target: "start" }
            ]
        };
        return this.goToNode('calm_down_dynamic', false, text);
    }
    
    // 2. Analizza il testo per trovare l'intento migliore
    let targetNode = this.analyzeText(text);
    
    // 3. Estrazione Entità (Città/Province Siciliane) - Effetto WOW
    // Evitiamo di reindirizzare se l'utente sta segnalando un bug (feedback) o se il bot è bloccato (escalation)
    if (targetNode !== 'feedback' && targetNode !== 'escalation') {
      // Includiamo tutti i comuni siciliani per attivare l'Effetto WOW ovunque
      const allComuni = ["Acate", "Aci Bonaccorsi", "Aci Castello", "Aci Catena", "Aci sant'Antonio", "Acireale", "Acquedolci", "Adrano", "Agira", "Agrigento", "Aidone", "Alcamo", "Alcara Li Fusi", "Alessandria della Rocca", "Alia", "Alimena", "Aliminusa", "Altavilla Milicia", "Altofonte", "Alì", "Aragona", "Assoro", "Augusta", "Avola", "Bagheria", "Balestrate", "Barcellona Pozzo di Gotto", "Barrafranca", "Baucina", "Belmonte Mezzagno", "Belpasso", "Biancavilla", "Bisacquino", "Bolognetta", "Borgetto", "Brolo", "Bronte", "Buccheri", "Burgio", "Buscemi", "Buseto Palizzolo", "Butera", "Caccamo", "Calatabiano", "Calatafimi-Segesta", "Caltabellotta", "Caltagirone", "Caltanissetta", "Caltavuturo", "Camastra", "Cammarata", "Campobello di Licata", "Campobello di Mazara", "Campofelice di Roccella", "Campofiorito", "Campofranco", "Camporeale", "Camporotondo Etneo", "Canicattini Bagni", "Capaci", "Capizzi", "Capo d'Orlando", "Capri Leone", "Carini", "Carlentini", "Caronia", "Cassaro", "Castel di Iudica", "Castelbuono", "Casteldaccia", "Castell'Umberto", "Castellammare del Golfo", "Castellana Sicula", "Castelvetrano", "Castiglione di Sicilia", "Castronovo di Sicilia", "Castroreale", "Catania", "Catenanuova", "Cefalà Diana", "Cefalù", "Cerda", "Cesarò", "Chiaramonte Gulfi", "Chiusa Sclafani", "Cinisi", "Collesano", "Comiso", "Corleone", "Custonaci", "Delia", "Enna", "Erice", "Falcone", "Favignana", "Ferla", "Ficarra", "Fiumedinisi", "Fiumefreddo di Sicilia", "Floresta", "Floridia", "Forza d'Agrò", "Francofonte", "Furci Siculo", "Furnari", "Gaggi", "Gagliano Castelferrato", "Galati Mamertino", "Gangi", "Gela", "Geraci Siculo", "Giardinello", "Giardini-Naxos", "Giarratana", "Giarre", "Gibellina", "Gioiosa Marea", "Giuliana", "Grammichele", "Gratteri", "Gravina di Catania", "Grotte", "Isola Delle Femmine", "Ispica", "Joppolo Giancaxio", "Lascari", "Lentini", "Leonforte", "Lercara Friddi", "Letojanni", "Licata", "Licodia Eubea", "Linguaglossa", "Longi", "Lucca Sicula", "Maletto", "Maniace", "Marianopoli", "Marsala", "Mascali", "Mascalucia", "Mazara del Vallo", "Mazzarino", "Mazzarrone", "Melilli", "Menfi", "Merì", "Messina", "Mezzojuso", "Milazzo", "Milena", "Militello in Val di Catania", "Milo", "Mineo", "Mirabella Imbaccari", "Mirto", "Misiliscemi", "Misilmeri", "Misterbianco", "Mistretta", "Modica", "Moio Alcantara", "Monforte San Giorgio", "Mongiuffi Melia", "Monreale", "Montagnareale", "Montalbano Elicona", "Montallegro", "Montedoro", "Montelepre", "Montemaggiore Belsito", "Monterosso Almo", "Montevago", "Motta Camastra", "Motta sant'Anastasia", "Mussomeli", "Naro", "Naso", "Nicolosi", "Nicosia", "Niscemi", "Nissoria", "Nizza di Sicilia", "Noto", "Pace del Mela", "Paceco", "Pachino", "Pagliara", "Palagonia", "Palazzo Adriano", "Palazzolo Acreide", "Palermo", "Palma di Montechiaro", "Partanna", "Partinico", "Paternò", "Patti", "Pedara", "Petralia Soprana", "Petralia Sottana", "Petrosino", "Pettineo", "Piana Degli Albanesi", "Piazza Armerina", "Piedimonte Etneo", "Pietraperzia", "Piraino", "Poggioreale", "Pollina", "Porto Empedocle", "Portopalo di Capo Passero", "Pozzallo", "Priolo Gargallo", "Prizzi", "Raccuja", "Raddusa", "Raffadali", "Ragusa", "Ramacca", "Randazzo", "Ravanusa", "Realmonte", "Regalbuto", "Resuttano", "Ribera", "Riesi", "Riposto", "Roccalumera", "Roccapalumba", "Rometta", "Rosolini", "Salemi", "Sambuca di Sicilia", "San Biagio Platani", "San Cataldo", "San Cipirello", "San Filippo del Mela", "San Fratello", "San Giovanni Gemini", "San Giovanni La Punta", "San Giuseppe Jato", "San Gregorio di Catania", "San Mauro Castelverde", "San Michele di Ganzaria", "San Pier Niceto", "San Piero Patti", "San Pietro Clarenza", "San Vito Lo Capo", "Sant'Agata di militello", "Sant'Agata li battiati", "Sant'Alessio siculo", "Sant'Alfio", "Sant'Angelo di brolo", "Santa Caterina Villarmosa", "Santa Cristina Gela", "Santa Croce Camerina", "Santa Domenica Vittoria", "Santa Flavia", "Santa Lucia del Mela", "Santa Margherita di Belice", "Santa Maria di Licodia", "Santa Ninfa", "Santa Teresa di Riva", "Santa Venerina", "Santo Stefano Quisquina", "Santo Stefano di Camastra", "Scaletta Zanclea", "Sciacca", "Sciara", "Scicli", "Scillato", "Scordia", "Serradifalco", "Siculiana", "Sinagra", "Siracusa", "Solarino", "Sommatino", "Sortino", "Spadafora", "Sutera", "Taormina", "Terme Vigliatore", "Termini Imerese", "Terrasini", "Torregrotta", "Torrenova", "Torretta", "Tortorici", "Trabia", "Trapani", "Trappeto", "Trecastagni", "Tremestieri Etneo", "Troina", "Tusa", "Ucria", "Valderice", "Valguarnera Caropepe", "Vallelunga Pratameno", "Valverde", "Venetico", "Viagrande", "Villabate", "Villafranca Tirrena", "Villarosa", "Vita", "Vittoria", "Vizzini", "Zafferana Etnea"];
      
      const lowerText = text.toLowerCase();
      const normalizedText = lowerText.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[']/g, ' ');
      
      let detectedCity = null;
      let cityCapitalized = null;
      
      // Ordiniamo per lunghezza decrescente per evitare che "Gela" venga matchato prima di "Santa Cristina Gela"
      const sortedComuni = [...allComuni].sort((a, b) => b.length - a.length);
      
      for (const city of sortedComuni) {
        // Usa boundary per non matchare "enna" dentro "penna" o "antenna"
        const normalizedCity = city.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[']/g, ' ');
        if (new RegExp(`\\b${normalizedCity}\\b`).test(normalizedText)) {
          detectedCity = normalizedCity;
          cityCapitalized = city;
          break;
        }
      }
      
      if (detectedCity) {
        const wordCount = text.trim().split(/\s+/).length;
        const nlpFoundStrongIntent = (targetNode !== 'unknown' && targetNode !== 'escalation' && targetNode !== 'did_you_mean_dynamic' && targetNode !== 'disambiguation_dynamic');
        
        // Se l'utente ha scritto una frase lunga E l'NLP ha capito perfettamente cosa vuole, 
        // diamo priorità all'NLP annullando il redirect geografico.
        if (wordCount > 3 && nlpFoundStrongIntent) {
            detectedCity = null; // Annulla il WOW effect e lascia proseguire verso targetNode
        } else {
            // NEW: "Graceful Disambiguation" (Risoluzione Negazione Cieca)
            const hasNegativeContext = /\b(non|mai|errore|sbagliat[oiea]|problema|bug|assurdo|chius[oiea]|fint[oiea]|invece|fals[oiea]|manca|car[oiea]|alti|altissim[oiea])\b/i.test(normalizedText);

            if (hasNegativeContext) {
                this.kb['city_disambiguation_dynamic'] = {
                    botMsg: `Ops! Ho letto <strong>${cityCapitalized}</strong>, ma dal tono non sono sicurissimo di aver capito bene... 😅<br><br>Vuoi che ti porti sulla mappa per vedere i prezzi, o hai riscontrato un problema in zona?`,
                    options: [
                        { label: `🗺️ Portami alla Mappa`, target: `/?q=${encodeURIComponent(cityCapitalized)}` },
                        { label: `🚨 Segnala un problema`, target: `feedback` },
                        { label: `🔙 Ricominciamo da capo`, target: `start` }
                    ]
                };
                return this.goToNode('city_disambiguation_dynamic', false, text);
            }

            this.isTyping = true;
            this.updateAuraState();
            const typingId = this.addTypingIndicator();
            
            // NEW: Fetch data dynamically for the chat to avoid abrupt redirect
            fetch('/sicilia_completa.json')
              .then(res => res.json())
              .then(async data => {
                 this.removeMessage(typingId);
                 this.isTyping = false;
                 this.updateAuraState();
                 
                 const list = (data && Array.isArray(data.stazioni)) ? data.stazioni : (Array.isArray(data) ? data : []);
                 if (list.length > 0) {
                     let fuelPref = 'benzina';
                     if (/\b(diesel|gasolio|nafta)\b/i.test(normalizedText)) fuelPref = 'gasolio';

                     const targetCity = cityCapitalized.toUpperCase();
                     const stations = list.filter(s =>
                         String(s.comune || '').toUpperCase() === targetCity &&
                         s.carburante === fuelPref &&
                         !s.incerto
                     ).sort((a, b) => a.prezzo - b.prezzo);

                     if (stations.length > 0) {
                         const top = stations[0];
                         const safeEsc = typeof esc === 'function' ? esc : (v) => String(v || '');
                         const rawAddr = String(top.indirizzo || '').split('-')[0].split(',')[0].toLowerCase().replace(/(^|\s)\S/g, l => l.toUpperCase());
                         const safeAddr = safeEsc(rawAddr || 'Indirizzo N/D');
                         const safeBrand = safeEsc(top.bandiera || 'Distributore');
                         const fmtPrezzo = typeof prezzoTesto === 'function' ? prezzoTesto(top.prezzo) : Number(top.prezzo).toFixed(3);
                         let msg = `A <strong>${safeEsc(cityCapitalized)}</strong> il prezzo migliore per il <strong>${fuelPref}</strong> in questo momento è <strong>${fmtPrezzo}€</strong> presso <strong>${safeBrand}</strong> (${safeAddr}).<br><br>Vuoi che ti apra la mappa per andarci?`;

                         this.kb['city_wow_dynamic'] = {
                             botMsg: msg,
                             options: [
                                 { label: `🗺️ Apri mappa di ${cityCapitalized}`, target: `/?q=${encodeURIComponent(cityCapitalized)}` },
                                 { label: `🔙 Chiedi altro`, target: `start` }
                             ]
                         };
                         // isFirst=true skips the typing delay, as we already waited for fetch
                         this.goToNode('city_wow_dynamic', true, text);
                     } else {
                         // Fallback se la città non ha risultati puliti per quel carburante
                         this.isTyping = true;
                         await this.showBotMessage(`Ottima scelta! Ti porto subito a vedere i distributori di <strong>${esc(cityCapitalized)}</strong>... 🚗💨`);
                         setTimeout(() => { window.location.href = `/?q=${encodeURIComponent(cityCapitalized)}`; }, 1800);
                     }
                 } else {
                     throw new Error('Empty or invalid JSON');
                 }
              })
              .catch(async err => {
                 // Fallback on network error
                 this.removeMessage(typingId);
                 this.isTyping = true;
                 await this.showBotMessage(`Ottima scelta! Ti porto subito a vedere i distributori di <strong>${esc(cityCapitalized)}</strong>... 🚗💨`);
                 setTimeout(() => { window.location.href = `/?q=${encodeURIComponent(cityCapitalized)}`; }, 1800);
                 this.isTyping = false;
                 this.updateAuraState();
              });
            
            // Interrompe l'elaborazione normale per dare precedenza al redirect asincrono
            return;
        }
      }
    }
    
    // 4. Vai al nodo target (passiamo text se è un feedback per precompilare)
    this.goToNode(targetNode, false, text);
  },

  /**
   * Distanza di Levenshtein base per tolleranza refusi (typos)
   */
  levenshtein(a, b) {
    if (a.length === 0) return b.length;
    if (b.length === 0) return a.length;
    let matrix = [];
    for (let i = 0; i <= b.length; i++) { matrix[i] = [i]; }
    for (let j = 0; j <= a.length; j++) { matrix[0][j] = j; }
    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i-1) == a.charAt(j-1)) {
          matrix[i][j] = matrix[i-1][j-1];
        } else {
          matrix[i][j] = Math.min(matrix[i-1][j-1] + 1, Math.min(matrix[i][j-1] + 1, matrix[i-1][j] + 1));
        }
      }
    }
    return matrix[b.length][a.length];
  },

  /**
   * Sistema di NLP a Scoring e fuzzy matching
   */
  analyzeText(text) {
    let lower = text.toLowerCase().trim();
    if (!lower) return 'unknown';

    // NEW: Lemmatizzazione e Normalizzazione Semantica (Synonyms)
    const synonyms = {
        'prezzo': ['costo', 'tariffa', 'pagare', 'caro', 'costa', 'soldi', 'euro', 'pagato'],
        'benzina': ['verde', 'senza piombo', 'super'],
        'diesel': ['gasolio', 'nafta'],
        'vicino': ['attorno', 'zona', 'pressi', 'dintorni', 'qui'],
        'problema': ['bug', 'errore', 'sbagliato', 'falso', 'rotto']
    };
    
    for (const [baseWord, variants] of Object.entries(synonyms)) {
        for (const variant of variants) {
            // Sostituisce la variante con la parola base, usando i boundaries \b
            const regex = new RegExp(`\\b${variant}\\b`, 'g');
            lower = lower.replace(regex, baseWord);
        }
    }


    // NEW: Context-Awareness Avanzata (Memoria a breve termine con ContextStack)
    const continuityWords = /\b(invece|e|riguardo|passando a|l'altro|l altra|l altro|in più)\b/i;
    if (continuityWords.test(lower) && this.contextStack && this.contextStack.length > 0) {
        const cleanInput = lower.replace(/[^\w\sàèéìòù]/g, '').trim();
        const inputTokens = cleanInput.split(/\s+/);
        
        // Cerca all'indietro nello stack (dall'ultimo nodo al più vecchio)
        for (let i = this.contextStack.length - 1; i >= 0; i--) {
            const pastNode = this.kb[this.contextStack[i]];
            if (pastNode && pastNode.options) {
                for (const opt of pastNode.options) {
                    const optLabelClean = opt.label.toLowerCase().replace(/[^\w\sàèéìòù]/g, '');
                    
                    // Match diretto parola chiave
                    if (cleanInput.includes(optLabelClean) || optLabelClean.includes(cleanInput)) {
                        return opt.target;
                    }
                    
                    // Match Levenshtein sui token lunghi
                    const optTokens = optLabelClean.split(/\s+/).filter(t => t.length > 3);
                    for (const oTok of optTokens) {
                        for (const iTok of inputTokens) {
                            if (iTok.length > 3 && this.levenshtein(oTok, iTok) <= 1) {
                                return opt.target;
                            }
                        }
                    }
                }
            }
        }
    }

    // NEW: Context-Awareness (Sistema a Stati per risposte brevi)
    if (this.lastNodeId && this.kb[this.lastNodeId] && this.kb[this.lastNodeId].options) {
      const options = this.kb[this.lastNodeId].options;
      const cleanInput = lower.replace(/[^\w\sàèéìòù]/g, '').trim();
      
      const firstWords = ['primo', 'prima', '1', 'uno', 'il primo', 'la prima', 'quello', 'si', 'sì', 'certo', 'ok', 'va bene'];
      const secondWords = ['secondo', 'seconda', '2', 'due', 'il secondo', 'la seconda', 'no', 'altro', 'laltro'];
      const thirdWords = ['terzo', 'terza', '3', 'tre', 'lultimo', 'ultimo'];

      if (options.length >= 1 && firstWords.includes(cleanInput)) {
        return options[0].target;
      }
      if (options.length >= 2 && secondWords.includes(cleanInput)) {
        return options[1].target;
      }
      if (options.length >= 3 && thirdWords.includes(cleanInput)) {
        return options[2].target;
      }
    }

    const hasQuestionMark = lower.includes('?');
    
    // Normalizza caratteri ripetuti compulsivamente: "ciaooooo" -> "ciaoo"
    // Questo permette alla logica di Levenshtein e StartsWith di funzionare meglio sui saluti esagerati
    lower = lower.replace(/([a-z])\1{2,}/g, '$1$1');
    
    const cleanLower = lower.replace(/[^\w\sàèéìòù]/g, '');
    
    const stopWords = new Set(['il', 'lo', 'la', 'i', 'gli', 'le', 'di', 'a', 'da', 'in', 'con', 'su', 'per', 'tra', 'fra', 'un', 'uno', 'una', 'ma', 'se', 'che']);
    const tokens = cleanLower.split(/\s+/).filter(t => t.length >= 2 && !stopWords.has(t));
    
    let bestIntent = 'unknown';
    let maxScore = 0;
    
    let secondBestIntent = 'unknown';
    let secondMaxScore = 0;

    for (const intent of this.intents) {
      let intentScore = 0;
      
      // Manteniamo traccia del punteggio massimo per ogni token all'interno di questo intent
      // per evitare l'accumulo esponenziale (Bug A)
      const tokenScores = new Map();
      
      for (const pattern of intent.patterns) {
        // Match esatto della frase (dopo aver rimosso lettere extra)
        if (cleanLower === pattern) {
          intentScore = Math.max(intentScore, 15);
        } 
        // Match della frase composta all'interno del testo
        else if (pattern.includes(' ') && lower.includes(pattern)) {
          // Usa boundary per evitare false inclusioni come "costa" in "costantino"
          const boundaryRegex = new RegExp(`\\b${pattern}\\b`, 'i');
          if (boundaryRegex.test(lower)) {
            intentScore = Math.max(intentScore, 10);
          } else {
            intentScore = Math.max(intentScore, 8); // Se è una sottostringa senza boundary esatti
          }
        }
        // Token match
        else {
          for (const token of tokens) {
            let currentTokenScore = 0;
            
            if (token === pattern) {
              currentTokenScore = 5;
            } else if (token.length >= 4 && pattern.length >= 4) {
              // Typos tolerance: Levenshtein distance
              const dist = this.levenshtein(token, pattern);
              if (dist <= 1 && token.length <= 6) {
                currentTokenScore = 4; // Refuso minore su parola corta (es. bensina -> benzina)
              } else if (dist <= 2 && token.length > 6) {
                currentTokenScore = 4; // Refuso su parola lunga (es. funsiona -> funziona)
              }
              // Fuzzy match parziale (Bug B risolto: controlliamo solo se pattern inizia/finisce col token o se è abbastanza lungo)
              else if (pattern.includes(token) && token.length >= 5) {
                currentTokenScore = 2; 
              } else if (token.includes(pattern) && pattern.length >= 5) {
                 currentTokenScore = 2; 
              }
            } else if (token.length < 4 && pattern.length < 4) {
              // Ciao -> ciaoo (distanza 1)
              if (this.levenshtein(token, pattern) <= 1) {
                currentTokenScore = 3;
              }
            }
            
            // Aggiorna il punteggio MASSIMO per questo token in questo intent
            if (currentTokenScore > (tokenScores.get(token) || 0)) {
              tokenScores.set(token, currentTokenScore);
            }
          }
        }
      }
      
      // Somma i punteggi massimi dei singoli token
      let tokenSum = 0;
      tokenScores.forEach(score => tokenSum += score);
      
      // Il punteggio dell'intent è il massimo tra il match della frase e la somma dei token
      intentScore = Math.max(intentScore, tokenSum);
      
      // Bonus question
      if (hasQuestionMark && intentScore > 0) intentScore += 3;
      
      // Negazione base ("non funziona") - ora funziona meglio grazie alla rimozione di 'non' dalle stopwords
      if ((lower.includes('non') || lower.includes('no')) && intent.id === 'feedback' && intentScore > 0) {
          intentScore += 4; // Aumentato perché ora abbiamo risolto l'accumulo
      }
      
      if (intentScore > maxScore) {
        secondMaxScore = maxScore;
        secondBestIntent = bestIntent;
        
        maxScore = intentScore;
        bestIntent = intent.id;
      } else if (intentScore > secondMaxScore && intentScore <= maxScore && intent.id !== bestIntent) {
        secondMaxScore = intentScore;
        secondBestIntent = intent.id;
      }
    }
    
    // Threshold: aumentato a 5 per evitare trigger troppo facili (es. un singolo fuzzy match + '?')
    let finalIntent = maxScore >= 5 ? bestIntent : 'unknown';
    
    // Se c'è un pareggio o una distanza minima sui primi due, e sono intenti forti,
    // cambiamo finalIntent in unknown per forzare la disambiguazione
    if (maxScore >= 3 && secondMaxScore >= 3 && (maxScore - secondMaxScore <= 1)) {
        finalIntent = 'unknown';
    }
    
    if (finalIntent === 'unknown') {
      // NEW: DISAMBIGUATION LOGIC
      if (maxScore >= 2 && secondMaxScore >= 2 && bestIntent !== 'unknown' && secondBestIntent !== 'unknown' && (maxScore - secondMaxScore <= 2)) {
         
         const getLabelForIntent = (intentId) => {
             for (const nodeKey in this.kb) {
                 const opts = this.kb[nodeKey].options;
                 if (opts) {
                     const match = opts.find(o => o.target === intentId);
                     if (match) return match.label;
                 }
             }
             return "Approfondisci argomento";
         };
         
         this.kb['disambiguation_dynamic'] = {
           botMsg: "Uhm, perdonami ma sono indeciso tra due argomenti... 😅 Di quale volevi parlare?",
           options: [
             { label: getLabelForIntent(bestIntent), target: bestIntent },
             { label: getLabelForIntent(secondBestIntent), target: secondBestIntent },
             { label: "Nessuna delle due", target: "feedback" }
           ]
         };
         this.unknownCount = 0;
         return 'disambiguation_dynamic';
      }
      
      // SMART FALLBACK ("Forse intendevi...")
      if (maxScore >= 2 && bestIntent !== 'unknown') {
         this.kb['did_you_mean_dynamic'] = {
           botMsg: "Uhm, non sono sicurissimo di aver capito bene... 😅 Forse intendevi una di queste opzioni?",
           options: [
             { label: "Sì, andiamo qui!", target: bestIntent },
             { label: "No, voglio parlare con un umano", target: "feedback" },
             { label: "Ricomincia dall'inizio", target: "start" }
           ]
         };
         this.unknownCount = 0;
         return 'did_you_mean_dynamic';
      }

      this.unknownCount++;
      if (this.unknownCount >= 2) {
        this.unknownCount = 0;
        return 'escalation';
      }
    } else {
      this.unknownCount = 0;
    }
    
    return finalIntent === 'pwa' ? this.refinePwaIntent(lower) : finalIntent;
  },

  /**
   * Se la domanda sull'app nomina già il dispositivo, salta la scelta e va dritto ai passaggi giusti
   */
  refinePwaIntent(lower) {
    if (/disinstall|tolgo|togliere|rimuovere/.test(lower)) return 'pwa';
    if (/\b(iphone|ipad|ios|aifon)\b/.test(lower)) return 'pwa_ios';
    if (/\bandroid\b/.test(lower)) return 'pwa_android';
    if (/\b(mac|macbook|imac|windows|linux|pc|computer|dock)\b/.test(lower)) return 'pwa_desktop';
    return 'pwa';
  },

  goToNode(nodeId, isFirst = false, userText = null) {
    if (nodeId && (nodeId.startsWith('http') || nodeId.startsWith('/'))) {
      setTimeout(() => { window.location.href = nodeId; }, 400);
      return;
    }

    const node = this.kb[nodeId];
    if (!node) return;
    
    if (this.isTyping && !isFirst) return;
    this.isTyping = true;
    this.updateAuraState();
    
    try { localStorage.setItem('sa_last_node', nodeId); } catch(e) {}
    this.lastNodeId = nodeId;
    
    // NEW: Aggiorna il ContextStack
    if (node.options && node.options.length > 0) {
        this.contextStack.push(nodeId);
        if (this.contextStack.length > 3) this.contextStack.shift();
        try { localStorage.setItem('sa_context_stack', JSON.stringify(this.contextStack)); } catch(e) {}
    }
    
    this.chipsArea.innerHTML = '';
    this.chipsArea.style.display = 'none';
    
    let botMsgRaw = node.botMsg;
    
    // Dynamic text replacement
    if (botMsgRaw.includes('{GREETING}')) {
      let greeting = this.getDynamicGreeting();
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches && nodeId === 'start') {
        greeting = "📱 Benvenuto sull'App ufficiale! " + greeting;
      }
      botMsgRaw = botMsgRaw.replace('{GREETING}', greeting);
    }
    
    // PWA-aware override for 'pwa' node
    if (nodeId === 'pwa' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      botMsgRaw = "Vedo che sei già un utente pro! 😎 Stai usando Radar Benzina direttamente come App sul tuo telefono. Grazie per averci installato!";
    }
    
    if (botMsgRaw.includes('{TRANSITION}')) {
      botMsgRaw = botMsgRaw.replace('{TRANSITION}', this.getRandomTransition());
    }
    if (botMsgRaw.includes('{UNKNOWN_MSG}')) {
      botMsgRaw = botMsgRaw.replace('{UNKNOWN_MSG}', this.getRandomUnknown());
    }
    
    if (botMsgRaw.includes('{FUN_FACT}')) {
      botMsgRaw = botMsgRaw.replace('{FUN_FACT}', this.getRandomFunFact());
    }
    
    let optionsToShow = node.options;
    
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches && optionsToShow) {
      optionsToShow = optionsToShow.filter(opt => opt.target !== 'pwa');
    }

    if (!isFirst) {
      const typingId = this.addTypingIndicator();
      // Animation class on header
      const header = document.querySelector('.sa-header');
      if (header) header.classList.add('is-thinking');

      setTimeout(async () => {
        if (header) header.classList.remove('is-thinking');
        this.removeMessage(typingId);
        
        await this.showBotMessage(botMsgRaw);
        this.handleNodeAction(node, userText);
        this.showOptions(optionsToShow);
        this.scrollToBottom(); // <-- Fix: Scroll after rendering chips
        this.isTyping = false;
        this.updateAuraState();
        
        if (this.inputEl) {
          if (window.innerWidth > 768 && nodeId !== 'feedback' && nodeId !== 'escalation') {
             this.inputEl.focus({ preventScroll: true });
          }
        }
      }, 400 + Math.random() * 200); 
    } else {
      (async () => {
        await this.showBotMessage(botMsgRaw);
        this.handleNodeAction(node, userText);
        this.showOptions(optionsToShow);
        this.scrollToBottom(); // <-- Fix: Scroll after rendering chips
        this.isTyping = false;
        this.updateAuraState();
      })();
    }
  },

  async triggerNativeShare() {
    const shareData = {
      title: 'Radar Benzina',
      text: 'Prezzi reali di benzina e gasolio in Sicilia aggiornati ogni giorno.',
      url: 'https://radar-benzina.vercel.app/'
    };
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare(shareData))) {
        await navigator.share(shareData);
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(shareData.url);
        this.showBotMessage('Link di Radar Benzina copiato negli appunti! Condividilo con chi vuoi. 🔗');
        return;
      }
    } catch (_) {}
    this.showBotMessage('Puoi condividere questo link: <strong>https://radar-benzina.vercel.app/</strong>');
  },

  _ensureTallyLoaded() {
    const TALLY_SCRIPT = 'https://tally.so/widgets/embed.js';
    const runEmbeds = () => {
      if (typeof Tally !== 'undefined') {
        Tally.loadEmbeds();
      } else {
        document.querySelectorAll('iframe[data-tally-src]:not([src])').forEach((el) => {
          el.src = el.dataset.tallySrc;
        });
      }
      this.scrollToBottom();
    };
    if (typeof Tally !== 'undefined') {
      runEmbeds();
      return;
    }
    const existing = document.querySelector(`script[src="${TALLY_SCRIPT}"]`);
    if (existing) {
      existing.addEventListener('load', runEmbeds, { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = TALLY_SCRIPT;
    s.async = true;
    s.onload = runEmbeds;
    s.onerror = runEmbeds;
    document.body.appendChild(s);
  },

  handleNodeAction(node, userText) {
    if (!node.action) return;

    if (node.action === 'show_tally') {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      let tallyUrl = 'https://tally.so/embed/XxBoMP?alignLeft=1&hideTitle=1&transparentBackground=1&dynamicHeight=1' + (isDark ? '&theme=dark' : '');

      if (userText && userText.length > 10) {
        try {
          const safeText = userText.substring(0, 300);
          const url = new URL(tallyUrl);
          // searchParams.set already URL-encodes, but we make sure the string itself has no hidden control chars
          url.searchParams.set('messaggio', safeText);
          url.searchParams.set('segnalazione', safeText);
          tallyUrl = url.toString();
        } catch(e) {}
      }

      const iframeHtml = `<iframe id="tally-embed" data-tally-src="${tallyUrl}" loading="lazy" width="100%" height="250" frameborder="0" marginheight="0" marginwidth="0" title="Aiuta a migliorare Radar Benzina"></iframe>`;

      this.addWidgetMessage(iframeHtml);

      setTimeout(() => {
        this._ensureTallyLoaded();
      }, 100);
    }
  },

  handleUserSelect(option) {
    if (this.isTyping) return;
    this.vibrate();
    
    // Pulisce l'input e l'autocomplete se l'utente clicca una chip
    if (this.inputEl) {
        this.inputEl.value = '';
        if (this.sendBtn) this.sendBtn.disabled = true;
    }
    this.clearAutocomplete();
    
    this.addUserMessage(option.label);
    
    if (option.target && (option.target.startsWith('http') || option.target.startsWith('/'))) {
      setTimeout(() => { window.location.href = option.target; }, 400);
    } else {
      this.goToNode(option.target);
    }
  },

  addUserMessage(text, timestamp = null) {
    const row = document.createElement('div');
    row.className = 'sa-msg-row sa-user';
    
    const wrap = document.createElement('div');
    wrap.className = 'sa-user-wrap';
    
    const bubble = document.createElement('div');
    bubble.className = 'sa-bubble';
    bubble.textContent = text;
    
    const ts = timestamp || this.getCurrentTime();
    const tsEl = document.createElement('div');
    tsEl.className = 'sa-timestamp';
    tsEl.textContent = ts;
    
    wrap.appendChild(bubble);
    wrap.appendChild(tsEl);
    row.appendChild(wrap);
    this.chatArea.appendChild(row);
    this.scrollToBottom();
    
    if (!timestamp) this.saveMessage('user', text, ts);
  },

  async showBotMessage(htmlContent, isRestoring = false, timestamp = null) {
    const row = document.createElement('div');
    row.className = 'sa-msg-row sa-bot';
    
    const wrap = document.createElement('div');
    wrap.className = 'sa-bot-wrap';
    
    const bubble = document.createElement('div');
    bubble.className = 'sa-bubble';
    
    const ts = timestamp || this.getCurrentTime();
    const tsEl = document.createElement('div');
    tsEl.className = 'sa-timestamp';
    tsEl.textContent = ts;
    
    wrap.appendChild(bubble);
    wrap.appendChild(tsEl);
    
    // Accessibilità o Ripristino da history
    if (isRestoring || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      bubble.innerHTML = htmlContent;
      row.appendChild(wrap);
      this.chatArea.appendChild(row);
      this.scrollToBottom();
      if (!isRestoring) this.saveMessage('bot', htmlContent, ts);
      return;
    }

    row.appendChild(wrap);
    this.chatArea.appendChild(row);
    this.scrollToBottom();
    
    // Disabilita smooth scroll per evitare lag estremo su mobile durante l'animazione veloce
    const originalScrollBehavior = this.chatArea.style.scrollBehavior;
    this.chatArea.style.scrollBehavior = 'auto';

    // Effetto Macchina da Scrivere asincrono
    let i = 0;
    let isTag = false;
    let currentText = '';
    
    this._isTypingEffect = true;
    this._skipTyping = false;
    
    while (i < htmlContent.length) {
      if (this._skipTyping) {
        break; // Utente ha cliccato, skippa
      }
      
      const char = htmlContent.charAt(i);
      if (char === '<') isTag = true;
      currentText += char;
      if (char === '>') isTag = false;
      
      if (!isTag) {
        bubble.innerHTML = currentText;
        this.scrollToBottom();
        await new Promise(r => setTimeout(r, 6));
      }
      i++;
    }
    
    this._isTypingEffect = false;
    this._skipTyping = false;
    
    // Ripristina smooth scroll
    this.chatArea.style.scrollBehavior = originalScrollBehavior;
    bubble.innerHTML = htmlContent;
    this.scrollToBottom();
    
    this.saveMessage('bot', htmlContent, ts);
  },

  addWidgetMessage(htmlContent, isRestoring = false, timestamp = null) {
    const row = document.createElement('div');
    row.className = 'sa-msg-row sa-bot';
    
    const wrap = document.createElement('div');
    wrap.className = 'sa-bot-wrap is-widget';
    wrap.style.width = '100%';
    
    const bubble = document.createElement('div');
    bubble.className = 'sa-bubble sa-widget-bubble';
    bubble.innerHTML = htmlContent;
    
    const ts = timestamp || this.getCurrentTime();
    const tsEl = document.createElement('div');
    tsEl.className = 'sa-timestamp';
    tsEl.textContent = ts;
    
    wrap.appendChild(bubble);
    wrap.appendChild(tsEl);
    row.appendChild(wrap);
    this.chatArea.appendChild(row);
    this.scrollToBottom();
    
    if (!isRestoring) this.saveMessage('widget', htmlContent, ts);
  },

  addTypingIndicator() {
    const id = 'typing-' + Date.now();
    const row = document.createElement('div');
    row.className = 'sa-msg-row sa-bot';
    row.id = id;
    
    const bubble = document.createElement('div');
    bubble.className = 'sa-bubble';
    bubble.innerHTML = `
      <div class="sa-typing">
        <div class="sa-typing-dot"></div>
        <div class="sa-typing-dot"></div>
        <div class="sa-typing-dot"></div>
      </div>
    `;
    
    row.appendChild(bubble);
    this.chatArea.appendChild(row);
    this.scrollToBottom();
    
    return id;
  },

  removeMessage(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  },

  getCurrentTime() {
    const now = new Date();
    return now.getHours().toString().padStart(2, '0') + ':' + now.getMinutes().toString().padStart(2, '0');
  },

  saveMessage(sender, text, timestamp) {
    let history = [];
    try {
      history = JSON.parse(localStorage.getItem('sa_history') || '[]');
    } catch(e) {}
    
    history.push({ sender, text, timestamp });
    
    if (history.length > 15) {
      history = history.slice(history.length - 15);
    }
    
    try { localStorage.setItem('sa_history', JSON.stringify(history)); } catch(e) {}
  },

  loadHistory() {
    try {
      const history = JSON.parse(localStorage.getItem('sa_history') || '[]');
      const lastNodeId = localStorage.getItem('sa_last_node');
      
      try {
        const cStack = JSON.parse(localStorage.getItem('sa_context_stack') || '[]');
        if (Array.isArray(cStack)) this.contextStack = cStack;
      } catch(e) {}
      
      if (history.length > 0 && lastNodeId && this.kb[lastNodeId]) {
        let hasWidget = false;
        
        history.forEach(msg => {
          if (msg.sender === 'user') {
            this.addUserMessage(msg.text, msg.timestamp);
          } else if (msg.sender === 'widget') {
            this.addWidgetMessage(msg.text, true, msg.timestamp);
            hasWidget = true;
          } else {
            this.showBotMessage(msg.text, true, msg.timestamp);
          }
        });
        
        const lastNode = this.kb[lastNodeId];
        this.lastNodeId = lastNodeId;
        this.showOptions(lastNode.options);
        
        if (hasWidget) {
          setTimeout(() => {
            this._ensureTallyLoaded();
          }, 100);
        }
        
        return true;
      }
    } catch(e) {}
    return false;
  },

  clearHistory() {
    try {
      localStorage.removeItem('sa_history');
      localStorage.removeItem('sa_last_node');
    } catch (_) {}
    this.chatArea.innerHTML = '';
    this.goToNode('start', true);
  },

  showOptions(options) {
    this.chipsArea.innerHTML = '';
    
    // 1. Fallback globale di sicurezza (Argomenti interessanti)
    const globalOptions = [
      { label: "🤓 Sapevi che... (Chicca)", target: "chicche" },
      { label: "📊 Come funziona il sito?", target: "come_funziona" },
      { label: "🏆 Guarda la Classifica", target: "classifica" },
      { label: "📉 Analizza i Trend", target: "trend" },
      { label: "🗺️ Mappa Interattiva", target: "mappa" },
      { label: "♿ Accessibilità", target: "accessibilita" },
      { label: "🔍 Trova stazioni vicino a te", target: "ricerca" },
      { label: "📍 Usa il GPS", target: "gps" }
    ];
    
    let processedOptions = options ? [...options] : [];
    
    // 2. Escludiamo i nodi critici dalla randomizzazione (flussi obbligati)
    const isCriticalNode = (
        this.lastNodeId === 'start' || 
        this.lastNodeId === 'feedback' || 
        this.lastNodeId === 'tutorial' || 
        this.lastNodeId === 'pwa' || // servono tutte e tre le scelte: iPhone, Android, computer
        this.lastNodeId === 'escalation' ||
        (this.lastNodeId && this.lastNodeId.includes('dynamic'))
    );
    
    if (!isCriticalNode) {
        // A. Tieni solo 1-2 opzioni relative
        if (processedOptions.length > 2) {
            processedOptions = processedOptions.slice(0, 2);
        }
        
        // B. Aggiungi opzioni totalmente nuove finché non si arriva a 3 o 4
        const currentTargets = processedOptions.map(o => o.target);
        const shuffled = globalOptions.sort(() => 0.5 - Math.random());
        
        for (const opt of shuffled) {
            if (processedOptions.length >= 4) break;
            if (!currentTargets.includes(opt.target) && opt.target !== this.lastNodeId) {
                processedOptions.push(opt);
                currentTargets.push(opt.target);
            }
        }
    }
    
    // 3. Prevenzione totale Vicolo Cieco
    if (processedOptions.length === 0) {
        const shuffled = globalOptions.sort(() => 0.5 - Math.random());
        processedOptions = shuffled.slice(0, 3);
    }
    
    this.chipsArea.style.display = 'block';
    
    const wrapper = document.createElement('div');
    wrapper.className = 'sa-chips-wrapper';
    
    processedOptions.forEach((opt, index) => {
      const btn = document.createElement('button');
      btn.className = 'sa-chip';
      btn.textContent = opt.label;
      btn.onclick = () => this.handleUserSelect(opt);
      // Stagger animation
      btn.style.animationDelay = `${index * 80}ms`;
      wrapper.appendChild(btn);
    });
    
    this.chipsArea.appendChild(wrapper);
  },

  scrollToBottom() {
    this.chatArea.scrollTop = this.chatArea.scrollHeight;
  }
};

document.addEventListener('DOMContentLoaded', () => {
  window.SupportAssistant.init();
});
