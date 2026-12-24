/* ui-feedback.js — stati di errore/feedback UI */

/* ── Error state ── */
function showDataError() {
  ['cardBenzina', 'cardGasolio'].forEach(id => {
    const card = document.getElementById(id);
    if (card) {
      const val = card.querySelector('.price-card-value');
      if (val) val.innerHTML = '<div class="data-error"><div class="data-error-icon">&#9888;&#65039;</div>Dati non disponibili</div>';
    }
  });
  ['top3Benzina', 'top3Gasolio'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '<div class="top3-empty">Dati non disponibili</div>';
  });
  ['hpBenzinaVal', 'hpGasolioVal', 'hpStationsVal'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = '—';
  });
}
