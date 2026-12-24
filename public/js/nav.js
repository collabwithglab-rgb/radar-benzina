/* nav.js — UI chrome: nav scroll, mobile drawer, scroll reveal */

/* ── Nav scroll effect ── */
(function() {
  const nav = document.getElementById('nav');
  const scrollTopBtn = document.getElementById('scrollTop');
  let ticking = false;
  if (nav || scrollTopBtn) {
    window.addEventListener('scroll', () => {
      if (!ticking) {
        requestAnimationFrame(() => {
          if (nav) nav.classList.toggle('scrolled', window.scrollY > 40);
          if (scrollTopBtn) scrollTopBtn.classList.toggle('visible', window.scrollY > 600);
          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });
  }
  if (scrollTopBtn) {
    scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }
})();

/* ── Mobile nav drawer ── */
(function() {
  const nav = document.getElementById('nav');
  const navLinks = document.getElementById('navLinks');
  const navToggle = document.getElementById('navToggle');
  const navOverlay = document.getElementById('navOverlay');
  const navClose = document.getElementById('navClose');
  if (!nav || !navLinks || !navToggle || !navOverlay || !navClose) return;
  function openNav() { navLinks.classList.add('open'); navOverlay.classList.add('show'); nav.classList.add('menu-open'); document.body.style.overflow = 'hidden'; navToggle.setAttribute('aria-expanded', 'true'); navToggle.setAttribute('aria-label', 'Chiudi menu'); }
  function closeNav() { navLinks.classList.remove('open'); navOverlay.classList.remove('show'); nav.classList.remove('menu-open'); document.body.style.overflow = ''; navToggle.setAttribute('aria-expanded', 'false'); navToggle.setAttribute('aria-label', 'Apri menu'); }
  navToggle.addEventListener('click', (e) => { e.stopPropagation(); navLinks.classList.contains('open') ? closeNav() : openNav(); });
  navClose.addEventListener('click', closeNav);
  navOverlay.addEventListener('click', closeNav);
  document.querySelectorAll('#navLinks a').forEach(a => { a.addEventListener('click', closeNav); });
  document.addEventListener('click', (e) => {
    if (navLinks.classList.contains('open') && !navLinks.contains(e.target) && e.target !== navToggle) closeNav();
  });
})();

/* ── Scroll reveal (IntersectionObserver) ── */
(function() {
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('visible');
        revealObserver.unobserve(e.target);
      }
    });
  }, { threshold: 0.06, rootMargin: '0px 0px -40px 0px' });
  document.querySelectorAll('.reveal').forEach(el => revealObserver.observe(el));
})();
