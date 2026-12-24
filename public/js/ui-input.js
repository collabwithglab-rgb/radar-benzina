/* ui-input.js — UX input di ricerca: rotating placeholder + sticky search */

/* ── Rotating placeholder ──
   Funzioni top-level (non IIFE): stopPlaceholderRotation e' chiamata anche
   dal blocco "Search suggestion chips" nello <script> inline. */
const placeholderExamples = [
  'Es. Esso Catania, Q8 Palermo, Via Roma...',
  'Cerca "Q8 Messina"...',
  'Cerca "Eni Ragusa"...',
  'Cerca per indirizzo o comune...',
  'Cerca "Tamoil Siracusa"...'
];
let placeholderIdx = 0;
let placeholderTimer = null;
function rotatePlaceholder() {
  if (!searchInput || searchInput === document.activeElement || searchInput.value) return;
  placeholderIdx = (placeholderIdx + 1) % placeholderExamples.length;
  searchInput.placeholder = placeholderExamples[placeholderIdx];
}
function startPlaceholderRotation() {
  if (!searchInput || placeholderTimer) return;
  placeholderTimer = setInterval(rotatePlaceholder, 3200);
}
function stopPlaceholderRotation() {
  if (placeholderTimer) { clearInterval(placeholderTimer); placeholderTimer = null; }
}
if (searchInput) {
  searchInput.addEventListener('focus', () => { stopPlaceholderRotation(); hideAutocomplete(); });
  searchInput.addEventListener('blur', () => {
    if (!searchInput.value) startPlaceholderRotation();
    setTimeout(() => hideAutocomplete(), 200);
  });
  startPlaceholderRotation();
}

/* ── Sticky search ── */
(function() {
  const searchStickyEl = document.getElementById('searchSticky');
  if (!searchStickyEl) return;
  const stickyObs = new IntersectionObserver(
    ([e]) => { searchStickyEl.classList.toggle('is-stuck', e.intersectionRatio < 1 && e.boundingClientRect.top <= 80); },
    { threshold: [1], rootMargin: '-61px 0px 0px 0px' }
  );
  stickyObs.observe(searchStickyEl);
})();
