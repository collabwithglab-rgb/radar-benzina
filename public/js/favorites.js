/* favorites.js — gestione stazioni preferite via localStorage.
   API pubblica: window.RadarFavorites = { has, add, remove, toggle, getAll, count }
   Gestisce i click su .sr-fav-btn e .mp-pop-fav-btn e dispatcha fav:changed. */
(function () {
  const LS_KEY = 'radar_benzina_favs';

  function _load() {
    try { return new Set(JSON.parse(localStorage.getItem(LS_KEY) || '[]')); } catch (e) { return new Set(); }
  }
  function _save(s) {
    try { localStorage.setItem(LS_KEY, JSON.stringify([...s])); } catch (e) {}
  }

  let _favs = _load();

  function has(id)    { return _favs.has(String(id)); }
  function add(id)    { _favs.add(String(id)); _save(_favs); }
  function remove(id) { _favs.delete(String(id)); _save(_favs); }
  function toggle(id) { const on = !has(id); on ? add(id) : remove(id); return on; }
  function getAll()   { return [..._favs]; }
  function count()    { return _favs.size; }

  /* Aggiorna tutti i bottoni stellina con lo stesso data-fav-id. */
  function _syncButtons(id, isFav) {
    const safeId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
      ? CSS.escape(String(id))
      : String(id).replace(/["\\]/g, '\\$&');
    document.querySelectorAll('[data-fav-id="' + safeId + '"]').forEach(function (b) {
      b.classList.toggle('is-fav', isFav);
      b.textContent = isFav ? '★' : '☆'; // ★ / ☆
      b.setAttribute('aria-label', isFav ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti');
    });
  }

  /* Delega click su qualsiasi bottone stellina nella pagina. */
  document.addEventListener('click', function (e) {
    const btn = e.target.closest('.sr-fav-btn, .mp-pop-fav-btn');
    if (!btn) return;
    e.stopPropagation();
    const id = btn.dataset.favId;
    if (!id) return;
    const isFav = toggle(id);
    _syncButtons(id, isFav);
    document.dispatchEvent(new CustomEvent('fav:changed', { detail: { id: id, isFav: isFav } }));
  });

  window.RadarFavorites = { has: has, add: add, remove: remove, toggle: toggle, getAll: getAll, count: count };
})();
