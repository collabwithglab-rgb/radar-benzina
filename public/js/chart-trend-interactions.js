/* chart-trend-interactions.js — crosshair tooltip + toggle handlers del grafico trend */

/* ── Chart crosshair tooltip ── */
(function() {
  const container = document.getElementById('chartContainerWrap');
  const crosshair = document.getElementById('chartCrosshair');
  const tooltip = document.getElementById('chartTooltip');
  if (!container || !crosshair || !tooltip) return;

  container.addEventListener('mousemove', (e) => {
    if (!trendChartMeta) return;
    const m = trendChartMeta;
    const rect = container.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (mx < m.pad.left || mx > m.w - m.pad.right) {
      crosshair.classList.remove('show');
      tooltip.classList.remove('show');
      return;
    }

    let idx = 0;
    for (let i = 1; i < m.n; i++) {
      if (Math.abs(m.toX(i) - mx) < Math.abs(m.toX(idx) - mx)) idx = i;
    }
    const xPos = m.toX(idx);

    crosshair.style.left = xPos + 'px';
    crosshair.classList.add('show');

    const entry = m.storico[idx];
    if (!entry) return;

    const dateStr = entry.data ? entry.data.split('-').reverse().join('/') : '';
    let rows = '<div class="chart-tooltip-date">' + dateStr + '</div>';
    m.series.forEach(s => {
      const val = entry[s.key];
      if (val != null) {
        const dotColor = s.color.startsWith('#') ? s.color : (s.key.includes('benzina') ? '#22c55e' : '#3b82f6');
        rows += '<div class="chart-tooltip-row"><span class="chart-tooltip-dot" style="background:' + dotColor + (s.dash.length ? ';opacity:.6' : '') + '"></span><span class="chart-tooltip-label">' + (s.label || s.key) + '</span><span class="chart-tooltip-val">' + val.toFixed(3) + ' \u20AC</span></div>';
      }
    });
    tooltip.innerHTML = rows;

    const tooltipW = 170;
    const tLeft = xPos + 12 + tooltipW > m.w ? xPos - tooltipW - 12 : xPos + 12;
    tooltip.style.left = tLeft + 'px';
    tooltip.style.top = Math.max(m.pad.top, my - 40) + 'px';
    tooltip.classList.add('show');
  });

  container.addEventListener('mouseleave', () => {
    crosshair.classList.remove('show');
    tooltip.classList.remove('show');
  });

  // Touch support: distingue gesto verticale (scroll pagina) da scrub orizzontale
  let touchStartX = 0;
  let touchStartY = 0;
  let touchLock = null;
  container.addEventListener('touchstart', (e) => {
    const t = e.touches && e.touches[0];
    if (!t) return;
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    touchLock = null;
  }, { passive: true });
  container.addEventListener('touchmove', (e) => {
    const touch = e.touches && e.touches[0];
    if (!touch) return;
    if (touchLock === null) {
      const dx = Math.abs(touch.clientX - touchStartX);
      const dy = Math.abs(touch.clientY - touchStartY);
      if (dy > dx && dy > 6) touchLock = 'y';
      else if (dx > dy && dx > 6) touchLock = 'x';
    }
    if (touchLock === 'y') return;
    if (touchLock === 'x') {
      if (e.cancelable) e.preventDefault();
      if (navigator.vibrate) navigator.vibrate(1);
      container.dispatchEvent(new MouseEvent('mousemove', { clientX: touch.clientX, clientY: touch.clientY }));
    }
  }, { passive: false });
  const resetTouch = () => {
    touchLock = null;
    crosshair.classList.remove('show');
    tooltip.classList.remove('show');
  };
  container.addEventListener('touchend', resetTouch);
  container.addEventListener('touchcancel', resetTouch);
})();

/* ── Chart toggle handlers ── */
(function() {
  document.querySelectorAll('.chart-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chart-toggle').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      drawTrendChart(btn.dataset.mode);
    });
  });
})();

/* ── Chart range handlers ── */
(function() {
  document.querySelectorAll('.chart-range').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.chart-range').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      activeTrendRange = parseInt(btn.dataset.range, 10) || 90;
      drawTrendChart(activeTrendMode);
    });
  });
})();
