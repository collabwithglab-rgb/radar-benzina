/* blog.js — Category filter + slider universale */
(function() {
  'use strict';

  var grid    = document.getElementById('blogGrid');
  var filters = document.getElementById('blogFilters');
  var counter = document.getElementById('blogCount');
  var empty   = document.getElementById('blogEmpty');
  var csNotizie  = document.getElementById('blogCsNotizie');
  var csArticoli = document.getElementById('blogCsArticoli');

  if (!grid || !filters) return;

  var pills = filters.querySelectorAll('.blog-pill');
  var cards = grid.querySelectorAll('.blog-card');

  var currentPage = 1;
  var currentFilteredCards = [];
  var currentCategory = 'tutto';

  var pagination = document.getElementById('blogPagination');
  var pagePrev = document.getElementById('blogPagePrev');
  var pageNext = document.getElementById('blogPageNext');
  var pageDots = document.getElementById('blogPageDots');

  function isMobile() {
    return window.innerWidth < 640;
  }

  function getGap() {
    var w = window.innerWidth;
    if (w >= 1024) return 20;
    if (w >= 640) return 18;
    return 16;
  }

  function getCardsPerPage() {
    return window.innerWidth >= 1024 ? 6 : 4;
  }

  // Gestione chiusura automatica delle altre patch aperte e scroll per centratura (mobile)
  var allDetails = document.querySelectorAll('.blog-card-details');
  allDetails.forEach(function(details) {
    details.addEventListener('toggle', function() {
      if (details.open) {
        var card = details.closest('.blog-card');
        allDetails.forEach(function(other) {
          if (other !== details && other.open) {
            other.open = false;
          }
        });
        
        // Quando si apre, diventa larga 2 colonne. Scroll per allinearla al bordo sinistro.
        if (grid && card) {
          setTimeout(function() {
            grid.scrollTo({
              left: card.offsetLeft,
              behavior: 'smooth'
            });
          }, 50);
        }
      }
    });
  });

  function hideSpecialStates() {
    if (csNotizie)  csNotizie.hidden  = true;
    if (csArticoli) csArticoli.hidden = true;
    grid.style.display = '';
    if (empty) empty.hidden = true;
    if (pagination) pagination.hidden = true;
  }

  function updateCount(n, category) {
    if (!counter) return;
    if (category === 'patch') {
      counter.textContent = n + ' Patch';
    } else if (category === 'articoli') {
      counter.textContent = n + (n === 1 ? ' articolo' : ' articoli');
    } else {
      counter.textContent = n + (n === 1 ? ' elemento' : ' elementi');
    }
  }

  function filterCards(category) {
    currentCategory = category;
    hideSpecialStates();

    if (category === 'notizie') {
      grid.style.display = 'none';
      if (counter) counter.textContent = '';
      if (csNotizie) csNotizie.hidden = false;
      return;
    }
    if (category === 'articoli') {
      var hasArticles = Array.prototype.some.call(cards, function(c) {
        return c.getAttribute('data-category') === 'articoli';
      });
      if (!hasArticles && csArticoli) {
        grid.style.display = 'none';
        if (counter) counter.textContent = '';
        csArticoli.hidden = false;
        return;
      }
    }

    currentFilteredCards = [];
    var delay = 0;

    cards.forEach(function(card) {
      var show = category === 'tutto' || card.getAttribute('data-category') === category;
      if (show) {
        currentFilteredCards.push(card);
        card.classList.remove('blog-card-hidden');
        card.style.animationDelay = (delay * 60) + 'ms';
        delay++;
      } else {
        card.classList.add('blog-card-hidden');
        card.style.animationDelay = '0ms';
      }
    });

    grid.scrollLeft = 0;
    currentPage = 1;
    renderPage();
  }

  function renderPage() {
    var cardsPerPage = getCardsPerPage();
    var colsPerPage = window.innerWidth >= 1024 ? 3 : 2;
    var totalCards = currentFilteredCards.length;
    var totalPages = Math.ceil(totalCards / cardsPerPage);
    
    // Attenzione Maniacale: se ci sono meno elementi delle colonne disponibili, forziamo 1 sola riga.
    // per evitare che vengano impilati verticalmente a sinistra lasciando il resto vuoto.
    if (totalCards <= colsPerPage) {
      grid.style.gridTemplateRows = 'auto';
    } else {
      grid.style.gridTemplateRows = 'auto auto';
    }
    
    if (totalPages <= 1) {
      if (pagination) pagination.hidden = true;
    } else {
      if (pagination) pagination.hidden = false;
      if (pagePrev) pagePrev.disabled = (currentPage === 1);
      if (pageNext) pageNext.disabled = (currentPage === totalPages);
      
      if (pageDots) {
        pageDots.innerHTML = '';
        for (var i = 1; i <= totalPages; i++) {
          var dot = document.createElement('button');
          dot.className = 'blog-page-dot' + (i === currentPage ? ' active' : '');
          dot.setAttribute('aria-label', 'Pagina ' + i);
          dot.setAttribute('data-page', i);
          pageDots.appendChild(dot);
        }
      }
    }

    updateCount(totalCards, currentCategory);
    if (empty) empty.hidden = totalCards > 0;
  }

  // Sincronizza i pallini con lo scroll manuale (universale)
  if (grid) {
    grid.addEventListener('scroll', function() {
      var totalCards = currentFilteredCards.length;
      if (totalCards === 0) return;
      
      var cardsPerPage = getCardsPerPage();
      var totalPages = Math.ceil(totalCards / cardsPerPage);
      
      var pageWidth = grid.clientWidth + getGap();
      var newPage = Math.round(grid.scrollLeft / pageWidth) + 1;
      newPage = Math.max(1, Math.min(newPage, totalPages));
      
      if (newPage !== currentPage) {
        currentPage = newPage;
        if (pageDots) {
          var dots = pageDots.querySelectorAll('.blog-page-dot');
          dots.forEach(function(dot, i) {
            if (i + 1 === currentPage) dot.classList.add('active');
            else dot.classList.remove('active');
          });
        }
        if (pagePrev) pagePrev.disabled = (currentPage === 1);
        if (pageNext) pageNext.disabled = (currentPage === totalPages);
      }
    }, { passive: true });
  }

  function goToPage(page) {
    var cardsPerPage = getCardsPerPage();
    var totalPages = Math.ceil(currentFilteredCards.length / cardsPerPage);
    
    if (page < 1 || page > totalPages) return;
    currentPage = page;

    var pageWidth = grid.clientWidth + getGap();
    var scrollTarget = (currentPage - 1) * pageWidth;
    
    grid.scrollTo({ left: scrollTarget, behavior: 'smooth' });
  }

  if (pagination) {
    if (pagePrev) {
      pagePrev.addEventListener('click', function() {
        goToPage(currentPage - 1);
      });
    }
    if (pageNext) {
      pageNext.addEventListener('click', function() {
        goToPage(currentPage + 1);
      });
    }
    if (pageDots) {
      pageDots.addEventListener('click', function(e) {
        if (e.target.classList.contains('blog-page-dot')) {
          var page = parseInt(e.target.getAttribute('data-page'), 10);
          if (page !== currentPage) {
            goToPage(page);
          }
        }
      });
    }
  }

  filters.addEventListener('click', function(e) {
    var pill = e.target.closest('.blog-pill');
    if (!pill) return;
    pills.forEach(function(p) {
      p.classList.remove('active');
      p.setAttribute('aria-selected', 'false');
    });
    pill.classList.add('active');
    pill.setAttribute('aria-selected', 'true');
    filterCards(pill.getAttribute('data-category'));
  });

  var lastWidth = window.innerWidth;
  window.addEventListener('resize', function() {
    var currentWidth = window.innerWidth;
    // Ricalcola se passiamo da mobile a tablet o a desktop
    var changedBreakpoint = (lastWidth < 640 && currentWidth >= 640) || 
                            (lastWidth >= 640 && currentWidth < 640) ||
                            (lastWidth < 1024 && currentWidth >= 1024) ||
                            (lastWidth >= 1024 && currentWidth < 1024);
                            
    if (changedBreakpoint) {
      lastWidth = currentWidth;
      // Ritorniamo alla pagina 1 per evitare scroll disallineati
      grid.scrollLeft = 0;
      currentPage = 1;
      renderPage();
    }
  });

  /* Init */
  filterCards('tutto');

  /* Handle URL Hash for patches */
  function handleHash() {
    var hash = window.location.hash;
    if (hash && hash.startsWith('#patch-')) {
      var targetId = hash.substring(1);
      var targetCard = document.getElementById(targetId);
      if (targetCard) {
        var isVisible = !targetCard.classList.contains('blog-card-hidden');
        if (!isVisible) {
           var pillPatch = Array.prototype.find.call(pills, function(p) { return p.getAttribute('data-category') === 'patch'; });
           if (pillPatch) pillPatch.click();
        }
        
        setTimeout(function() {
          var details = targetCard.querySelector('.blog-card-details');
          if (details && !details.open) {
            details.open = true; // Questo innescherà l'evento toggle che fa già lo scroll orizzontale (su card.offsetLeft)
          } else if (grid) {
            // Se era già aperto, forziamo noi lo scroll orizzontale
            grid.scrollTo({
               left: targetCard.offsetLeft,
               behavior: 'smooth'
            });
          }
          
          // Scroll verticale della pagina per portare la griglia in vista
          var headerOffset = 80;
          var rect = targetCard.getBoundingClientRect();
          if (rect.top < headerOffset || rect.bottom > window.innerHeight) {
            var y = rect.top + window.scrollY - headerOffset - 20;
            window.scrollTo({ top: y, behavior: 'smooth' });
          }
          
          targetCard.classList.remove('patch-highlight');
          void targetCard.offsetWidth;
          targetCard.classList.add('patch-highlight');
        }, 200);
      }
    }
  }

  setTimeout(handleHash, 300);
  window.addEventListener('hashchange', handleHash);
})();
