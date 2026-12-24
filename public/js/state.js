/* state.js — stato condiviso tra moduli (classic <script>, defer).
   Deve essere il PRIMO defer script: gli altri moduli leggono/scrivono qui. */

// Dati fetchati
let siteData = null;
let siciliaData = null;

// UI state
let activeFilter = 'all';
try {
  const _fp = localStorage.getItem('rb-fuel-pref') || 'entrambi';
  if (_fp === 'benzina') activeFilter = 'benzina';
  else if (_fp === 'gasolio') activeFilter = 'gasolio';
} catch (e) {}
let activeTrendMode = 'both';
let activeTrendRange = 90;

// Chart meta (scritto da chart-trend-engine, letto da chart-trend-interactions)
let trendChartMeta = null;

// DOM ref condivisa (ui-input.js usa searchInput per focus/blur; search.js lo usa ovunque)
const searchInput = document.getElementById('searchInput');
